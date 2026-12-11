// GRD | Centro de Controle — consulta web (somente leitura), no visual do app.
// Lê a mesma base que o "GRD Nuvem": login no Supabase, última publicação, base.json.gz.
import { CONFIG } from "./config.js";
import { ESQUEMA } from "./esquema.js";

const $ = (id) => document.getElementById(id);
const POR_PAGINA = 200;
const CHAVE_SESSAO = "grd-web-sessao";
const COR = { amber: "#F5A524", gold: "#FB923C", green: "#4ADE80", red: "#F87171", blue: "#60A5FA", muted: "#A3ABB6" };
let sessao = null;   // {access, refresh, expira, usuario, papel, areas}
let base = null;     // Management decodificado
let execucoes = [];  // histórico de execuções (tendência)
let pub = null;      // última publicação
let atual = "Início";

// ---------------- HTTP / Supabase ----------------
async function http(metodo, caminho, { corpo, token, bruto } = {}) {
  const headers = { apikey: CONFIG.chavePublica };
  if (token) headers.Authorization = "Bearer " + token;
  if (corpo !== undefined) headers["Content-Type"] = "application/json";
  let r;
  try {
    r = await fetch(CONFIG.url + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  } catch {
    throw new Error("Sem conexão com a nuvem. Confira a internet.");
  }
  if (!r.ok) {
    const e = new Error("HTTP " + r.status);
    e.status = r.status;
    throw e;
  }
  return bruto ? r : r.status === 204 ? null : r.json();
}

function guardar() { sessionStorage.setItem(CHAVE_SESSAO, JSON.stringify(sessao)); }

async function tokenValido() {
  if (!sessao) throw sairComMotivo("Entre novamente.");
  if (sessao.expira - Date.now() > 120000) return sessao.access;
  try {
    const d = await http("POST", "/auth/v1/token?grant_type=refresh_token", { corpo: { refresh_token: sessao.refresh } });
    Object.assign(sessao, { access: d.access_token, refresh: d.refresh_token, expira: Date.now() + d.expires_in * 1000 });
    guardar();
    return sessao.access;
  } catch {
    throw sairComMotivo("Sessão expirada. Entre novamente.");
  }
}

function uidDoToken(access) {
  const parte = access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(atob(parte + "=".repeat((4 - (parte.length % 4)) % 4))).sub;
}

async function entrar(usuario, senha) {
  const nome = usuario.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(nome)) throw new Error("Usuário ou senha incorretos.");
  let d;
  try {
    d = await http("POST", "/auth/v1/token?grant_type=password", { corpo: { email: `${nome}@${CONFIG.dominio}`, password: senha } });
  } catch (e) {
    if (e.status === 429) throw new Error("Muitas tentativas. Aguarde alguns minutos.");
    if (e.status) throw new Error("Usuário ou senha incorretos.");
    throw e;
  }
  const perfis = await http("GET", `/rest/v1/perfis?select=usuario,papel,areas,ativo&id=eq.${uidDoToken(d.access_token)}`, { token: d.access_token });
  const p = perfis[0];
  if (!p || !p.ativo) throw new Error("Usuário ou senha incorretos.");
  sessao = { access: d.access_token, refresh: d.refresh_token, expira: Date.now() + d.expires_in * 1000, usuario: p.usuario, papel: p.papel, areas: p.areas };
  guardar();
}

async function sair() {
  const s = sessao;
  sessao = null; base = null; pub = null;
  sessionStorage.removeItem(CHAVE_SESSAO);
  if (s) { try { await http("POST", "/auth/v1/logout", { corpo: {}, token: s.access }); } catch { /* sem efeito */ } }
  mostrarLogin();
}

function sairComMotivo(msg) {
  sessao = null; base = null;
  sessionStorage.removeItem(CHAVE_SESSAO);
  mostrarLogin(msg);
  return new Error(msg);
}

// ---------------- Formato publicado (central_wire) ----------------
function decodificar(x) {
  if (x === null || typeof x !== "object") return x;
  const [tipo, ...v] = x;
  if (ESQUEMA[tipo]) {
    const campos = ESQUEMA[tipo];
    if (campos.length !== v.length) throw new Error("Base publicada em versão diferente deste site.");
    const o = { _tipo: tipo };
    campos.forEach((c, i) => (o[c] = decodificar(v[i])));
    return o;
  }
  switch (tipo) {
    case "tuple": case "list": case "set": return v.map(decodificar);
    case "path": case "date": case "datetime": return v[0];
    case "dict": {
      const pares = v.map(([k, val]) => [decodificar(k), decodificar(val)]);
      return pares.every(([k]) => typeof k === "string") ? Object.fromEntries(pares) : pares;
    }
    default: throw new Error("Tipo desconhecido na base: " + tipo);
  }
}

