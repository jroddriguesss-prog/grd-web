// App instalÃ¡vel do GRD: o app Ã‰ o site. Sempre busca a versÃ£o publicada (rede primeiro);
// a cÃ³pia local sÃ³ serve para abrir a tela quando nÃ£o hÃ¡ internet.
// Dados da nuvem (Supabase) nunca passam por aqui nem ficam guardados no aparelho.
const VERSAO = "grd-teste-2026-12-15a";
const ARQUIVOS = ["./", "index.html", "style.css", "app.js", "assistente.js", "tutorial.js", "esquema.js", "config.js", "eletrico.js",
  "fundo.jpg", "manifest.json", "icone-192.png", "icone-512.png", "icone-maskable.png", "icone-apple.png", "favicon.ico"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("grd-teste-") && k !== VERSAO).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;  // nuvem e outros sites: direto, sem cÃ³pia
  e.respondWith((async () => {
    try {
      const resp = await fetch(req, { cache: "no-cache" });  // revalida: publicou no GitHub, o app jÃ¡ mostra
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

// NotificaÃ§Ãµes do app: enviadas pela ponte do notebook e cifradas para este aparelho.
// Com o app aberto e em primeiro plano, a notificaÃ§Ã£o aparece sem som.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { corpo: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    const janelas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const vendo = janelas.some((c) => c.visibilityState === "visible" && c.focused);
    await self.registration.showNotification(String(d.titulo || "GRD"), {
      body: String(d.corpo || ""), icon: "icone-192.png", lang: "pt-BR",
      tag: d.tag ? String(d.tag) : undefined, renotify: !!d.tag && !vendo, silent: vendo,
      data: { area: typeof d.area === "string" ? d.area : "", opcoes: d.opcoes && typeof d.opcoes === "object" ? d.opcoes : {} },
    });
  })());
});

// Clique: abre o app (ou traz a janela aberta para a frente) jÃ¡ na tela do aviso.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const alvo = e.notification.data || {};
  e.waitUntil((async () => {
    const janelas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const app = janelas.find((c) => c.url.startsWith(self.registration.scope));
    if (app) {
      try { await app.focus(); } catch { /* o sistema pode recusar o foco */ }
      app.postMessage({ tipo: "abrir", area: alvo.area || "", opcoes: alvo.opcoes || {} });
      return;
    }
    const url = new URL("./", self.registration.scope);
    if (alvo.area) url.searchParams.set("abrir", JSON.stringify({ area: alvo.area, opcoes: alvo.opcoes || {} }));
    await self.clients.openWindow(url.href);
  })());
});
