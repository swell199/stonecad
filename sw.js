// Opens the locked files of the program and keeps them on this device: it opens fast, and with no internet too.
// A new version has a new name here, so the device fetches it in the background and shows it the next time.
// The key, and how a locked file is opened. The same text goes into the door page, the worker and the program's page.
const SALT = 'swell199.github.io/stonecad/';
const utf = (s) => new TextEncoder().encode(s);
/** From the code in the link to the key. Slow on purpose, so codes cannot be tried one after the other. */
async function rawKey(code) {
  const k = await crypto.subtle.importKey('raw', utf(code.toLowerCase().replace(/[^a-z0-9]/g, '')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf(SALT), iterations: 600000 }, k, 256));
}
/** One locked file: a byte that tells whether it was packed small, 12 bytes that are its own, and the locked data. */
async function unseal(b, path, raw) {
  const k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const d = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(1, 13), additionalData: utf(`${b[0]} ${path}`) }, k, b.subarray(13));
  return b[0] ? new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : d;
}
/** The key and the code stay on this device. */
function kept(act) {
  return new Promise((ok, no) => {
    const q = indexedDB.open('stonecad.door', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('door');
    q.onerror = () => no(q.error);
    q.onsuccess = () => {
      const t = q.result.transaction('door', 'readwrite');
      const r = act(t.objectStore('door'));
      t.oncomplete = () => (q.result.close(), ok(r.result));
      t.onerror = t.onabort = () => no(t.error);
    };
  });
}

const APP = 'stonecad-app-1280f4e00e';
const FILES = 'stonecad-files-4c863db852';
const FIRST = [["./","page.html","229,56,90,68,199,145,136,46,230,191,106,100"],["./app-660a122a73.js","app-660a122a73.js"]];
const ENGINE = ["pack/cad/LICENSE.txt","pack/cad/engine.wasm.gz","pack/pdf/jbig2.wasm.gz","pack/pdf/openjpeg.wasm.gz","pack/pdf/pdf.min.mjs.gz","pack/pdf/pdf.worker.min.mjs.gz"];
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', txt: 'text/plain; charset=utf-8', jpg: 'image/jpeg', png: 'image/png' };
const here = new URL('./', self.location.href);
let raw;
/** @param mark the first bytes of the file as this version has it: a server may still hand out the older one for a while */
async function bring(path, cache, mark) {
  raw ??= await kept((s) => s.get('key'));
  if (!raw) throw new Error('no key on this device yet');
  const r = await fetch(new URL(`${path}.x`, here), { cache });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (mark && String(b.subarray(1, 13)) !== mark) throw new Error(`${path}: not of this version yet`);
  return new Response(await unseal(b, path, raw), { headers: { 'Content-Type': TYPES[path.split('.').pop()] ?? 'application/octet-stream' } });
}
self.addEventListener('install', (e) => {
  const all = async () => {
    const c = await caches.open(APP);
    await Promise.all(FIRST.map(async ([url, path, mark]) => c.put(url, await bring(path, 'reload', mark))));
    await self.skipWaiting();
  };
  e.waitUntil(all());
});
self.addEventListener('activate', (e) => {
  const all = async () => {
    // other pages live at this address too: only what is ours is put away. The version before this one stays,
    // for a page that opened with it a moment ago and has yet to ask for its program.
    const older = (await caches.keys()).filter((k) => k.startsWith('stonecad-') && k !== APP && k !== FILES);
    const last = older.filter((k) => k.startsWith('stonecad-app-')).pop();
    await Promise.all(older.filter((k) => k !== last).map((k) => caches.delete(k)));
    await self.clients.claim();
  };
  e.waitUntil(all());
});
// the program is on the screen: now what the free modeller and the reader of PDF files need, so they work with no internet
let engine;
self.addEventListener('message', (e) => {
  const all = async () => {
    const c = await caches.open(FILES);
    for (const p of ENGINE) if (!(await c.match(`./${p}`))) await c.put(`./${p}`, await bring(p, 'no-cache'));
  };
  // the page writes here more than once: the files are fetched once
  engine ??= all().catch(() => (engine = undefined));
  e.waitUntil(engine);
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !u.href.startsWith(here.href)) return;
  const page = e.request.mode === 'navigate';
  const path = page ? 'page.html' : decodeURIComponent(u.pathname.slice(here.pathname.length));
  if (!page && /^(sw\.js|manifest\.webmanifest|icon-\d+\.png)$|\.x$/.test(path)) return;
  const answer = async () => {
    const [app, files] = await Promise.all([caches.open(APP), caches.open(FILES)]);
    const hit = page ? await app.match('./') : await caches.match(e.request);
    if (hit) return hit;
    try {
      const r = await bring(path, 'no-cache');
      e.waitUntil(page ? app.put('./', r.clone()) : files.put(e.request, r.clone()));
      return r;
    } catch {
      // with no key this is the door; and what is not there stays not there
      return fetch(e.request);
    }
  };
  e.respondWith(answer());
});