async function baixarBase() {
  const token = await tokenValido();
  const ult = await http("GET", "/rest/v1/publicacoes?select=pasta,protocolo,criada_em,resumo&order=id.desc&limit=1", { token });
  if (!ult.length) throw new Error("Nenhuma base publicada na nuvem ainda.");
  if (ult[0].protocolo !== CONFIG.protocolo) throw new Error("A base publicada é de uma versão diferente deste site.");
  if (!/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/.test(ult[0].pasta)) throw new Error("Publicação inválida.");
  const r = await http("GET", `/storage/v1/object/authenticated/publicacoes/${ult[0].pasta}/base.json.gz`, { token, bruto: true });
  const texto = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).text();
  const tupla = decodificar(JSON.parse(texto));
  if (!Array.isArray(tupla) || tupla.length !== 13 || !tupla[0]) throw new Error("Base publicada em formato inesperado.");
  pub = ult[0];
  base = tupla[0];
  execucoes = Array.isArray(tupla[1]) ? tupla[1] : [];
}

// ---------------- Utilidades ----------------
const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");
const pct = (v, t) => (t ? (100 * v / t).toFixed(1).replace(".", ",") + "%" : "—");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dobrar = (s) => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const quando = (iso) => (iso ? String(iso).replace("T", " ").slice(0, 19) : "—");
const quandoLocal = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const classeStatus = (s) => { const k = String(s || "").split(" ")[0]; return k ? ` class="c-${esc(k)}"` : ""; };
const grdTxt = (g) => String(g ?? "");

function carregando(msg) {
  $("carregando-txt").textContent = msg || "";
  $("carregando").hidden = !msg;
}
function aviso(msg) {
  const d = document.createElement("div");
  d.className = "aviso"; d.textContent = msg;
  $("avisos").appendChild(d);
  setTimeout(() => d.remove(), 4500);
}

