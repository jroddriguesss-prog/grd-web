// SITE DE TESTE do GRD (só existe em /grd-web/teste/; nunca vai para o site oficial).
// Carregado antes de tudo: separa o armazenamento do navegador do site oficial, marca a tela como teste
// e deixa entrar só Administrador. Os dados e o login são os da nuvem de verdade.
(() => {
  // 1) Armazenamento separado: o site oficial e o de teste ficam no mesmo endereço base, então tudo que o
  //    teste guarda no navegador ganha o prefixo "grd-teste:" (sessão, tema, conversas, preferências).
  const P = "grd-teste:", S = Storage.prototype, g = S.getItem, s = S.setItem, r = S.removeItem;
  S.getItem = function (k) { return g.call(this, P + k); };
  S.removeItem = function (k) { return r.call(this, P + k); };
  // 2) Só Administrador: a sessão de outro perfil não é guardada e a tela volta ao login.
  S.setItem = function (k, v) {
    if (k === "grd-web-sessao") {
      let papel = "";
      try { papel = JSON.parse(v).papel; } catch { /* sessão ilegível: segue o site */ }
      if (papel && papel !== "Administrador") {
        r.call(localStorage, P + k); r.call(sessionStorage, P + k);
        alert("Este é o SITE DE TESTE do GRD: só contas de Administrador entram aqui.\n\nUse o site oficial: https://jroddriguesss-prog.github.io/grd-web/");
        location.reload();
        return;
      }
    }
    return s.call(this, P + k, v);
  };
  // 3) Marca visível em todas as telas e no título da aba.
  const faixa = () => {
    if (document.getElementById("faixa-site-teste")) return;
    const d = document.createElement("div");
    d.id = "faixa-site-teste";
    d.textContent = "SITE DE TESTE • dados reais da nuvem • ações valem de verdade";
    d.title = "Mudanças novas aparecem aqui primeiro. O site oficial é https://jroddriguesss-prog.github.io/grd-web/";
    d.style.cssText = "position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483000;pointer-events:none;"
      + "background:repeating-linear-gradient(135deg,#c2185b 0 12px,#ad1457 12px 24px);color:#fff;font:800 11px/1 Segoe UI,Arial,sans-serif;"
      + "letter-spacing:.6px;padding:5px 14px 6px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.35);white-space:nowrap";
    document.body.appendChild(d);
    document.documentElement.style.boxShadow = "inset 0 3px 0 #c2185b";
  };
  const titulo = () => { if (!document.title.startsWith("TESTE")) document.title = "TESTE • " + document.title; };
  document.addEventListener("DOMContentLoaded", () => {
    faixa(); titulo();
    const t = document.querySelector("title");
    if (t) new MutationObserver(titulo).observe(t, { childList: true });
  });
})();
