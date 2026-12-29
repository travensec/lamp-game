'use strict';
// The page around the game: gets the files, keeps them on the phone, finds new versions, sizes the picture, plays the songs.
(() => {
  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas'), front = $('front'), word = $('word'), bar = document.querySelector('#bar i');
  const say = (t) => { word.textContent = t; };
  const framed = window.top !== window;                       // inside Claude
  const alone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const NAME = 'lamp-';
  let mine = null, wanted = null, store = null, engine = null;
  const memory = new Map();                                   // for places with no storage

  // ---- files
  const open = async (n) => { try { return self.caches ? await caches.open(NAME + n) : null; } catch { return null; } };
  const newest = async () => {                                // the last version that is complete on this phone
    try {
      const all = (await caches.keys()).filter((k) => k.startsWith(NAME)).map((k) => +k.slice(NAME.length)).sort((a, b) => b - a);
      for (const n of all) { const c = await caches.open(NAME + n), r = await c.match('done'); if (r) return { c, v: await r.json() }; }
    } catch { /* no storage here */ }
    return null;
  };
  const list = async () => {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 9000);
    try { const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store', signal: stop.signal }); if (!r.ok) throw Error(r.status); return await r.json(); }
    finally { clearTimeout(t); }
  };
  const pull = async (name, info, tell) => {
    for (let go = 0; ; go++) {
      let got = 0;
      try {
        const r = await fetch(name + '?' + info.hash);
        if (!r.ok) throw Error(name + ' ' + r.status);
        let blob;
        if (r.body && r.body.getReader) {
          const parts = [], rd = r.body.getReader();
          for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; tell(value.length); }
          blob = new Blob(parts);
        } else { blob = await r.blob(); got = blob.size; tell(got); }
        if (blob.size !== info.size) throw Error(name + ' is not complete');
        return blob;
      } catch (e) { tell(-got); if (go > 1) throw e; await new Promise((k) => setTimeout(k, 800 * (go + 1))); }
    }
  };
  // Puts a version on the phone. Files that did not change come from the old one.
  const fill = async (v, tell) => {
    const total = Object.values(v.files).reduce((a, f) => a + f.size, 0);
    let sum = 0;
    const add = (n) => { sum += n; tell(Math.max(0, Math.min(1, sum / total))); };
    const old = await newest(); let c = await open(v.build);
    for (const [name, info] of Object.entries(v.files)) {
      if (old && old.v.files[name] && old.v.files[name].hash === info.hash) { const r = await old.c.match(name); if (r) { if (c) await c.put(name, r); add(info.size); continue; } }
      const blob = await pull(name, info, add);
      try { if (c) await c.put(name, new Response(blob, { headers: { 'Content-Type': type(name) } })); else memory.set(name, blob); }
      catch { c = null; memory.set(name, blob); }
    }
    if (c && !memory.size) await c.put('done', new Response(JSON.stringify(v)));
    return c && !memory.size;
  };
  const type = (n) => n.endsWith('.js') ? 'text/javascript' : n.endsWith('.png') ? 'image/png' : n.endsWith('.wasm') ? 'application/wasm' : n.endsWith('.mp3') ? 'audio/mpeg' : 'application/octet-stream';
  const file = async (name) => {
    if (memory.has(name)) return memory.get(name);
    if (store) { const r = await store.match(name); if (r) return r.blob(); }
    return pull(name, mine.files[name], () => {});
  };

  // ---- what the game can ask
  const app = window.lampApp = {
    state: '', progress: 0, found: '', version: '',
    songOn: false,
    async check(quiet) {
      if (app.state && !['newest', 'offline'].includes(app.state)) return;
      if (!quiet) app.state = 'checking';
      try { wanted = await list(); } catch { if (!quiet) app.state = 'offline'; return; }
      if (wanted.build > mine.build) { app.found = wanted.version; app.state = 'found'; if (!quiet) app.install(); }
      else if (!quiet) app.state = 'newest';
    },
    look() { app.check(true); },
    async install() {
      if (app.state !== 'found') return;
      app.state = 'loading'; app.progress = 0;
      try { await fill(wanted, (p) => { app.progress = p; }); app.state = 'ready'; } catch (e) { console.warn(e); app.state = 'offline'; }
    },
    restart() { location.reload(); },
    songPlay(name) { song(name); }, songStop() { stop(); }, songVolume(v) { loud = v; if (gain) gain.gain.value = v; },
  };

  // ---- songs
  let ctx = null, gain = null, src = null, turn = 0, loud = 0.6;
  for (const k of ['AudioContext', 'webkitAudioContext']) {   // the game and the songs use one sound output
    const Real = window[k];
    if (Real) window[k] = function (o) { return ctx || (ctx = new Real(o)); };
  }
  const stop = () => { turn++; app.songOn = false; if (src) { src.onended = null; try { src.stop(); } catch { /* */ } src.disconnect(); src = null; } };
  const song = async (name) => {
    stop(); const me = turn; app.songOn = true;
    try {
      const raw = await (await file(name)).arrayBuffer();
      const b = await new Promise((ok, no) => ctx.decodeAudioData(raw, ok, no));
      if (me !== turn) return;
      if (!gain) { gain = ctx.createGain(); gain.connect(ctx.destination); }
      gain.gain.value = loud;
      src = ctx.createBufferSource(); src.buffer = b; src.connect(gain); src.onended = () => { if (me === turn) stop(); }; src.start();
    } catch (e) { console.warn('song', e); if (me === turn) setTimeout(() => { if (me === turn) app.songOn = false; }, 20000); }
  };
  const wake = () => { if (ctx && ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {}); };
  for (const e of ['touchend', 'pointerup', 'mousedown', 'keydown']) addEventListener(e, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (ctx) ctx.suspend().catch(() => {}); } else wake(); });

  // ---- the picture: 270 game pixels wide, always a whole number of real pixels
  const fit = () => {
    const r = $('safe').getBoundingClientRect(), d = window.devicePixelRatio || 1;
    let w = r.width, h = r.height;
    if (w < 10 || h < 10) return;
    if (h / w < 480 / 270) w = Math.floor(h * 270 / 480); else if (h / w > 600 / 270) h = Math.floor(w * 600 / 270);
    const k = Math.max(1, Math.min(6, Math.round(w * d / 270)));
    const W = 270 * k, H = Math.max(480 * k, Math.round(W * h / w));
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  };
  addEventListener('resize', fit); addEventListener('orientationchange', () => setTimeout(fit, 300));
  if (window.ResizeObserver) new ResizeObserver(fit).observe($('safe'));
  for (const e of ['gesturestart', 'dblclick', 'contextmenu', 'selectstart']) document.addEventListener(e, (x) => x.preventDefault());
  document.addEventListener('touchmove', (x) => x.preventDefault(), { passive: false });

  // ---- start
  const run = async () => {
    say('Warming up'); fit();
    const real = window.fetch.bind(window);
    window.fetch = async (u, o) => {                          // the engine asks for its two large files: they are here already
      const n = String(u && u.url ? u.url : u).split('?')[0].split('/').pop();
      if (n === 'godot.wasm') return new Response((await file('engine.wasm')).slice(19).stream().pipeThrough(new DecompressionStream('deflate-raw')), { headers: { 'Content-Type': 'application/wasm' } });
      if (n === 'godot.pck') return new Response((await file('game.wasm')).slice(19));
      return real(u, o);
    };
    await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'godot.js'; s.onload = ok; s.onerror = () => no(Error('godot.js')); document.head.append(s); });
    engine = new Engine({ args: [], canvasResizePolicy: 0, emscriptenPoolSize: 8, ensureCrossOriginIsolationHeaders: false, executable: 'godot', experimentalVK: false, fileSizes: {}, focusCanvas: true, gdextensionLibs: [], godotPoolSize: 4, canvas,
      onPrintError: (...a) => console.error(...a) });
    await engine.startGame({ onProgress() {} });
    await new Promise((k) => setTimeout(k, 250));
    front.hidden = true; $('foot').hidden = false;
  };
  const card = () => new Promise((ok) => {
    const phone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
    if (framed || alone || !phone) return ok();
    document.querySelector('#bar').hidden = true; word.hidden = true; $('add').style.display = 'block';
    $('here').onclick = () => { $('add').style.display = 'none'; word.hidden = false; ok(); };
  });
  const start = async () => {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl || !window.DecompressionStream || !window.WebAssembly) { say('This browser is too old for the game. Update your phone to iOS 16.4 or later.'); return; }
      const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      if (!framed && navigator.serviceWorker) navigator.serviceWorker.register('sw.js').catch(() => {});
      await card();
      let have = await newest();
      if (framed || !have) {                                  // the page in Claude is always the newest one
        say('Getting the lamps');
        let v = null; try { v = await list(); } catch (e) { if (!have) throw e; }
        if (v && (!have || v.build > have.v.build)) {
          mine = v;
          const kept = await fill(v, (p) => { bar.style.width = p * 100 + '%'; });
          have = kept ? await newest() : null;
        }
      }
      if (have) { mine = have.v; store = have.c; }
      bar.style.width = '100%';
      app.version = mine.version;
      try { for (const k of await caches.keys()) if (k.startsWith(NAME) && k !== NAME + mine.build) await caches.delete(k); } catch { /* */ }
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      await run();
    } catch (e) {
      console.error(e); front.hidden = false;
      say('The game did not start. Check your internet, then close it and open it again. (' + (e && e.message || e) + ')');
    }
  };
  start();
})();