// Ícones desenhados como no app (qt_visual.icon), grade 24×24.
const ICONES = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  refresh: '<path d="M19.4 7.5A9 9 0 0 0 3.6 9"/><path d="M4.6 16.5A9 9 0 0 0 20.4 15"/><path d="M3 4v7h7"/><path d="M21 20v-7h-7"/>',
  kanban: '<rect x="2" y="3" width="5" height="18" rx="1"/><rect x="10" y="3" width="5" height="13" rx="1"/><rect x="18" y="3" width="4" height="8" rx="1"/>',
  zap: '<path d="M13 2 4 14h7l-1 8 10-12h-7z"/>',
  chart: '<path d="M3 3v18h19"/><rect x="6" y="13" width="3" height="5"/><rect x="12" y="9" width="3" height="9"/><rect x="18" y="4" width="3" height="14"/>',
  bot: '<rect x="3" y="7" width="18" height="14" rx="1"/><path d="M12 7V3"/><circle cx="12" cy="3" r="1"/><circle cx="8" cy="12" r="1"/><circle cx="16" cy="12" r="1"/><path d="M8 17h8"/>',
  send: '<path d="M3 4l18 8-18 8 4-8z"/><path d="M7 12h14"/>',
  back: '<path d="M20 12H4"/><path d="M10 6l-6 6 6 6"/>',
  trace: '<path d="M6 5v14"/><circle cx="6" cy="5" r="2"/><circle cx="6" cy="12" r="2"/><circle cx="6" cy="19" r="2"/><path d="M10 5h11M10 12h8M10 19h11"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 9v5"/><circle cx="12" cy="17.5" r=".6"/>',
  export: '<path d="M3 12v9h18v-9"/><path d="M12 16V3"/><path d="M7 8l5-5 5 5"/>',
  history: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',
  backup: '<rect x="3" y="7" width="18" height="14" rx="1"/><path d="M3 7l4-4h10l4 4"/><path d="M9 13h6"/>',
  settings: '<circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/><path d="M19 12h3M2 12h3M12 2v3M12 19v3M17 7l2-2M5 19l2-2M17 17l2 2M5 5l2 2"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M7 12l3 3 7-7"/>',
  cross: '<circle cx="12" cy="12" r="9"/><path d="M8 8l8 8M16 8l-8 8"/>',
  database: '<ellipse cx="12" cy="6" rx="9" ry="3"/><path d="M3 6v12M21 6v12"/><path d="M3 15c0 1.7 4 3 9 3s9-1.3 9-3"/><path d="M3 18c0 1.7 4 3 9 3s9-1.3 9-3"/>',
  files: '<rect x="7" y="3" width="13" height="18" rx="1"/><path d="M4 6v12"/><path d="M10 9h7M10 13h7"/>',
  layers: '<path d="M2 8l10-5 10 5-10 5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  folder: '<path d="M3 20V5h7l2 3h9v12z"/>',
};
const ico = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONES[n] || '<rect x="4" y="4" width="16" height="16" rx="1"/>'}</svg>`;

// ---------------- Navegação (mesmas áreas e grupos do app) ----------------
const AREAS = {
  "Visão geral": "dashboard", "Consolidação": "refresh", "Central de consulta": "search", "Rastreabilidade": "trace",
  "Pendências": "alert", "Envio SIGEM": "send", "Emissões": "files", "Auditoria": "check", "Automações": "zap",
  "Indicadores": "chart", "Assistente Inteligente": "bot", "Exportações": "export", "Histórico": "history",
  "Backups": "backup", "Configurações": "settings", "Planejamento": "kanban",
};
const SECOES = [
  ["Operação", ["Visão geral", "Consolidação", "Pendências", "Envio SIGEM", "Emissões"]],
  ["Consulta", ["Central de consulta", "Rastreabilidade", "Histórico", "Exportações"]],
  ["Gestão", ["Planejamento", "Indicadores", "Auditoria", "Assistente Inteligente", "Automações"]],
  ["Sistema", ["Backups", "Configurações"]],
];
const GRUPOS_INICIO = [
  ["01  •  OPERAÇÃO DIÁRIA", ["Consolidação", "Central de consulta", "Pendências", "Envio SIGEM", "Emissões", "Rastreabilidade"]],
  ["02  •  GESTÃO E ACOMPANHAMENTO", ["Visão geral", "Auditoria", "Automações", "Indicadores", "Assistente Inteligente", "Planejamento", "Histórico", "Exportações", "Backups", "Configurações"]],
];
const NA_WEB = new Set(["Visão geral", "Central de consulta", "Pendências"]);
const disponivel = (n) => NA_WEB.has(n) && (sessao.papel === "Administrador" || sessao.papel === "Supervisor" || !sessao.areas || sessao.areas.includes(n) || sessao.papel === "Visualizador");

function montarNav() {
  $("nav").innerHTML = `<button class="nav-item${atual === "Início" ? " ativo" : ""}" data-area="Início">${ico("dashboard")}<span class="rot">Início</span></button>` +
    SECOES.map(([s, nomes]) => `<div class="nav-secao">${s}</div>` + nomes.map((n) => {
      const ok = disponivel(n);
      return `<button class="nav-item${ok ? "" : " off"}${atual === n ? " ativo" : ""}" data-area="${n}" title="${ok ? n : n + " — disponível no app instalado"}">${ico(AREAS[n])}<span class="rot">${n}</span></button>`;
    }).join("")).join("");
  $("nav").querySelectorAll(".nav-item").forEach((b) => (b.onclick = () => irPara(b.dataset.area)));
}

function irPara(area, opcoes = {}) {
  if (area !== "Início" && !disponivel(area)) { aviso(`${area}: disponível apenas no app instalado.`); return; }
  atual = area;
  $("trilha").textContent = "CENTRO DE CONTROLE  /  " + area.toUpperCase();
  montarNav();
  const c = $("conteudo");
  c.scrollTop = 0;
  if (area === "Início") desenharInicio();
  else if (area === "Visão geral") desenharVisao();
  else if (area === "Central de consulta") desenharConsulta(opcoes);
  else if (area === "Pendências") desenharPendencias(opcoes);
}

// ---------------- Telas ----------------
function mostrarLogin(msg = "") {
  $("tela-app").hidden = true;
  $("tela-login").hidden = false;
  $("erro-login").textContent = msg;
  $("senha").value = "";
}

function mostrarApp() {
  $("tela-login").hidden = true;
  $("tela-app").hidden = false;
  $("btn-conta").innerHTML = ico("settings") + "Conta";
  $("btn-conta").className = "btn";
  $("btn-conta").title = `${sessao.usuario} • ${sessao.papel}`;
  $("btn-busca").innerHTML = ico("search");
  $("btn-busca").className = "btn";
  $("conta-info").textContent = `${sessao.usuario} • ${sessao.papel}`;
  $("nav-recolher").innerHTML = ico("menu") + '<span class="rot">Navegação</span>';
  document.title = "GRD | Centro de Controle • V5.6.2 • NUVEM";
  desenharCircuito();
  irPara(atual);
}

function secao(titulo, sub, acoes = "") {
  return `<div class="secao-topo"><div class="tit"><h2 class="titulo">${titulo}</h2><div class="mudo">${sub}</div></div>${acoes}</div>`;
}
const recarregarBtn = `<button class="btn" data-acao="recarregar">${ico("refresh")}Recarregar</button>`;

function cartao(titulo, icone, cor, valor, extra = "", acao = "", mini = false) {
  return `<div class="cartao${acao ? " clic" : ""}${mini ? " mini" : ""}" ${acao ? `data-ir="${esc(acao)}"` : ""} title="${acao ? "Clique para abrir os registros relacionados." : ""}">
    <div class="cab" style="--c:${cor}"><span style="color:${cor}">${ico(icone)}</span><span>${titulo}</span></div>
    <div class="val"><span class="num" style="color:${cor}">${valor}</span><span class="extra" style="color:${cor}">${extra}</span></div></div>`;
}

function rosca(linhas, modo) {
  const total = linhas.reduce((s, [, v]) => s + v, 0);
  const r = 80, cx = 95, cy = 95, circ = 2 * Math.PI * r;
  let ini = 0;
  const arcos = total ? linhas.map(([n, v, c]) => {
    const tam = circ * v / total;
    const a = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c}" stroke-width="18" stroke-dasharray="${tam} ${circ - tam}" stroke-dashoffset="${-ini}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(n)}: ${fmt(v)} (${pct(v, total)})</title></circle>`;
    ini += tam; return a;
  }).join("") : "";
  const centro = modo === "approved" ? pct(linhas[0][1], total) : fmt(total);
  const rot = modo === "approved" ? "APROVAÇÃO" : modo === "delivery" ? "APROVADOS" : "OCORRÊNCIAS";
  return `<div class="rosca"><svg viewBox="0 0 190 190"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#2A2F37" stroke-width="18"/>${arcos}
    <text x="${cx}" y="${cy + 2}" text-anchor="middle" fill="#ECEFF3" font-size="26" font-weight="700">${centro}</text>
    <text x="${cx}" y="${cy + 24}" text-anchor="middle" fill="#A3ABB6" font-size="10">${rot}</text></svg>
    <div class="leg">${linhas.map(([n, v, c]) => `<div class="it"><span class="q" style="background:${c}"></span><b>${esc(n)}</b><span class="mudo">${fmt(v)}  |  ${pct(v, total)}</span></div>`).join("")}</div></div>`;
}

