// App instalável do GRD: o app É o site. Sempre busca a versão publicada (rede primeiro);
// a cópia local só serve para abrir a tela quando não há internet.
// Dados da nuvem (Supabase) nunca passam por aqui nem ficam guardados no aparelho.
const VERSAO = "grd-app-2026-12-11a";
const ARQUIVOS = ["./", "index.html", "style.css", "app.js", "assistente.js", "tutorial.js", "esquema.js", "config.js",
  "fundo.jpg", "manifest.json", "icone-192.png", "icone-512.png", "icone-maskable.png", "icone-apple.png", "favicon.ico"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;  // nuvem e outros sites: direto, sem cópia
  e.respondWith((async () => {
    try {
      const resp = await fetch(req, { cache: "no-cache" });  // revalida: publicou no GitHub, o app já mostra
      if (resp.ok && resp.type === "basic") {
        const copia = resp.clone();
        caches.open(VERSAO).then((c) => c.put(req, copia));
      }
      return resp;
    } catch {
      const c = await caches.match(req, { ignoreSearch: true });
      if (c) return c;
      if (req.mode === "navigate") return (await caches.match("index.html")) || Response.error();
      return Response.error();
    }
  })());
});