function barras100(porPasta) {
  const partes = [["APROVADO", "Aprovadas", COR.green], ["REPROVADO", "Reprovadas", COR.red], ["EM ANÁLISE", "Em análise", COR.gold], ["REVISAR", "Revisar", COR.muted]];
  const rot = [["ELÉTRICA", "Elétrica"], ["INSTRUMENTAÇÃO", "Instrumentação"], ["Outras / múltiplas", "Outras / múltiplas"]];
  const linhas = rot.filter(([k]) => porPasta[k] || k !== "Outras / múltiplas").map(([k, n]) => {
    const vals = partes.map(([s]) => (porPasta[k] || {})[s] || 0), tot = vals.reduce((a, b) => a + b, 0);
    return `<div class="b100"><div class="t"><b>${n}</b><span class="mudo">${tot ? pct(vals[0], tot) + " aprov. • " + fmt(tot) : "Sem registros"}</span></div>
      <div class="trilho">${vals.map((v, i) => (tot && v ? `<div style="width:${100 * v / tot}%;background:${partes[i][2]}" title="${partes[i][1]}: ${fmt(v)}"></div>` : "")).join("")}</div></div>`;
  }).join("");
  return `<div class="barras100">${linhas}<div class="leg2">${partes.map(([, n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("")}</div></div>`;
}

function tendencia() {
  const dados = execucoes.filter((r) => r[2] && !r[5] && r[3] && Number.isInteger(r[3]["Registros consolidados sem conflito"]))
    .map((r) => [quando(r[1]).slice(0, 16), r[3]["Registros consolidados sem conflito"]]).reverse().slice(-12);
  if (!dados.length) return `<div class="mudo" style="text-align:center;padding:40px 0">Histórico ainda indisponível</div>`;
  const W = 600, H = 120, l = 24, rr = W - 24, t = 14, b = H - 24;
  const vals = dados.map((d) => d[1]), lo = Math.min(...vals), hi = Math.max(...vals), sp = Math.max(1, hi - lo);
  const pts = dados.map(([d, v], i) => [dados.length === 1 ? (l + rr) / 2 : l + (rr - l) * i / (dados.length - 1), hi !== lo ? b - (v - lo) / sp * (b - t) : (t + b) / 2, d, v]);
  const linha = pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
  return `<svg class="tend" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F5A524" stop-opacity=".19"/><stop offset="1" stop-color="#F5A524" stop-opacity="0"/></linearGradient></defs>
    ${[t, (t + b) / 2, b].map((y) => `<line x1="${l}" x2="${rr}" y1="${y}" y2="${y}" stroke="#2C3139" stroke-dasharray="4 4"/>`).join("")}
    ${pts.length > 1 ? `<polygon points="${pts[0][0]},${b} ${linha} ${pts[pts.length - 1][0]},${b}" fill="url(#g)"/><polyline points="${linha}" fill="none" stroke="#F5A524" stroke-width="2"/>` : ""}
    ${pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="#F5A524"><title>${p[2]}: ${fmt(p[3])}</title></circle>`).join("")}
    <text x="${l}" y="${H - 6}" fill="#A3ABB6" font-size="11">${dados[0][0].slice(0, 10)}</text>
    <text x="${rr}" y="${H - 6}" fill="#A3ABB6" font-size="11" text-anchor="end">${dados[dados.length - 1][0].slice(0, 10)}</text></svg>`;
}

function desenharInicio() {
  const t = base.totals || {}, st = base.status_counts || {};
  const tiles = GRUPOS_INICIO.map(([g, nomes]) => `<div class="grupo-tit">${g}</div><div class="tiles">${nomes.map((n) => {
    const ok = disponivel(n);
    return `<button class="tile${ok ? "" : " off"}" data-area="${n}" title="${ok ? n : n + " — disponível no app instalado"}">${ico(AREAS[n])}<span>${n}</span></button>`;
  }).join("")}</div>`).join("");
  $("conteudo").innerHTML = `<div class="pagina">
    <div class="superficie inicio-topo">
      <div style="flex:1;min-width:240px"><h2 class="titulo">Início • Central de acesso</h2>
        <div class="mudo">Controle da qualidade  •  Elétrica, Instrumentação e Telecom</div>
        <div class="mudo" style="margin-top:6px">Sessão: ${esc(sessao.usuario)} • ${esc(sessao.papel)} • acesso pela nuvem (web)</div></div>
      <div class="estado">●  BASE PUBLICADA<br><span class="mudo" style="font-weight:400">Consolidada em ${quando(base.last_run)}<br>Publicada em ${quandoLocal(pub.criada_em)}</span></div>
    </div>
    <div class="grade-cartoes">
      ${cartao("Registros consolidados", "database", COR.amber, fmt(t.consolidated), "", "Central de consulta")}
      ${cartao("Reprovadas na última GRD", "cross", COR.red, fmt(st["REPROVADO"]), "", "Pendências|Reprovação atual")}
      ${cartao("Em análise na última GRD", "history", COR.gold, fmt(st["EM ANÁLISE"]), "", "Pendências|Em análise atual")}
      ${cartao("Alertas", "alert", COR.gold, fmt(t.pending), "", "Pendências|Todas")}
    </div>
    <div class="superficie"><div class="linha"><h3 class="sec">Módulos do sistema</h3><span class="esp"></span><span class="mudo">${Object.keys(AREAS).length} áreas • ${NA_WEB.size} na versão web</span></div>${tiles}</div>
  </div>`;
  ligarConteudo();
}

function desenharVisao() {
  const m = base, t = m.totals || {}, st = m.status_counts || {};
  const total = ["APROVADO", "REPROVADO", "EM ANÁLISE", "REVISAR"].reduce((s, k) => s + (st[k] || 0), 0);
  const fc = m.folder_counts || {};
  const ent = {}; (m.deliveries || []).forEach((d) => (ent[d.state] = (ent[d.state] || 0) + 1));
  const saude = [["pending", "Alertas", "Todas"], ["conflicts", "Conflitos", "Chave conflitante"], ["errors", "Erros de leitura", "Erro de leitura"], ["missing", "Arquivos ausentes", "Ausente pendente"]];
  const tecnico = ["errors", "conflicts", "missing"].some((k) => t[k]);
  $("conteudo").innerHTML = `<div class="pagina">
    ${secao("Visão geral", "Indicadores do último estado confirmado no SQLite", recarregarBtn)}
    <div class="mudo" style="margin-top:-7px">Banco confirmado: ${quando(m.last_run)}  |  publicado na nuvem em ${quandoLocal(pub.criada_em)}</div>
    <div class="superficie linha" style="padding:8px;align-self:flex-start"><h3 class="sec" style="margin-right:12px">Acesso rápido</h3>
      <button class="btn primario" data-ir="Central de consulta">${ico("search")}Central de consulta</button>
      <button class="btn" data-ir="Pendências|Todas">${ico("alert")}Pendências</button></div>
    <div class="grade-cartoes">
      ${cartao("Registros consolidados", "database", COR.amber, fmt(t.consolidated), "", "Central de consulta")}
      ${cartao("Taxonomias distintas", "layers", COR.amber, fmt(t.documents), "", "Central de consulta")}
      ${cartao("GRDs distintas no consolidado", "files", COR.amber, fmt(t.grds), fmt(t.sources) + " fontes", "Central de consulta")}
      ${cartao("Aprovadas na última GRD", "check", COR.green, fmt(st["APROVADO"]), pct(st["APROVADO"] || 0, total), "Central de consulta|APROVADO")}
      ${cartao("Reprovadas na última GRD", "cross", COR.red, fmt(st["REPROVADO"]), pct(st["REPROVADO"] || 0, total), "Pendências|Reprovação atual")}
      ${cartao("Em análise na última GRD", "history", COR.gold, fmt(st["EM ANÁLISE"]), pct(st["EM ANÁLISE"] || 0, total), "Pendências|Em análise atual")}
    </div>
    <div class="grade-3">
      <div class="superficie bloco"><h3 class="sec">Situação atual das taxonomias</h3>
        ${rosca([["Aprovadas", st["APROVADO"] || 0, COR.green], ["Reprovadas", st["REPROVADO"] || 0, COR.red], ["Em análise", st["EM ANÁLISE"] || 0, COR.gold], ["Revisar", st["REVISAR"] || 0, COR.muted]], "approved")}
        <div class="mudo">Revisar: ${fmt(st["REVISAR"])} | última GRD entre revisões</div></div>
      <div class="superficie bloco"><h3 class="sec">Distribuição por pasta de origem</h3>
        ${rosca([["Elétrica", fc["ELÉTRICA"] || 0, COR.amber], ["Instrumentação", fc["INSTRUMENTAÇÃO"] || 0, COR.blue]], "total")}
        <div class="mudo">Telecom: ${fmt(t.telecom)}  •  ${fmt(t.telecom_ele)} em Elétrica / ${fmt(t.telecom_ins)} em Instrumentação</div></div>
      <div class="superficie bloco"><h3 class="sec">Aprovados no OneDrive • SIGEM</h3>
        ${rosca([["Postados", ent["POSTADO"] || 0, COR.green], ["Aguardando envio", ent["AGUARDANDO ENVIO"] || 0, COR.gold], ["Recusados", ent["RECUSADO SIGEM"] || 0, COR.red], ["Verificar", ent["VERIFICAR SIGEM"] || 0, COR.muted]], "delivery")}</div>
    </div>
    <div class="mudo">Comparação da mesma revisão • ${esc(m.delivery_note || "Consulta SIGEM ainda não carregada.")}</div>
    <div class="grade-3">
      <div class="superficie bloco" style="gap:7px"><div class="linha"><h3 class="sec">Saúde do sistema</h3><span class="esp"></span><button class="btn" data-ir="Pendências|Todas">${ico("alert")}Pendências</button></div>
        <div class="mudo">${tecnico ? "Há ocorrências técnicas a revisar" : "Sem erros de leitura, conflitos ou ausências"}</div>
        <div class="grade-2">${saude.map(([k, n, cat]) => { const v = t[k] || 0, c = k === "pending" ? COR.gold : v ? COR.red : COR.green; return cartao(n, k === "pending" ? "alert" : "check", c, fmt(v), "", "Pendências|" + cat, true); }).join("")}</div>
        <div class="mudo">Alertas podem se sobrepor; não são necessariamente itens distintos.</div></div>
      <div class="superficie bloco" style="gap:7px"><h3 class="sec">Aprovação por disciplina de origem</h3>
        <div class="mudo">Última GRD de cada taxonomia • entre revisões</div>${barras100(m.status_by_folder || {})}</div>
      <div class="superficie bloco" style="gap:5px"><h3 class="sec">Atividade recente</h3>
        <div class="mudo">Registros consolidados por execução • últimas 12</div>${tendencia()}
        <div class="mudo">${execucoes.length ? "Última execução: " + quando(execucoes[0][1]) + ` | ${fmt(execucoes[0][3]?.["Arquivos lidos"])} lidos / ${fmt(execucoes[0][3]?.["Arquivos sem alteração"])} sem alteração` : "Ainda sem execução confirmada"}</div></div>
    </div>
    <div class="nota">${[base.consulta.sigem_note, ...(base.consulta.extra_notes || [])].filter(Boolean).map(esc).join("<br>")}</div>
  </div>`;
  ligarConteudo();
}

// ---------- Tabelas paginadas com seleção e detalhe (como no app) ----------
function tabela(cab, linhas, celulas, pagina, aoMudar, aoSelecionar) {
  const total = Math.max(1, Math.ceil(linhas.length / POR_PAGINA));
  const p = Math.min(pagina, total - 1);
  const fatia = linhas.slice(p * POR_PAGINA, (p + 1) * POR_PAGINA);
  const caixa = $("caixa");
  caixa.innerHTML = `<table><thead><tr>${cab.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${fatia.map((x, i) =>
    `<tr data-i="${i}">${celulas(x).map(([v, st]) => `<td${st ? classeStatus(v) : ""} title="${esc(v)}">${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  caixa.querySelectorAll("tbody tr").forEach((tr) => (tr.onclick = () => {
    caixa.querySelectorAll("tr.sel").forEach((x) => x.classList.remove("sel"));
    tr.classList.add("sel");
    aoSelecionar(fatia[Number(tr.dataset.i)]);
  }));
  $("paginas").innerHTML = total > 1 ? `<button class="btn" ${p === 0 ? "disabled" : ""} data-p="${p - 1}">Anterior</button><span class="mudo">Página ${p + 1} de ${total}</span><button class="btn" ${p >= total - 1 ? "disabled" : ""} data-p="${p + 1}">Próxima</button>` : "";
  $("paginas").querySelectorAll("button").forEach((b) => (b.onclick = () => aoMudar(Number(b.dataset.p))));
  aoSelecionar(null);
}

const opcoes = (lista, sel) => lista.map((v) => `<option${v === sel ? " selected" : ""}>${esc(v)}</option>`).join("");

function desenharConsulta({ termo = "", status = "" } = {}) {
  const recs = base.consulta.records;
  const discs = ["Todas", ...new Set(recs.map((r) => r.raw[7]).filter(Boolean))];
  const sts = ["Todos", ...new Set(recs.map((r) => r.per_grd).filter(Boolean))];
  const atuais = ["Todos", ...new Set(recs.map((r) => r.latest).filter(Boolean))];
  $("conteudo").innerHTML = `<div class="pagina" style="gap:7px">
    ${secao("Central de consulta", "Pesquisa somente leitura • base publicada")}
    <div class="superficie filtros" style="padding:8px">
      <label style="flex:4">Pesquisar<input id="c-termo" type="search" placeholder="Taxonomia, TAG ou comentário" value="${esc(termo)}"></label>
      <label style="flex:1">GRD exata<input id="c-grd" type="text" placeholder="ex.: 00405" style="min-width:110px"></label>
      <label>Disciplina da pasta<select id="c-disc">${opcoes(discs)}</select></label>
      <label>Status desta GRD<select id="c-status">${opcoes(sts, status || "Todos")}</select></label>
      <label>Status atual<select id="c-atual">${opcoes(atuais)}</select></label>
      <label class="chk"><input id="c-conf" type="checkbox">Incluir conflitantes</label>
      <button class="btn" id="c-limpar">Limpar filtros</button>
      <button class="btn primario" id="c-ir">${ico("search")}Pesquisar</button>
    </div>
    <div class="linha"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div></div>
    <div class="tabela-caixa" id="caixa"></div>
    <pre class="detalhe" id="detalhe"></pre></div>`;
  const aplicar = (pag = 0) => {
    const tm = dobrar($("c-termo").value.trim()), g = $("c-grd").value.trim().replace(/^0+/, "");
    const d = $("c-disc").value, s = $("c-status").value, a = $("c-atual").value, conf = $("c-conf").checked;
    const lista = recs.filter((r) => (conf || !r.conflict) && (d === "Todas" || r.raw[7] === d) && (s === "Todos" || r.per_grd === s) && (a === "Todos" || r.latest === a)
      && (!g || String(r.raw[2]).split(",").some((x) => x.trim().replace(/^0+/, "") === g))
      && (!tm || dobrar(r.raw[0]).includes(tm) || dobrar(r.tag).includes(tm) || dobrar(r.raw[5]).includes(tm) || dobrar(r.raw[2]).includes(tm)));
    $("contagem").textContent = `${fmt(lista.length)} registro(s) no filtro • ${fmt(recs.length)} na base`;
    tabela(["GRD", "Taxonomia completa", "REV", "TAG / documento", "Status desta GRD", "Status atual", "Disciplina pasta", "Status SIGEM", "Situação fonte", "Tipo", "Status SGP"], lista,
      (r) => [[grdTxt(r.raw[2])], [r.raw[0]], [r.raw[1]], [r.tag], [r.per_grd, 1], [r.latest, 1], [r.raw[7]], [r.sigem ?? ""], [r.raw[r.raw.length - 1], 1], [r.conflict ? "CONFLITO" : "CONSOLIDADO", 1], [r.extra?.sgp?.text ?? ""]],
      pag, aplicar,
      (r) => ($("detalhe").textContent = r ? `${r.raw[0]} | REV ${r.raw[1]} | GRD ${grdTxt(r.raw[2])}\nTAG: ${r.tag || "—"}  •  Disciplina: ${r.raw[7] || "—"}\nStatus desta GRD: ${r.per_grd || "—"}  •  Status atual: ${r.latest || "—"}  •  SIGEM: ${r.sigem || "—"}  •  SGP: ${r.extra?.sgp?.text || "—"}\nComentário: ${r.raw[5] || "—"}` : "Selecione um registro para ver os detalhes."));
  };
  let atraso;
  $("c-termo").addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(() => aplicar(0), 250); });
  $("c-grd").addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(() => aplicar(0), 250); });
  ["c-disc", "c-status", "c-atual", "c-conf"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  $("c-ir").onclick = () => aplicar(0);
  $("c-limpar").onclick = () => desenharConsulta();
  aplicar(0);
}

const CATEGORIAS = ["Reprovação atual", "Em análise atual", "Status atual a revisar", "Divergência de disciplina", "Disciplina não identificada",
  "Chave conflitante", "Erro de leitura", "Ausente pendente", "Validação da fonte", "Varredura incompleta"];

function desenharPendencias({ categoria = "Operacionais" } = {}) {
  $("conteudo").innerHTML = `<div class="pagina" style="gap:9px">
    ${secao("Central de pendências", "Última GRD por taxonomia • alertas técnicos disponíveis em categorias separadas", recarregarBtn)}
    <div class="superficie filtros" style="padding:10px;max-width:1080px">
      <label>Categoria<select id="p-cat" style="min-width:234px">${opcoes(["Operacionais", "Todas", ...CATEGORIAS], categoria)}</select></label>
      <label>Disciplina<select id="p-disc" style="min-width:170px">${opcoes(["Todas", "ELÉTRICA", "INSTRUMENTAÇÃO", "Múltiplas", "Não identificada"])}</select></label>
      <label style="flex:1">Pesquisar<input id="p-termo" type="search" placeholder="Taxonomia, TAG, GRD ou texto"></label>
      <button class="btn primario" id="p-ir">${ico("search")}Filtrar</button>
      <button class="btn" id="p-limpar">Limpar filtros</button>
    </div>
    <div class="linha"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div></div>
    <div class="tabela-caixa" id="caixa"></div>
    <pre class="detalhe" id="detalhe"></pre></div>`;
  const aplicar = (pag = 0) => {
    const c = $("p-cat").value, d = $("p-disc").value, tm = dobrar($("p-termo").value.trim());
    const lista = base.pending.filter((p) => (c === "Todas" || (c === "Operacionais" && CATEGORIAS.slice(0, 3).includes(p.category)) || c === p.category)
      && (d === "Todas" || p.discipline === d)
      && (!tm || [p.category, p.discipline, p.grd, p.tax, p.tag, p.status, p.comment, p.detail].some((v) => dobrar(v).includes(tm))));
    $("contagem").textContent = `${fmt(lista.length)} alerta(s) no filtro`;
    tabela(["Categoria", "Disciplina", "GRD", "TAG", "Status", "Taxonomia completa", "Comentário"], lista,
      (p) => [[p.category], [p.discipline], [p.grd], [p.tag || String(p.path || "").split(/[\\/]/).pop()], [p.status, 1], [p.tax], [p.comment]],
      pag, aplicar,
      (p) => ($("detalhe").textContent = p ? `${p.tax || p.tag || p.category} | ${p.status} | GRD ${p.grd}\n${p.detail || ""}\nComentário: ${p.comment || "—"}` : "Selecione uma pendência."));
  };
  let atraso;
  $("p-termo").addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(() => aplicar(0), 250); });
  ["p-cat", "p-disc"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  $("p-ir").onclick = () => aplicar(0);
  $("p-limpar").onclick = () => desenharPendencias();
  aplicar(0);
}

function ligarConteudo() {
  const c = $("conteudo");
  c.querySelectorAll("[data-ir]").forEach((el) => (el.onclick = () => {
    const [area, extra] = el.dataset.ir.split("|");
    if (area === "Pendências") irPara(area, { categoria: extra || "Operacionais" });
    else irPara(area, extra ? { status: extra } : {});
  }));
  c.querySelectorAll(".tile").forEach((b) => (b.onclick = () => irPara(b.dataset.area)));
  c.querySelectorAll('[data-acao="recarregar"]').forEach((b) => (b.onclick = carregar));
}

// Trilhas de circuito do cabeçalho, com pulsos âmbar (como no app).
function desenharCircuito() {
  const svg = $("circuito"), w = 360, h = 80;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  let s = "";
  for (let i = 0; i < 7; i++) {
    const x0 = (i % 4) * 13 + 10, yy = 10 + i * 10, end = w - 8, mid = Math.min(end - 4, x0 + 150 + i * 14), ty = h / 2 - 24 + i * 8;
    const d = `M${x0},${yy} H${mid} V${ty} H${end}`;
    s += `<path d="${d}" fill="none" stroke="${i % 3 === 0 ? "#6B5530" : "#3A3F46"}" stroke-width="1"/><circle cx="${x0}" cy="${yy}" r="2.6" fill="#23272E" stroke="${i % 3 === 0 ? "#6B5530" : "#3A3F46"}"/>`;
    if (i % 2 === 0) s += `<circle r="4.3" fill="#5A4A2C"><animateMotion dur="3.1s" begin="${i * 0.4}s" repeatCount="indefinite" path="${d}"/></circle><circle r="2" fill="#F5A524"><animateMotion dur="3.1s" begin="${i * 0.4}s" repeatCount="indefinite" path="${d}"/></circle>`;
  }
  svg.innerHTML = s;
}

async function carregar() {
  try {
    carregando("Baixando a base da nuvem…");
    await baixarBase();
    mostrarApp();
  } catch (e) {
    if (sessao) mostrarLogin(e.message);
  } finally {
    carregando("");
  }
}

// ---------------- Eventos ----------------
$("form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  $("entrar").disabled = true;
  $("erro-login").textContent = "";
  try {
    carregando("Entrando…");
    await entrar($("usuario").value, $("senha").value);
    $("senha").value = "";
    atual = "Início";
    await carregar();
  } catch (e) {
    $("erro-login").textContent = e.message;
  } finally {
    $("entrar").disabled = false;
    carregando("");
  }
});
$("sair").onclick = () => { $("menu-conta").hidden = true; sair(); };
$("recarregar").onclick = () => { $("menu-conta").hidden = true; carregar(); };
$("btn-conta").onclick = (e) => { e.stopPropagation(); $("menu-conta").hidden = !$("menu-conta").hidden; };
document.addEventListener("click", (e) => { if (!$("menu-conta").contains(e.target)) $("menu-conta").hidden = true; });
$("nav-recolher").onclick = () => $("lateral").classList.toggle("recolhida");
const buscaGlobal = () => {
  const t = $("busca-global").value.trim();
  if (t && disponivel("Central de consulta")) irPara("Central de consulta", { termo: t });
};
$("busca-global").addEventListener("keydown", (e) => { if (e.key === "Enter") buscaGlobal(); });
$("btn-busca").onclick = buscaGlobal;

// Sessão da aba atual (fecha ao fechar o navegador).
try { sessao = JSON.parse(sessionStorage.getItem(CHAVE_SESSAO) || "null"); } catch { sessao = null; }
if (sessao) carregar(); else mostrarLogin();
