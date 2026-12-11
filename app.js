// GRD | Centro de Controle — consulta web (somente leitura), no visual do app.
// Lê a mesma base que o "GRD Nuvem": login no Supabase, última publicação, base.json.gz.
import { CONFIG } from "./config.js";
import { ESQUEMA } from "./esquema.js";
import { iniciarTutorial } from "./tutorial.js";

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

// "Lembrar meu acesso": a sessão (nunca a senha) fica no aparelho até o usuário sair.
// Sem a opção, ela fica só nesta aba e some ao fechar o navegador.
const CHAVE_USUARIO = "grd-web-usuario";
function guardar() {
  const dados = JSON.stringify(sessao);
  if (sessao.lembrar) { localStorage.setItem(CHAVE_SESSAO, dados); sessionStorage.removeItem(CHAVE_SESSAO); }
  else { sessionStorage.setItem(CHAVE_SESSAO, dados); localStorage.removeItem(CHAVE_SESSAO); }
}
function esquecerSessao() {
  sessionStorage.removeItem(CHAVE_SESSAO);
  localStorage.removeItem(CHAVE_SESSAO);
}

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

async function entrar(usuario, senha, lembrar) {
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
  sessao = { access: d.access_token, refresh: d.refresh_token, expira: Date.now() + d.expires_in * 1000, usuario: p.usuario, papel: p.papel, areas: p.areas, lembrar: !!lembrar };
  guardar();
  if (lembrar) localStorage.setItem(CHAVE_USUARIO, p.usuario); else localStorage.removeItem(CHAVE_USUARIO);
}

async function sair() {
  const s = sessao;
  sessao = null; base = null; pub = null;
  esquecerSessao();
  if (s) { try { await http("POST", "/auth/v1/logout", { corpo: {}, token: s.access }); } catch { /* sem efeito */ } }
  mostrarLogin();
}

function sairComMotivo(msg) {
  sessao = null; base = null;
  esquecerSessao();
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
  atualPorBase = null;
  execucoes = Array.isArray(tupla[1]) ? tupla[1] : [];
  extras = { erroEmissoes: tupla[5] || "", erroAuditoria: tupla[7] || "", indicadores: tupla[10] || null, erroIndicadores: tupla[11] || "" };
  secoes = {};
}

// Seções restritas (emissões, auditoria): baixadas só quando a área abre; a nuvem só
// entrega a quem tem a área no perfil (regras do bucket).
let extras = {}, secoes = {};
async function baixarSecao(nome) {
  if (nome in secoes) return secoes[nome];
  const token = await tokenValido();
  try {
    const r = await http("GET", `/storage/v1/object/authenticated/publicacoes/${pub.pasta}/${nome}.json.gz`, { token, bruto: true });
    const texto = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).text();
    secoes[nome] = decodificar(JSON.parse(texto));
  } catch (e) {
    if (![400, 403, 404].includes(e.status)) throw e;
    secoes[nome] = null;
  }
  return secoes[nome];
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
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/><circle cx="12" cy="17.3" r=".6"/>',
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
// Áreas com dados na publicação. Consolidação, Planejamento, Automações, Assistente,
// Backups e Configurações dependem do servidor e continuam só no app instalado.
const NA_WEB = new Set(["Visão geral", "Central de consulta", "Pendências", "Envio SIGEM", "Emissões", "Rastreabilidade",
  "Histórico", "Exportações", "Indicadores", "Auditoria"]);
// Mesmas regras do app (acesso.py) e da nuvem (pode_area): áreas marcadas no usuário valem
// sobre as do perfil; Configurações e Backups só para o Administrador.
const COMUM = ["Visão geral", "Central de consulta", "Rastreabilidade", "Pendências", "Envio SIGEM", "Indicadores", "Histórico", "Planejamento"];
const POR_PAPEL = {
  Visualizador: COMUM,
  Operador: [...COMUM, "Emissões", "Exportações", "Assistente Inteligente"],
  Supervisor: [...COMUM, "Emissões", "Exportações", "Assistente Inteligente", "Consolidação", "Auditoria", "Automações"],
};
const SO_ADMIN = new Set(["Configurações", "Backups"]);
function permitido(n) {
  if (!sessao) return false;
  if (sessao.papel === "Administrador") return true;
  if (n === "Início") return true;
  if (SO_ADMIN.has(n)) return false;
  if (Array.isArray(sessao.areas)) return sessao.areas.includes(n);
  return (POR_PAPEL[sessao.papel] || []).includes(n);
}
const disponivel = (n) => NA_WEB.has(n) && permitido(n);
const motivo = (n) => (!permitido(n) ? `${n} — sem permissão para o seu perfil` : `${n} — disponível apenas no app instalado`);

function montarNav() {
  $("nav").innerHTML = `<button class="nav-item${atual === "Início" ? " ativo" : ""}" data-area="Início">${ico("dashboard")}<span class="rot">Início</span></button>` +
    SECOES.map(([s, nomes]) => `<div class="nav-secao">${s}</div>` + nomes.map((n) => {
      const ok = disponivel(n);
      return `<button class="nav-item${ok ? "" : " off"}${atual === n ? " ativo" : ""}" data-area="${n}" title="${ok ? n : motivo(n)}">${ico(AREAS[n])}<span class="rot">${n}</span></button>`;
    }).join("")).join("");
  $("nav").querySelectorAll(".nav-item").forEach((b) => (b.onclick = () => irPara(b.dataset.area)));
}

function irPara(area, opcoes = {}) {
  if (area !== "Início" && !disponivel(area)) { aviso(motivo(area) + "."); return; }
  atual = area;
  $("trilha").textContent = "CENTRO DE CONTROLE  /  " + area.toUpperCase();
  montarNav();
  const c = $("conteudo");
  c.scrollTop = 0;
  if (area === "Início") desenharInicio();
  else if (area === "Visão geral") desenharVisao();
  else if (area === "Central de consulta") desenharConsulta(opcoes);
  else if (area === "Pendências") desenharPendencias(opcoes);
  else if (area === "Envio SIGEM") desenharSigem(opcoes);
  else if (area === "Rastreabilidade") desenharRastreabilidade(opcoes);
  else if (area === "Histórico") desenharHistorico();
  else if (area === "Emissões") desenharEmissoes();
  else if (area === "Auditoria") desenharAuditoria(opcoes);
  else if (area === "Indicadores") desenharIndicadores();
  else if (area === "Exportações") desenharExportacoes();
}

// ---------------- Telas ----------------
function mostrarLogin(msg = "") {
  $("tela-app").hidden = true;
  $("tela-login").hidden = false;
  alertaLogin(msg);
  $("senha").value = "";
  contarSenha();
  const lembrado = localStorage.getItem(CHAVE_USUARIO);
  if (lembrado) { if (!$("usuario").value) $("usuario").value = lembrado; $("lembrar").checked = true; }
  document.title = "GRD | Acesso ao sistema";
  abrirBoasVindas();
  ($("usuario").value ? $("senha") : $("usuario")).focus();
}

function alertaLogin(msg) {
  const a = $("erro-login");
  a.textContent = msg || "";
  a.hidden = !msg;
  a.classList.toggle("bloqueio", /tentativas|aguarde/i.test(msg || ""));
}

// Abertura animada, igual à do app: 3 s de entrada letra a letra, 3 s parada, 2 s saindo.
const LINHAS_BV = [[["BEM VINDO AO", "greeting"]], [["CENTRO DE CONTROLE", "title"]], [["DE", "connector"], ["GRD", "hero"]], [["CONSAG-UDA", "signature"]]];
let bvIniciada = false;
function abrirBoasVindas() {
  if (bvIniciada) return;
  bvIniciada = true;
  const zona = $("login-zona"), bv = $("boas-vindas");
  const total = LINHAS_BV.flat().reduce((s, [t]) => s + t.length + 1, 0) - 1;
  let seq = 0;
  bv.innerHTML = LINHAS_BV.map((linha) => `<div class="bv-linha">${linha.map(([texto, tipo]) => {
    const html = `<span class="bv-${tipo}">${[...texto].map((ch) => {
      const atraso = (2250 * seq++ / total) | 0;
      return ch === " " ? " " : `<span class="bv-letra" style="animation-delay:${atraso}ms">${ch}</span>`;
    }).join("")}</span>`;
    seq++;
    return html;
  }).join("")}</div>`).join("");
  const ajustar = () => bv.style.setProperty("--b", Math.max(28, Math.min(zona.clientWidth * 0.86 / 3.1, zona.clientHeight * 0.36, 188)) + "px");
  ajustar();
  addEventListener("resize", ajustar);
  setTimeout(() => bv.classList.add("sai"), 6000);
  setTimeout(() => { bv.hidden = true; $("login-estatico").classList.add("on"); }, 8000);
  document.querySelectorAll(".check-l").forEach((l, i) => setTimeout(() => l.classList.add("on"), 400 + 500 * i));
}

const OLHO = (cortado) => `<svg viewBox="0 0 36 36"><path d="M4 18Q18 3 32 18Q18 33 4 18Z"/><circle cx="18" cy="18" r="5"/>${cortado ? '<path d="M7 29L29 7"/>' : ""}</svg>`;
function contarSenha() {
  const n = $("senha").value.length, c = $("contador");
  c.textContent = n ? (n >= 8 ? `${n} / 8 ✓` : `${n} / 8`) : "";
  c.classList.toggle("ok", n >= 8);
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
  $("btn-tutorial").innerHTML = ico("help") + '<span class="rot-tut">Tutorial</span>';
  desenharCircuito();
  irPara(atual);
  setTimeout(() => iniciarTutorial(irPara, { automatico: true }), 400);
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

function rosca(linhas, modo, campoFiltro = "") {
  const total = linhas.reduce((s, [, v]) => s + v, 0);
  const r = 80, cx = 95, cy = 95, circ = 2 * Math.PI * r;
  let ini = 0;
  const filt = (n, valor) => (campoFiltro ? ` data-filtro="${campoFiltro}|${esc(valor || n)}" style="cursor:pointer"` : "");
  const sel = (n, valor) => campoFiltro && filtro[campoFiltro] === (valor || n);
  const arcos = total ? linhas.map(([n, v, c, valor]) => {
    const tam = circ * v / total;
    const a = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c}" stroke-width="${sel(n, valor) ? 22 : 18}" stroke-dasharray="${tam} ${circ - tam}" stroke-dashoffset="${-ini}" transform="rotate(-90 ${cx} ${cy})"${filt(n, valor)}><title>${esc(n)}: ${fmt(v)} (${pct(v, total)})${campoFiltro ? " — clique para filtrar" : ""}</title></circle>`;
    ini += tam; return a;
  }).join("") : "";
  const centro = modo === "approved" ? pct(linhas[0][1], total) : fmt(total);
  const rot = modo === "approved" ? "APROVAÇÃO" : modo === "delivery" ? "APROVADOS" : "OCORRÊNCIAS";
  return `<div class="rosca"><svg viewBox="0 0 190 190"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#2A2F37" stroke-width="18"/>${arcos}
    <text x="${cx}" y="${cy + 2}" text-anchor="middle" fill="#ECEFF3" font-size="26" font-weight="700">${centro}</text>
    <text x="${cx}" y="${cy + 24}" text-anchor="middle" fill="#A3ABB6" font-size="10">${rot}</text></svg>
    <div class="leg">${linhas.map(([n, v, c, valor]) => `<div class="it${sel(n, valor) ? " sel" : ""}"${filt(n, valor)}${campoFiltro ? ' title="Clique para filtrar"' : ""}><span class="q" style="background:${c}"></span><b>${esc(n)}</b><span class="mudo">${fmt(v)}  |  ${pct(v, total)}</span></div>`).join("")}</div></div>`;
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
    return `<button class="tile${ok ? "" : " off"}" data-area="${n}" title="${ok ? n : motivo(n)}">${ico(AREAS[n])}<span>${n}</span></button>`;
  }).join("")}</div>`).join("");
  $("conteudo").innerHTML = `<div class="pagina">
    <div class="superficie inicio-topo">
      <div style="flex:1;min-width:240px"><h2 class="titulo">Início • Central de acesso</h2>
        <div class="mudo">Controle da qualidade  •  Elétrica, Instrumentação e Telecom</div>
        <div class="mudo" style="margin-top:6px">Sessão: ${esc(sessao.usuario)} • ${esc(sessao.papel)} • acesso pela nuvem (web)</div></div>
      <div class="estado" data-tour="inicio-estado">●  BASE PUBLICADA<br><span class="mudo" style="font-weight:400">Consolidada em ${quando(base.last_run)}<br>Publicada em ${quandoLocal(pub.criada_em)}</span></div>
    </div>
    <div class="grade-cartoes" data-tour="inicio-cartoes">
      ${cartao("Registros consolidados", "database", COR.amber, fmt(t.consolidated), "", "Central de consulta")}
      ${cartao("Reprovadas na última GRD", "cross", COR.red, fmt(st["REPROVADO"]), "", "Pendências|Reprovação atual")}
      ${cartao("Em análise na última GRD", "history", COR.gold, fmt(st["EM ANÁLISE"]), "", "Pendências|Em análise atual")}
      ${cartao("Alertas", "alert", COR.gold, fmt(t.pending), "", "Pendências|Todas")}
    </div>
    <div class="superficie" data-tour="inicio-modulos"><div class="linha"><h3 class="sec">Módulos do sistema</h3><span class="esp"></span><span class="mudo">${Object.keys(AREAS).filter(permitido).length} de ${Object.keys(AREAS).length} áreas no seu perfil • ${Object.keys(AREAS).filter(disponivel).length} na versão web</span></div>${tiles}</div>
  </div>`;
  ligarConteudo();
}

// ---------- Filtro da Visão geral: os gráficos recalculam sobre os registros filtrados ----------
const FILTRO_VAZIO = { pasta: "Todas", taxDisc: "Todas", situacao: "Todas", grd: "", termo: "" };
let filtro = { ...FILTRO_VAZIO };
const SITUACOES = { "Aprovadas": "APROVADO", "Reprovadas": "REPROVADO", "Em análise": "EM ANÁLISE", "Revisar": "REVISAR" };
const filtroAtivo = () => Object.keys(FILTRO_VAZIO).some((k) => String(filtro[k]).trim() !== String(FILTRO_VAZIO[k]));
const chaveGrd = (v) => { const s = String(v ?? "").trim(); return /^\d+$/.test(s) ? String(Number(s)) : s.toUpperCase(); };
const baseDe = (r) => String(r.raw[6] || r.raw[0] || "").toUpperCase();
const estadoFonte = (r) => r.raw[r.raw.length - 1];
const rotuloDisc = (lista) => { const d = [...new Set(lista.filter(Boolean))]; return d.length === 1 ? d[0] : d.length ? "Múltiplas" : "Não identificada"; };

// Situação atual por taxonomia (operacional.current_documents): maior GRD numérica de cada taxonomia.
let atualPorBase = null;
function situacaoAtual() {
  if (atualPorBase) return atualPorBase;
  const grupos = new Map();
  for (const r of base.consulta.records) { const k = baseDe(r); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); }
  atualPorBase = new Map();
  for (const [k, rs] of grupos) {
    const grds = [...new Set(rs.map((r) => chaveGrd(r.raw[2])))];
    let estado, sel = rs;
    if (!grds.every((g) => /^\d+$/.test(g))) estado = "REVISAR ORDEM GRD";
    else {
      const ult = String(Math.max(...grds.map(Number)));
      sel = rs.filter((r) => chaveGrd(r.raw[2]) === ult);
      if (sel.some((r) => r.conflict)) estado = "REVISAR CONFLITO";
      else if (sel.some((r) => estadoFonte(r) !== "OK")) estado = "REVISAR FONTE PENDENTE";
      else if (new Set(sel.map((r) => String(r.raw[1]))).size !== 1) estado = "REVISAR REV NA MESMA GRD";
      else if (new Set(sel.map((r) => r.per_grd)).size !== 1) estado = "REVISAR AP/RP";
      else estado = sel[0].per_grd;
    }
    const balde = ["APROVADO", "REPROVADO", "EM ANÁLISE"].includes(estado) ? estado : "REVISAR";
    const disc = rotuloDisc(sel.map((r) => r.raw[7]));
    atualPorBase.set(k, { balde, pasta: disc === "ELÉTRICA" || disc === "INSTRUMENTAÇÃO" ? disc : "Outras / múltiplas" });
  }
  return atualPorBase;
}

function registroPassa(r) {
  const f = filtro;
  if (f.pasta !== "Todas" && r.raw[7] !== f.pasta) return false;
  if (f.taxDisc !== "Todas" && r.raw[10] !== f.taxDisc) return false;
  if (f.situacao !== "Todas" && situacaoAtual().get(baseDe(r))?.balde !== SITUACOES[f.situacao]) return false;
  if (f.grd.trim() && !String(r.raw[2]).split(",").some((g) => chaveGrd(g) === chaveGrd(f.grd))) return false;
  const tm = dobrar(f.termo.trim());
  return !tm || dobrar(r.raw[0]).includes(tm) || dobrar(r.tag).includes(tm) || dobrar(r.raw[5]).includes(tm);
}
// Alertas: pasta e GRD filtram direto; situação e disciplina da taxonomia valem pela taxonomia do alerta
// (alertas técnicos sem taxonomia saem quando esses filtros estão ativos).
function pendenciaPassa(p, bases) {
  const f = filtro;
  if (f.pasta !== "Todas" && p.discipline !== f.pasta) return false;
  if (f.grd.trim() && !String(p.grd).split(",").some((g) => chaveGrd(g) === chaveGrd(f.grd))) return false;
  if (f.situacao !== "Todas" || f.taxDisc !== "Todas") {
    const chave = Array.isArray(p.identity) && p.identity[0] ? String(p.identity[0]).toUpperCase() : "";
    if (!chave || !bases.has(chave)) return false;
  }
  const tm = dobrar(f.termo.trim());
  return !tm || [p.tax, p.tag, p.comment, p.detail].some((v) => dobrar(v).includes(tm));
}

// Mesmos números do app quando não há filtro; recalculados sobre o filtro quando há.
function indicadores() {
  const m = base;
  if (!filtroAtivo()) {
    const ent = {}; (m.deliveries || []).forEach((d) => (ent[d.state] = (ent[d.state] || 0) + 1));
    return { t: m.totals || {}, st: m.status_counts || {}, fc: m.folder_counts || {}, sbf: m.status_by_folder || {}, ent, recs: m.consulta.records.length };
  }
  const atual = situacaoAtual();
  const recs = m.consulta.records.filter(registroPassa), oficiais = recs.filter((r) => !r.conflict);
  const bases = new Set(recs.map(baseDe));
  const st = {}, sbf = {}, fc = {};
  for (const k of bases) { const a = atual.get(k); if (!a) continue; st[a.balde] = (st[a.balde] || 0) + 1; (sbf[a.pasta] ||= {})[a.balde] = (sbf[a.pasta][a.balde] || 0) + 1; }
  oficiais.forEach((r) => (fc[r.raw[7]] = (fc[r.raw[7]] || 0) + 1));
  const pend = m.pending.filter((p) => pendenciaPassa(p, bases)), cat = {};
  pend.forEach((p) => (cat[p.category] = (cat[p.category] || 0) + 1));
  const tele = oficiais.filter((r) => r.raw[10] === "TELECOM");
  const ent = {}; (m.deliveries || []).filter((d) => d.record && registroPassa(d.record)).forEach((d) => (ent[d.state] = (ent[d.state] || 0) + 1));
  return {
    t: {
      consolidated: oficiais.length, documents: bases.size, grds: new Set(oficiais.map((r) => chaveGrd(r.raw[2]))).size,
      sources: new Set(recs.map((r) => r.raw[8])).size, pending: pend.length, conflicts: cat["Chave conflitante"] || 0,
      errors: cat["Erro de leitura"] || 0, missing: cat["Ausente pendente"] || 0,
      telecom: tele.length, telecom_ele: tele.filter((r) => r.raw[7] === "ELÉTRICA").length, telecom_ins: tele.filter((r) => r.raw[7] === "INSTRUMENTAÇÃO").length,
    }, st, fc, sbf, ent, recs: recs.length,
  };
}

function barraFiltro() {
  const recs = base.consulta.records;
  const taxDiscs = ["Todas", ...[...new Set(recs.map((r) => r.raw[10]).filter(Boolean))].sort()];
  const ativos = Object.keys(FILTRO_VAZIO).filter((k) => String(filtro[k]).trim() !== String(FILTRO_VAZIO[k]));
  const nomes = { pasta: "Pasta", taxDisc: "Disc. taxonomia", situacao: "Situação", grd: "GRD", termo: "Pesquisa" };
  return `<div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label>Disciplina da pasta<select id="f-pasta">${opcoes(["Todas", "ELÉTRICA", "INSTRUMENTAÇÃO"], filtro.pasta)}</select></label>
      <label>Disciplina da taxonomia<select id="f-tax">${opcoes(taxDiscs, filtro.taxDisc)}</select></label>
      <label>Situação atual<select id="f-sit">${opcoes(["Todas", ...Object.keys(SITUACOES)], filtro.situacao)}</select></label>
      <label>GRD<input id="f-grd" type="text" placeholder="ex.: 00405" value="${esc(filtro.grd)}" style="min-width:100px;width:110px"></label>
      <label style="flex:1">Pesquisar<input id="f-termo" type="search" placeholder="Taxonomia, TAG ou comentário" value="${esc(filtro.termo)}"></label>
      <button class="btn" id="f-limpar" ${ativos.length ? "" : "disabled"}>Limpar filtros</button>
    </div>
    ${ativos.length ? `<div class="filtro-ativo">${ico("search")}<span>Filtro ativo — gráficos e cartões recalculados: ${ativos.map((k) => `<b>${nomes[k]}: ${esc(filtro[k])}</b>`).join(" • ")}</span></div>` : ""}`;
}

function ligarFiltro() {
  const aplicar = () => {
    filtro = { pasta: $("f-pasta").value, taxDisc: $("f-tax").value, situacao: $("f-sit").value, grd: $("f-grd").value, termo: $("f-termo").value };
    const foco = document.activeElement?.id, pos = document.activeElement?.selectionStart;
    const rolagem = $("conteudo").scrollTop;
    desenharVisao();
    $("conteudo").scrollTop = rolagem;
    if (foco && $(foco)) { $(foco).focus(); if (pos != null && $(foco).setSelectionRange) try { $(foco).setSelectionRange(pos, pos); } catch { /* select */ } }
  };
  let atraso;
  ["f-pasta", "f-tax", "f-sit"].forEach((id) => $(id).addEventListener("change", aplicar));
  ["f-grd", "f-termo"].forEach((id) => $(id).addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(aplicar, 350); }));
  $("f-limpar").onclick = () => { filtro = { ...FILTRO_VAZIO }; desenharVisao(); };
  // Clique numa fatia/legenda aplica o filtro correspondente.
  $("conteudo").querySelectorAll("[data-filtro]").forEach((el) => (el.onclick = () => {
    const [campo, valor] = el.dataset.filtro.split("|");
    filtro[campo] = filtro[campo] === valor ? FILTRO_VAZIO[campo] : valor;
    const rolagem = $("conteudo").scrollTop; desenharVisao(); $("conteudo").scrollTop = rolagem;
  }));
}

function desenharVisao() {
  const m = base, { t, st, fc, sbf, ent } = indicadores(), ativo = filtroAtivo();
  const total = ["APROVADO", "REPROVADO", "EM ANÁLISE", "REVISAR"].reduce((s, k) => s + (st[k] || 0), 0);
  const saude = [["pending", "Alertas", "Todas"], ["conflicts", "Conflitos", "Chave conflitante"], ["errors", "Erros de leitura", "Erro de leitura"], ["missing", "Arquivos ausentes", "Ausente pendente"]];
  const tecnico = ["errors", "conflicts", "missing"].some((k) => t[k]);
  $("conteudo").innerHTML = `<div class="pagina">
    ${secao("Visão geral", "Indicadores do último estado confirmado no SQLite", recarregarBtn)}
    <div class="mudo" style="margin-top:-7px">Banco confirmado: ${quando(m.last_run)}  |  publicado na nuvem em ${quandoLocal(pub.criada_em)}</div>
    ${barraFiltro()}
    <div class="superficie linha" style="padding:8px;align-self:flex-start"><h3 class="sec" style="margin-right:12px">Acesso rápido</h3>
      <button class="btn primario" data-ir="Central de consulta">${ico("search")}Central de consulta</button>
      <button class="btn" data-ir="Pendências|Todas">${ico("alert")}Pendências</button></div>
    <div class="grade-cartoes" data-tour="visao-cartoes">
      ${cartao("Registros consolidados", "database", COR.amber, fmt(t.consolidated), "", "Central de consulta")}
      ${cartao("Taxonomias distintas", "layers", COR.amber, fmt(t.documents), "", "Central de consulta")}
      ${cartao("GRDs distintas no consolidado", "files", COR.amber, fmt(t.grds), fmt(t.sources) + " fontes", "Central de consulta")}
      ${cartao("Aprovadas na última GRD", "check", COR.green, fmt(st["APROVADO"]), pct(st["APROVADO"] || 0, total), "Central de consulta|APROVADO")}
      ${cartao("Reprovadas na última GRD", "cross", COR.red, fmt(st["REPROVADO"]), pct(st["REPROVADO"] || 0, total), "Pendências|Reprovação atual")}
      ${cartao("Em análise na última GRD", "history", COR.gold, fmt(st["EM ANÁLISE"]), pct(st["EM ANÁLISE"] || 0, total), "Pendências|Em análise atual")}
    </div>
    <div class="grade-3">
      <div class="superficie bloco"><h3 class="sec">Situação atual das taxonomias</h3>
        ${rosca([["Aprovadas", st["APROVADO"] || 0, COR.green], ["Reprovadas", st["REPROVADO"] || 0, COR.red], ["Em análise", st["EM ANÁLISE"] || 0, COR.gold], ["Revisar", st["REVISAR"] || 0, COR.muted]], "approved", "situacao")}
        <div class="mudo">Revisar: ${fmt(st["REVISAR"])} | última GRD entre revisões</div></div>
      <div class="superficie bloco"><h3 class="sec">Distribuição por pasta de origem</h3>
        ${rosca([["Elétrica", fc["ELÉTRICA"] || 0, COR.amber, "ELÉTRICA"], ["Instrumentação", fc["INSTRUMENTAÇÃO"] || 0, COR.blue, "INSTRUMENTAÇÃO"]], "total", "pasta")}
        <div class="mudo">Telecom: ${fmt(t.telecom)}  •  ${fmt(t.telecom_ele)} em Elétrica / ${fmt(t.telecom_ins)} em Instrumentação</div></div>
      <div class="superficie bloco"><h3 class="sec">Aprovados no OneDrive • SIGEM</h3>
        ${rosca([["Postados", ent["POSTADO"] || 0, COR.green], ["Aguardando envio", ent["AGUARDANDO ENVIO"] || 0, COR.gold], ["Recusados", ent["RECUSADO SIGEM"] || 0, COR.red], ["Verificar", ent["VERIFICAR SIGEM"] || 0, COR.muted]], "delivery")}</div>
    </div>
    <div class="mudo">Comparação da mesma revisão • ${esc(m.delivery_note || "Consulta SIGEM ainda não carregada.")}</div>
    <div class="grade-3">
      <div class="superficie bloco" data-tour="saude" style="gap:7px"><div class="linha"><h3 class="sec">Saúde do sistema</h3><span class="esp"></span><button class="btn" data-ir="Pendências|Todas">${ico("alert")}Pendências</button></div>
        <div class="mudo">${tecnico ? "Há ocorrências técnicas a revisar" : "Sem erros de leitura, conflitos ou ausências"}</div>
        <div class="grade-2">${saude.map(([k, n, cat]) => { const v = t[k] || 0, c = k === "pending" ? COR.gold : v ? COR.red : COR.green; return cartao(n, k === "pending" ? "alert" : "check", c, fmt(v), "", "Pendências|" + cat, true); }).join("")}</div>
        <div class="mudo">Alertas podem se sobrepor; não são necessariamente itens distintos.</div></div>
      <div class="superficie bloco" style="gap:7px"><h3 class="sec">Aprovação por disciplina de origem</h3>
        <div class="mudo">Última GRD de cada taxonomia • entre revisões</div>${barras100(sbf)}</div>
      <div class="superficie bloco" style="gap:5px"><h3 class="sec">Atividade recente</h3>
        <div class="mudo">Registros consolidados por execução • últimas 12${ativo ? " • histórico geral, não muda com o filtro" : ""}</div>${tendencia()}
        <div class="mudo">${execucoes.length ? "Última execução: " + quando(execucoes[0][1]) + ` | ${fmt(execucoes[0][3]?.["Arquivos lidos"])} lidos / ${fmt(execucoes[0][3]?.["Arquivos sem alteração"])} sem alteração` : "Ainda sem execução confirmada"}</div></div>
    </div>
    <div class="nota">${[base.consulta.sigem_note, ...(base.consulta.extra_notes || [])].filter(Boolean).map(esc).join("<br>")}</div>
  </div>`;
  ligarConteudo();
  ligarFiltro();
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
  const exp = $("exportar");
  if (exp) {
    exp.hidden = !podeExportar();
    exp.disabled = !linhas.length;
    exp.onclick = () => exportarCSV(exp.dataset.nome || "GRD", cab, linhas, (x) => celulas(x).map((c) => c[0]));
  }
  aoSelecionar(null);
}

// Exportação: arquivo CSV que o Excel abre direto (UTF-8 com BOM, separador ";").
// Como no app, o perfil Visualizador não exporta.
const podeExportar = () => !!sessao && sessao.papel !== "Visualizador";
function exportarCSV(nome, cab, linhas, valores) {
  const cel = (v) => { const s = String(v ?? ""); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const texto = "﻿" + [cab, ...linhas.map(valores)].map((l) => l.map(cel).join(";")).join("\r\n");
  const agora = new Date(), d = (n) => String(n).padStart(2, "0");
  const arquivo = `${nome}_${agora.getFullYear()}${d(agora.getMonth() + 1)}${d(agora.getDate())}_${d(agora.getHours())}${d(agora.getMinutes())}.csv`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([texto], { type: "text/csv;charset=utf-8" }));
  a.download = arquivo;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  aviso(`Exportado: ${arquivo} • ${fmt(linhas.length)} linha(s)`);
}
const botaoExportar = (nome) => `<button class="btn primario" id="exportar" data-nome="${nome}" hidden>${ico("export")}Exportar filtro</button>`;

const opcoes = (lista, sel) => lista.map((v) => `<option${v === sel ? " selected" : ""}>${esc(v)}</option>`).join("");

function desenharConsulta({ termo = "", status = "" } = {}) {
  const recs = base.consulta.records;
  const discs = ["Todas", ...new Set(recs.map((r) => r.raw[7]).filter(Boolean))];
  const sts = ["Todos", ...new Set(recs.map((r) => r.per_grd).filter(Boolean))];
  const atuais = ["Todos", ...new Set(recs.map((r) => r.latest).filter(Boolean))];
  $("conteudo").innerHTML = `<div class="pagina" style="gap:7px">
    ${secao("Central de consulta", "Pesquisa somente leitura • base publicada")}
    <div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label style="flex:4">Pesquisar<input id="c-termo" type="search" placeholder="Taxonomia, TAG ou comentário" value="${esc(termo)}"></label>
      <label style="flex:1">GRD exata<input id="c-grd" type="text" placeholder="ex.: 00405" style="min-width:110px"></label>
      <label>Disciplina da pasta<select id="c-disc">${opcoes(discs)}</select></label>
      <label>Status desta GRD<select id="c-status">${opcoes(sts, status || "Todos")}</select></label>
      <label>Status atual<select id="c-atual">${opcoes(atuais)}</select></label>
      <label class="chk"><input id="c-conf" type="checkbox">Incluir conflitantes</label>
      <button class="btn" id="c-limpar">Limpar filtros</button>
      <button class="btn primario" id="c-ir">${ico("search")}Pesquisar</button>
    </div>
    <div class="linha" data-tour="contagem"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div>${botaoExportar("Consulta")}</div>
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
    <div class="superficie filtros" data-tour="filtros" style="padding:10px;max-width:1080px">
      <label>Categoria<select id="p-cat" style="min-width:234px">${opcoes(["Operacionais", "Todas", ...CATEGORIAS], categoria)}</select></label>
      <label>Disciplina<select id="p-disc" style="min-width:170px">${opcoes(["Todas", "ELÉTRICA", "INSTRUMENTAÇÃO", "Múltiplas", "Não identificada"])}</select></label>
      <label style="flex:1">Pesquisar<input id="p-termo" type="search" placeholder="Taxonomia, TAG, GRD ou texto"></label>
      <button class="btn primario" id="p-ir">${ico("search")}Filtrar</button>
      <button class="btn" id="p-limpar">Limpar filtros</button>
    </div>
    <div class="linha" data-tour="contagem"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div>${botaoExportar("Pendencias")}</div>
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

// ---------------- Demais áreas (somente leitura, com os dados publicados) ----------------
const discOpcoes = ["Todas", "ELÉTRICA", "INSTRUMENTAÇÃO"];
const contagemLinha = (nomeExp) => `<div class="linha" data-tour="contagem"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div>${nomeExp ? botaoExportar(nomeExp) : ""}</div>`;
const corpoTabela = `<div class="tabela-caixa" id="caixa"></div><pre class="detalhe" id="detalhe"></pre>`;
const abas = (lista, atualAba) => `<div class="abas">${lista.map((a) => `<button class="aba-btn${a === atualAba ? " on" : ""}" data-aba="${esc(a)}">${esc(a)}</button>`).join("")}</div>`;
function comAtraso(el, fn) { let t; el.addEventListener("input", () => { clearTimeout(t); t = setTimeout(fn, 250); }); }
const padGrd = (n) => (n === null || n === undefined || n === "" ? "" : /^\d+$/.test(String(n)) ? String(n).padStart(5, "0") : String(n));

// Envio SIGEM (qt_operacional.DeliveryPage)
const ESTADOS_SIGEM = [["Postados", "POSTADO", COR.green], ["Aguardando envio", "AGUARDANDO ENVIO", COR.gold], ["Recusados", "RECUSADO SIGEM", COR.red], ["Verificar", "VERIFICAR SIGEM", COR.muted]];
const liberacao = (d) => (d.send_allowed ? "CANDIDATO • CONFERIR" : ["AGUARDANDO ENVIO", "VERIFICAR SIGEM"].includes(d.state) ? "BLOQUEADO" : "NÃO APLICÁVEL");
function desenharSigem({ estado = "Todos" } = {}) {
  const ds = base.deliveries || [], cont = {};
  ds.forEach((d) => (cont[d.state] = (cont[d.state] || 0) + 1));
  const candidatos = ds.filter((d) => d.send_allowed).length;
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Controle de envio ao SIGEM", "Somente aprovados no último envio de GRD • comparação por documento + REV", recarregarBtn)}
    <div class="mudo">${esc(base.delivery_note || "")}</div>
    <div class="grade-3">
      <div class="superficie">${rosca(ESTADOS_SIGEM.map(([n, k, c]) => [n, cont[k] || 0, c, k]), "delivery", "sigem")}</div>
      <div class="superficie filtros" data-tour="filtros" style="align-content:flex-start">
        <label>Classificação<select id="s-estado" style="min-width:200px">${opcoes(["Todos", ...ESTADOS_SIGEM.map((e) => e[1])], estado)}</select></label>
        <label>Disciplina<select id="s-disc">${opcoes(discOpcoes)}</select></label>
        <label style="flex:1;min-width:220px">Pesquisa<input id="s-termo" type="search" placeholder="Pesquisar taxonomia, TAG ou GRD"></label>
        <button class="btn" id="s-limpar">Limpar filtros</button>
      </div>
    </div>
    <div class="linha" style="color:${candidatos ? COR.green : COR.gold};font-weight:600">● ${candidatos ? `FILA DE CANDIDATOS — ${fmt(candidatos)} item(ns) para conferir na Consulta Geral e no SIGEM antes de enviar.` : "FILA BLOQUEADA — os estados do SIGEM são consultivos."}</div>
    ${contagemLinha("Envio_SIGEM")}${corpoTabela}</div>`;
  const aplicar = (pag = 0) => {
    const e = $("s-estado").value, d = $("s-disc").value, tm = dobrar($("s-termo").value.trim());
    const lista = ds.filter((x) => (e === "Todos" || x.state === e) && (d === "Todas" || x.record.raw[7] === d)
      && (!tm || [x.record.raw[0], x.record.tag, x.record.raw[2], x.sigem_status, x.reason].some((v) => dobrar(v).includes(tm))));
    $("contagem").textContent = `${fmt(lista.length)} item(ns) no filtro • ${fmt(ds.length)} aprovados no último envio`;
    tabela(["Taxonomia", "REV", "GRD", "TAG", "Disciplina", "Classificação SIGEM", "Status SIGEM desta REV", "Critério", "Controle de envio", "Linha SIGEM", "Status SGP"], lista,
      (x) => [[x.record.raw[0]], [x.record.raw[1]], [padGrd(x.record.raw[2])], [x.record.tag], [x.record.raw[7]], [x.state, 1], [x.sigem_status], [x.reason], [liberacao(x)], [x.evidence_line ?? ""], [x.record.extra?.sgp?.text ?? ""]],
      pag, aplicar,
      (x) => ($("detalhe").textContent = x ? `${liberacao(x)} | ${x.reason || "—"}\n${x.record.raw[0]} | REV ${x.record.raw[1]} | GRD ${padGrd(x.record.raw[2])}\nSIGEM: ${x.sigem_status || "—"}  •  Linha: ${x.evidence_line ?? "—"}` : "Selecione um item. A situação reflete a Consulta Geral importada, não acesso ao SIGEM ao vivo."));
  };
  ["s-estado", "s-disc"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  comAtraso($("s-termo"), () => aplicar(0));
  $("s-limpar").onclick = () => desenharSigem();
  $("conteudo").querySelectorAll("[data-filtro]").forEach((el) => (el.onclick = () => {
    const v = el.dataset.filtro.split("|")[1];
    $("s-estado").value = $("s-estado").value === v ? "Todos" : v; aplicar(0);
  }));
  aplicar(0);
}

// Rastreabilidade: tudo o que a base conhece de uma TAG, em ordem de GRD.
function desenharRastreabilidade({ termo = "" } = {}) {
  const porTag = new Map();
  for (const r of base.consulta.records) {
    const k = String(r.tag || "").trim().toUpperCase();
    if (!k) continue;
    if (!porTag.has(k)) porTag.set(k, []);
    porTag.get(k).push(r);
  }
  let escolhida = null;
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Rastreabilidade", "Linha do tempo por TAG / documento • todas as GRDs da base publicada")}
    <div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label style="flex:1">TAG / documento<input id="r-termo" type="search" placeholder="Digite a TAG (ex.: MCE-19-0002)" value="${esc(termo)}"></label>
      <label>Disciplina<select id="r-disc">${opcoes(discOpcoes)}</select></label>
      <button class="btn" id="r-voltar" hidden>${ico("back")}Voltar à lista</button>
    </div>
    <div class="mudo" id="r-titulo"></div>
    ${contagemLinha("Rastreabilidade")}${corpoTabela}</div>`;
  const lista = (pag = 0) => {
    escolhida = null; $("r-voltar").hidden = true; $("r-titulo").textContent = "Clique numa TAG para ver a linha do tempo completa.";
    const tm = dobrar($("r-termo").value.trim()), d = $("r-disc").value;
    const tags = [...porTag.entries()].filter(([k, rs]) => (!tm || dobrar(k).includes(tm)) && (d === "Todas" || rs.some((r) => r.raw[7] === d)));
    $("contagem").textContent = `${fmt(tags.length)} TAG(s) no filtro • ${fmt(porTag.size)} na base`;
    tabela(["TAG / documento", "Disciplina", "Taxonomias", "GRDs", "Ocorrências", "Maior GRD conhecida", "Situação atual"], tags,
      ([k, rs]) => {
        const grds = [...new Set(rs.map((r) => chaveGrd(r.raw[2])))].filter((g) => /^\d+$/.test(g)).map(Number);
        const sit = situacaoAtual().get(baseDe(rs[0]))?.balde || "";
        return [[k], [rotuloDisc(rs.map((r) => r.raw[7]))], [new Set(rs.map(baseDe)).size], [new Set(rs.map((r) => chaveGrd(r.raw[2]))).size], [rs.length], [grds.length ? padGrd(Math.max(...grds)) : "—"], [sit, 1]];
      }, pag, lista, (x) => { if (x) linhaTempo(x[0]); });
  };
  const linhaTempo = (k, pag = 0) => {
    escolhida = k; $("r-voltar").hidden = false;
    const rs = [...porTag.get(k)].sort((a, b) => (Number(chaveGrd(a.raw[2])) || 0) - (Number(chaveGrd(b.raw[2])) || 0));
    $("r-titulo").innerHTML = `<b style="color:var(--amber2)">${esc(k)}</b> • linha do tempo por GRD`;
    $("contagem").textContent = `${fmt(rs.length)} ocorrência(s)`;
    tabela(["GRD", "Taxonomia completa", "REV", "Disciplina", "Status da GRD", "Status atual", "Status SIGEM", "Fonte", "Tipo", "Comentário"], rs,
      (r) => [[padGrd(r.raw[2])], [r.raw[0]], [r.raw[1]], [r.raw[7]], [r.per_grd, 1], [r.latest, 1], [r.sigem ?? ""], [estadoFonte(r), 1], [r.conflict ? "CONFLITO" : "CONSOLIDADO", 1], [r.raw[5]]],
      pag, (p) => linhaTempo(k, p),
      (r) => ($("detalhe").textContent = r ? `GRD ${padGrd(r.raw[2])} | ${r.raw[0]} | REV ${r.raw[1]}\nStatus: ${r.per_grd || "—"}  •  Atual: ${r.latest || "—"}  •  SIGEM: ${r.sigem || "—"}  •  SGP: ${r.extra?.sgp?.text || "—"}\nComentário: ${r.raw[5] || "—"}` : "Selecione uma ocorrência."));
  };
  comAtraso($("r-termo"), () => lista(0));
  $("r-disc").addEventListener("change", () => lista(0));
  $("r-voltar").onclick = () => lista(0);
  const exato = String(termo).trim().toUpperCase();
  if (exato && porTag.has(exato)) linhaTempo(exato); else lista(0);
}

// Histórico de execuções da consolidação.
function desenharHistorico() {
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Histórico de alterações", "Execuções da consolidação • base publicada", recarregarBtn)}
    <div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label style="flex:1">Pesquisar<input id="h-termo" type="search" placeholder="Pesquisar execução, data ou modo"></label>
    </div>
    ${contagemLinha("Historico")}${corpoTabela}
    <div class="mudo">O detalhe de cada alteração (taxonomia + REV + GRD) continua no app instalado.</div></div>`;
  const aplicar = (pag = 0) => {
    const tm = dobrar($("h-termo").value.trim());
    const lista = execucoes.filter((r) => !tm || dobrar(JSON.stringify(r)).includes(tm));
    $("contagem").textContent = `${fmt(lista.length)} execução(ões)`;
    tabela(["Início", "Modo", "Lidos", "Sem alteração", "Erros", "Alterações", "Relatório"], lista,
      (r) => [[quando(r[1])], [r[3]?.["Modo"] ?? ""], [r[3]?.["Arquivos lidos"] ?? "—"], [r[3]?.["Arquivos sem alteração"] ?? "—"], [r[3]?.["Arquivos com erro"] ?? "—"], [r[6] ?? "Não capturadas"], [r[5] ? "Falha" : r[4] ? "Disponível" : "Sem publicação"]],
      pag, aplicar,
      (r) => ($("detalhe").textContent = r ? `Execução de ${quando(r[1])}\n` + Object.entries(r[3] || {}).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("\n") : "Selecione uma execução para ver o resumo completo."));
  };
  comAtraso($("h-termo"), () => aplicar(0));
  aplicar(0);
}

async function comSecao(area, nome, titulo, sub, desenhar) {
  carregando("Carregando " + titulo.toLowerCase() + "…");
  let dados;
  try { dados = await baixarSecao(nome); } catch (e) { aviso(e.message); dados = null; } finally { carregando(""); }
  if (atual !== area) return;  // o usuário já foi para outra área
  if (!dados) {
    $("conteudo").innerHTML = `<div class="pagina">${secao(titulo, sub, recarregarBtn)}<div class="superficie mudo">Dados indisponíveis nesta publicação ou sem permissão para o seu perfil.</div></div>`;
    ligarConteudo(); return;
  }
  desenhar(dados);
}

// Emissões (qt_operacional.EmissionsPage), consulta.
function desenharEmissoes() {
  comSecao("Emissões", "emissoes", "Controle de emissões", "Numeração única • Elétrica e Instrumentação • sequência contínua, sem reinício anual", (m) => {
    const n = (v) => (Array.isArray(v) ? v.length : v);
    let aba = "Numerações";
    $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
      ${secao("Controle de emissões", "Numeração única • Elétrica e Instrumentação • sequência contínua, sem reinício anual", recarregarBtn)}
      <div class="mudo">${esc(m.note || "")}</div>
      <div class="grade-cartoes">
        ${cartao("Utilizadas", "files", COR.green, fmt(n(m.used)))}
        ${cartao("Lacunas até a maior GRD", "files", COR.gold, fmt(n(m.gaps)))}
        ${cartao("Primeira livre na base consultada", "files", COR.amber, m.next_number ? padGrd(m.next_number) : "—")}
      </div>
      ${abas(["Numerações", "Histórico de emissões"], aba)}
      <div class="superficie filtros" data-tour="filtros" style="padding:8px">
        <label id="e-sit-rot">Situação<select id="e-sit">${opcoes(["Todas", ...new Set((m.entries || []).map((x) => x.state))])}</select></label>
        <label style="flex:1">Pesquisar<input id="e-termo" type="search" placeholder="Pesquisar GRD, disciplina ou origem"></label>
      </div>
      ${contagemLinha("Emissoes")}${corpoTabela}</div>`;
    const aplicar = (pag = 0) => {
      const tm = dobrar($("e-termo").value.trim());
      $("e-sit-rot").hidden = aba !== "Numerações";
      if (aba === "Numerações") {
        const s = $("e-sit").value;
        const lista = (m.entries || []).filter((x) => (s === "Todas" || x.state === s) && (!tm || dobrar([padGrd(x.number), x.state, x.discipline, x.origin, x.emission_date, x.reference].join(" ")).includes(tm)));
        $("contagem").textContent = `${fmt(lista.length)} números | Maior numeração utilizada: ${padGrd(m.max_used)}`;
        tabela(["GRD", "Situação", "Disciplina", "Origem", "Data emissão", "Registrada em", "Referência"], lista,
          (x) => [[padGrd(x.number)], [x.state, 1], [x.discipline], [x.origin], [x.emission_date ?? ""], [quando(x.observed_at)], [x.reference ?? ""]],
          pag, aplicar, (x) => ($("detalhe").textContent = x ? `GRD ${padGrd(x.number)} | ${x.state} | ${x.discipline || "—"}\nOrigem: ${x.origin || "—"}  •  Emissão: ${x.emission_date || "—"}\nReferência: ${x.reference || "—"}` : "Selecione um número."));
      } else {
        const lista = (m.history || []).filter((r) => !tm || dobrar([padGrd(r[0]), ...r.slice(1)].join(" ")).includes(tm));
        $("contagem").textContent = `${fmt(lista.length)} evento(s) de emissão`;
        tabela(["GRD", "Evento", "Disciplina", "Registrada em", "Data emissão", "Referência"], lista,
          (r) => [[padGrd(r[0])], [r[1]], [r[2]], [quando(r[3])], [r[4] ?? ""], [r[5] ?? ""]],
          pag, aplicar, (r) => ($("detalhe").textContent = r ? `GRD ${padGrd(r[0])} | ${r[1]}\n${r[5] || ""}` : "Selecione um evento."));
      }
    };
    $("conteudo").querySelectorAll(".aba-btn").forEach((b) => (b.onclick = () => {
      aba = b.dataset.aba; $("conteudo").querySelectorAll(".aba-btn").forEach((x) => x.classList.toggle("on", x === b)); aplicar(0);
    }));
    $("e-sit").addEventListener("change", () => aplicar(0));
    comAtraso($("e-termo"), () => aplicar(0));
    ligarConteudo();
    aplicar(0);
  });
}

// Auditoria automática (qt_auditoria), consulta.
const SEVERIDADES = [["CRÍTICA", COR.red, "alert"], ["ALTA", COR.gold, "alert"], ["ATENÇÃO", COR.amber, "search"], ["INFORMATIVA", COR.muted, "history"]];
function desenharAuditoria({ severidade = "Todas" } = {}) {
  comSecao("Auditoria", "auditoria", "Auditoria automática", "Controle preventivo • achados técnicos, revisões, numerações e SIGEM", (a) => {
    const fs = a.findings || [], cont = {};
    fs.forEach((f) => (cont[f.severity] = (cont[f.severity] || 0) + 1));
    let aba = "Achados";
    const nota = String(a.coverage || "").split("Sem acesso ao SIGEM ao vivo;")[0] + (a.coverage ? "SIGEM importado, não consulta ao vivo." : "") + (a.warning ? " | " + a.warning : "");
    $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
      ${secao("Auditoria automática", "Controle preventivo • achados técnicos, revisões, numerações e SIGEM", recarregarBtn)}
      <div class="mudo">${esc(nota)}</div>
      <div class="grade-cartoes">${SEVERIDADES.map(([s, c, i]) => `<div data-sev="${s}" style="display:contents">${cartao(s.charAt(0) + s.slice(1).toLowerCase(), i, c, fmt(cont[s] || 0), "", "")}</div>`).join("")}</div>
      ${abas(["Achados", "Histórico de auditoria"], aba)}
      <div class="superficie filtros" data-tour="filtros" style="padding:8px" id="a-filtros">
        <label>Criticidade<select id="a-sev">${opcoes(["Todas", ...SEVERIDADES.map((x) => x[0])], severidade)}</select></label>
        <label>Categoria<select id="a-cat" style="max-width:260px">${opcoes(["Todas", ...new Set(fs.map((f) => f.category))])}</select></label>
        <label>Disciplina<select id="a-disc">${opcoes(["Todas", ...new Set(fs.map((f) => f.discipline).filter(Boolean))])}</select></label>
        <label style="flex:1">Pesquisa<input id="a-termo" type="search" placeholder="Pesquisar GRD, taxonomia, TAG ou evidência"></label>
        <button class="btn" id="a-limpar">Limpar filtros</button>
      </div>
      ${contagemLinha("Auditoria")}${corpoTabela}</div>`;
    const aplicar = (pag = 0) => {
      $("a-filtros").hidden = aba !== "Achados";
      if (aba === "Achados") {
        const s = $("a-sev").value, c = $("a-cat").value, d = $("a-disc").value, tm = dobrar($("a-termo").value.trim());
        const lista = fs.filter((f) => (s === "Todas" || f.severity === s) && (c === "Todas" || f.category === c) && (d === "Todas" || f.discipline === d)
          && (!tm || [f.grd, f.tax, f.tag, f.detail, f.category].some((v) => dobrar(v).includes(tm))));
        $("contagem").textContent = `${fmt(lista.length)} achado(s) no filtro • ${fmt(fs.length)} no total`;
        tabela(["Criticidade", "Categoria", "Disciplina", "GRD", "Taxonomia / TAG", "REV", "Evidência"], lista,
          (f) => [[f.severity, 1], [f.category], [f.discipline], [f.grd], [f.tax || f.tag], [f.rev ?? ""], [f.detail]],
          pag, aplicar, (f) => ($("detalhe").textContent = f ? `${f.severity} • ${f.category}\n${f.tax || f.tag || "—"} | GRD ${f.grd || "—"} | REV ${f.rev || "—"}\n${f.detail}\nAção: ${f.action || "—"}\nLinha: ${f.line || "—"}` : "Selecione um achado para consultar as evidências e a ação recomendada."));
      } else {
        const lista = a.history || [];
        $("contagem").textContent = `${fmt(lista.length)} estado(s) de auditoria registrados`;
        tabela(["Auditoria em", "Base confirmada", "Críticas", "Altas", "Atenção", "Informativas", "Cobertura"], lista,
          (h) => h.map((v) => [v]), pag, aplicar, (h) => ($("detalhe").textContent = h ? h.join("\n") : "Resumo de cada estado auditado."));
      }
    };
    $("conteudo").querySelectorAll(".aba-btn").forEach((b) => (b.onclick = () => {
      aba = b.dataset.aba; $("conteudo").querySelectorAll(".aba-btn").forEach((x) => x.classList.toggle("on", x === b)); aplicar(0);
    }));
    $("conteudo").querySelectorAll("[data-sev] .cartao").forEach((c) => {
      c.classList.add("clic");
      c.onclick = () => { $("a-sev").value = c.parentElement.dataset.sev; aba = "Achados"; $("conteudo").querySelectorAll(".aba-btn").forEach((x) => x.classList.toggle("on", x.dataset.aba === aba)); aplicar(0); };
    });
    ["a-sev", "a-cat", "a-disc"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
    comAtraso($("a-termo"), () => aplicar(0));
    $("a-limpar").onclick = () => { ["a-sev", "a-cat", "a-disc"].forEach((id) => ($(id).value = "Todas")); $("a-termo").value = ""; aplicar(0); };
    ligarConteudo();
    aplicar(0);
  });
}

// Indicadores históricos (qt_indicadores), consulta.
const ESCOPOS = ["Geral", "ELÉTRICA", "INSTRUMENTAÇÃO", "Outras / múltiplas"];
const PERIODOS = [["Últimos 7 dias", 7], ["Últimos 30 dias", 30], ["Últimos 90 dias", 90], ["Todo o histórico", 0]];
const IND_STATUS = [["approved", "Aprovadas", COR.green], ["denied", "Reprovadas", COR.red], ["analysis", "Em análise", COR.gold], ["review", "Revisar", COR.muted]];
const IND_SIGEM = [["sent", "Postadas", COR.green], ["wait", "Aguardando envio", COR.gold], ["refused", "Recusadas", COR.red], ["verify", "Verificar", COR.muted]];
function graficoDatas(series) {
  const dias = [...new Set(series.flatMap(([, , pts]) => pts.map((p) => p[0])))].sort();
  const vals = series.flatMap(([, , pts]) => pts.map((p) => p[1])).filter((v) => v !== null && v !== undefined);
  if (!dias.length || !vals.length) return `<div class="mudo" style="text-align:center;padding:50px 0">Sem observações no período</div>`;
  const W = 600, H = 190, l = 44, r = W - 12, t = 10, b = H - 26;
  const lo = 0, hi = Math.max(1, ...vals);
  const x = (d) => (dias.length === 1 ? (l + r) / 2 : l + (r - l) * dias.indexOf(d) / (dias.length - 1));
  const y = (v) => b - (v - lo) / (hi - lo) * (b - t);
  let s = [0, .5, 1].map((f) => { const v = Math.round(lo + (hi - lo) * f); return `<line x1="${l}" x2="${r}" y1="${y(v)}" y2="${y(v)}" stroke="#2C3139" stroke-dasharray="4 4"/><text x="${l - 6}" y="${y(v) + 4}" fill="#A3ABB6" font-size="10" text-anchor="end">${fmt(v)}</text>`; }).join("");
  for (const [nome, cor, pts] of series) {
    let seg = [];
    const flush = () => { if (seg.length > 1) s += `<polyline points="${seg.join(" ")}" fill="none" stroke="${cor}" stroke-width="2"/>`; seg = []; };
    for (const [d, v] of pts) { if (v === null || v === undefined) { flush(); continue; } seg.push(`${x(d).toFixed(1)},${y(v).toFixed(1)}`); s += `<circle cx="${x(d)}" cy="${y(v)}" r="3" fill="${cor}"><title>${nome} • ${d}: ${fmt(v)}</title></circle>`; }
    flush();
  }
  s += `<text x="${l}" y="${H - 8}" fill="#A3ABB6" font-size="10">${dias[0]}</text><text x="${r}" y="${H - 8}" fill="#A3ABB6" font-size="10" text-anchor="end">${dias[dias.length - 1]}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${s}</svg><div class="leg2">${series.map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("")}</div>`;
}
function desenharIndicadores() {
  const h = extras.indicadores;
  if (!h) {
    $("conteudo").innerHTML = `<div class="pagina">${secao("Indicadores históricos e previsões", "Avanço documental • pendências • SIGEM", recarregarBtn)}<div class="superficie mudo">${esc(extras.erroIndicadores || "Indicadores indisponíveis nesta publicação.")}</div></div>`;
    ligarConteudo(); return;
  }
  let aba = "Histórico diário";
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Indicadores históricos e previsões", "Avanço documental • comportamento das pendências • evolução do SIGEM", recarregarBtn)}
    <div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label>Disciplina dos estados<select id="i-esc">${opcoes(ESCOPOS)}</select></label>
      <label>Período<select id="i-per">${opcoes(PERIODOS.map((p) => p[0]), "Últimos 30 dias")}</select></label>
      <button class="btn" id="i-limpar">Limpar filtros</button>
      <span class="mudo" style="padding-bottom:8px">Consolidações são totais gerais. Cartões e gráficos recalculam pela disciplina e pelo período escolhidos.</span>
    </div>
    <div class="grade-cartoes" id="i-cartoes"></div>
    <div class="grade-3" id="i-graficos"></div>
    ${abas(["Histórico diário", "Consolidações"], aba)}
    ${contagemLinha("Indicadores")}${corpoTabela}</div>`;
  const noPeriodo = (rows) => {
    const dias = PERIODOS.find((p) => p[0] === $("i-per").value)[1];
    if (!dias) return rows;
    const piso = new Date(Date.now() - (dias - 1) * 864e5).toISOString().slice(0, 10);
    return rows.filter((r) => r.day >= piso);
  };
  const aplicar = (pag = 0) => {
    const esc_ = $("i-esc").value, obs = noPeriodo(h.observations || []), exe = noPeriodo(h.executions || []);
    const ult = obs[obs.length - 1], v = ult ? ult.scopes[esc_] || {} : {};
    $("i-cartoes").innerHTML = cartao("Taxonomias observadas", "layers", COR.amber, ult ? fmt(v.total) : "—")
      + cartao("Aprovadas na última GRD", "check", COR.green, ult ? fmt(v.approved) : "—", ult ? pct(v.approved, v.total) : "")
      + cartao("Pendências operacionais", "alert", COR.gold, ult ? fmt((v.total || 0) - (v.approved || 0)) : "—")
      + cartao("Aguardando SIGEM (consultivo)", "send", COR.amber, ult && v.wait !== null ? fmt(v.wait) : "—");
    $("i-graficos").innerHTML = `<div class="superficie bloco" style="min-height:0"><h3 class="sec">Situação documental</h3><div class="mudo">Estado último por taxonomia, entre revisões</div>${graficoDatas(IND_STATUS.map(([k, n, c]) => [n, c, obs.map((r) => [r.day, r.reliable ? r.scopes[esc_]?.[k] ?? null : null])]))}</div>
      <div class="superficie bloco" style="min-height:0"><h3 class="sec">Aprovações × SIGEM</h3><div class="mudo">Classificação consultiva • mesma taxonomia + REV</div>${graficoDatas(IND_SIGEM.map(([k, n, c]) => [n, c, obs.map((r) => [r.day, r.sigem_available ? r.scopes[esc_]?.[k] ?? null : null])]))}</div>
      <div class="superficie bloco" style="min-height:0"><h3 class="sec">Volume consolidado • geral</h3><div class="mudo">Última consolidação do dia</div>${graficoDatas([["Registros", COR.amber, exe.map((r) => [r.day, r.consolidated])]])}</div>`;
    if (aba === "Histórico diário") {
      const lista = [...obs].reverse();
      $("contagem").textContent = `${fmt(lista.length)} data(s) observada(s) • ${esc_}`;
      tabela(["Data", "Base confirmada", "Qualidade", "Total", "Aprovadas", "Aprovação %", "Reprovadas", "Em análise", "Revisar", "Postadas", "Aguardando envio", "Recusadas", "Verificar SIGEM", "Controle da fila"], lista,
        (r) => { const s = r.scopes[esc_] || {}; const d = (k) => [s[k] ?? "—"]; return [[r.day], [quando(r.base_time)], [r.reliable ? "CONFIÁVEL" : "ATENÇÃO"], d("total"), d("approved"), [s.total ? (100 * s.approved / s.total).toFixed(2).replace(".", ",") : "—"], d("denied"), d("analysis"), d("review"), d("sent"), d("wait"), d("refused"), d("verify"), [r.send_safe ? "CANDIDATOS A CONFERIR" : "BLOQUEADA"]]; },
        pag, aplicar, (r) => ($("detalhe").textContent = r ? `Observação: ${quando(r.observed)}\nBase: ${quando(r.base_time)} | ${r.note || ""}\nSIGEM: ${r.sigem_note || "—"}` : "Selecione uma data para ver o contexto da observação."));
    } else {
      const lista = [...exe].reverse();
      $("contagem").textContent = `${fmt(lista.length)} dia(s) com execução`;
      tabela(["Data", "Execuções", "Novos arquivos", "Arquivos editados", "Sem alteração", "Erros de leitura", "Ausentes (última execução)", "Removidos", "Registros consolidados (última execução)", "Execuções com alertas"], lista,
        (r) => [[r.day], [r.count], [r.imported], [r.updated], [r.cached], [r.errors], [r.missing], [r.removed], [r.consolidated], [r.problem_runs]],
        pag, aplicar, (r) => ($("detalhe").textContent = r ? `${r.day}: ${r.count} execução(ões), ${r.imported} novos, ${r.updated} editados, ${r.errors} erros.` : "Totais gerais por dia; não é produtividade individual."));
    }
  };
  $("conteudo").querySelectorAll(".aba-btn").forEach((b) => (b.onclick = () => {
    aba = b.dataset.aba; $("conteudo").querySelectorAll(".aba-btn").forEach((x) => x.classList.toggle("on", x === b)); aplicar(0);
  }));
  ["i-esc", "i-per"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  $("i-limpar").onclick = () => { $("i-esc").value = "Geral"; $("i-per").value = "Últimos 30 dias"; aplicar(0); };
  ligarConteudo();
  aplicar(0);
}

// Exportações: arquivos para Excel com os dados publicados, conforme as áreas do perfil.
function desenharExportacoes() {
  const recs = base.consulta.records;
  const itens = [
    ["Central de consulta", "Consulta completa", "Todos os registros da base publicada, com as colunas da Central de consulta.", "Consulta_completa", () => exportarCSV("Consulta_completa",
      ["GRD", "Taxonomia completa", "REV", "TAG / documento", "Status desta GRD", "Status atual", "Disciplina pasta", "Status SIGEM", "Situação fonte", "Tipo", "Status SGP", "Comentário"], recs,
      (r) => [padGrd(r.raw[2]), r.raw[0], r.raw[1], r.tag, r.per_grd, r.latest, r.raw[7], r.sigem ?? "", estadoFonte(r), r.conflict ? "CONFLITO" : "CONSOLIDADO", r.extra?.sgp?.text ?? "", r.raw[5]])],
    ["Pendências", "Pendências", "Todas as categorias de pendências e alertas.", "Pendencias", () => exportarCSV("Pendencias",
      ["Categoria", "Disciplina", "GRD", "Taxonomia completa", "TAG", "Status", "Comentário", "Detalhe"], base.pending, (p) => [p.category, p.discipline, p.grd, p.tax, p.tag, p.status, p.comment, p.detail])],
    ["Envio SIGEM", "Fila do SIGEM", "Aprovados no último envio com a classificação SIGEM.", "Envio_SIGEM", () => exportarCSV("Envio_SIGEM",
      ["Taxonomia", "REV", "GRD", "TAG", "Disciplina", "Classificação SIGEM", "Status SIGEM", "Critério", "Controle de envio"], base.deliveries || [],
      (d) => [d.record.raw[0], d.record.raw[1], padGrd(d.record.raw[2]), d.record.tag, d.record.raw[7], d.state, d.sigem_status, d.reason, liberacao(d)])],
    ["Emissões", "Numerações de GRD", "Controle de emissões: números utilizados, lacunas e livres.", "Emissoes", async () => {
      const m = await baixarSecao("emissoes"); if (!m) return aviso("Emissões indisponíveis para o seu perfil.");
      exportarCSV("Emissoes", ["GRD", "Situação", "Disciplina", "Origem", "Data emissão", "Registrada em", "Referência"], m.entries || [], (x) => [padGrd(x.number), x.state, x.discipline, x.origin, x.emission_date ?? "", quando(x.observed_at), x.reference ?? ""]);
    }],
    ["Auditoria", "Achados da auditoria", "Achados da auditoria automática com evidência e ação.", "Auditoria", async () => {
      const a = await baixarSecao("auditoria"); if (!a) return aviso("Auditoria indisponível para o seu perfil.");
      exportarCSV("Auditoria", ["Criticidade", "Categoria", "Disciplina", "GRD", "Taxonomia / TAG", "REV", "Evidência", "Ação"], a.findings || [], (f) => [f.severity, f.category, f.discipline, f.grd, f.tax || f.tag, f.rev ?? "", f.detail, f.action ?? ""]);
    }],
    ["Indicadores", "Indicadores diários", "Histórico diário de situação documental e SIGEM (Geral).", "Indicadores", () => {
      const obs = extras.indicadores?.observations || []; if (!obs.length) return aviso("Indicadores indisponíveis nesta publicação.");
      exportarCSV("Indicadores", ["Data", "Escopo", "Total", "Aprovadas", "Reprovadas", "Em análise", "Revisar", "Postadas", "Aguardando envio", "Recusadas", "Verificar SIGEM"],
        obs.flatMap((r) => ESCOPOS.filter((e) => r.scopes[e]).map((e) => [r, e])), ([r, e]) => { const s = r.scopes[e]; return [r.day, e, s.total, s.approved, s.denied, s.analysis, s.review, s.sent ?? "", s.wait ?? "", s.refused ?? "", s.verify ?? ""]; });
    }],
  ].filter(([area]) => permitido(area));
  $("conteudo").innerHTML = `<div class="pagina">
    ${secao("Exportações", "Arquivos para o Excel (CSV) com os dados da base publicada • conforme as áreas do seu perfil")}
    <div class="grade-3" data-tour="filtros">${itens.map(([area, titulo, desc, , ], i) => `<div class="superficie bloco" style="min-height:0;gap:8px">
      <h3 class="sec">${titulo}</h3><div class="mudo">${desc}</div><div class="mudo pequeno">Área: ${area}</div>
      <div><button class="btn primario" data-exp="${i}">${ico("export")}Exportar</button></div></div>`).join("")}</div>
    <div class="mudo">Também é possível exportar só o resultado filtrado pelo botão <b>Exportar filtro</b> em cada área. O arquivo abre direto no Excel.</div></div>`;
  $("conteudo").querySelectorAll("[data-exp]").forEach((b) => (b.onclick = () => itens[Number(b.dataset.exp)][4]()));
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
  alertaLogin("");
  try {
    carregando("Entrando…");
    await entrar($("usuario").value, $("senha").value, $("lembrar").checked);
    $("senha").value = "";
    contarSenha();
    atual = "Início";
    await carregar();
  } catch (e) {
    alertaLogin(e.message);
  } finally {
    $("entrar").disabled = false;
    carregando("");
  }
});
$("sair").onclick = () => { $("menu-conta").hidden = true; sair(); };
$("recarregar").onclick = () => { $("menu-conta").hidden = true; carregar(); };
$("btn-tutorial").onclick = () => iniciarTutorial(irPara);
$("menu-tutorial").onclick = () => { $("menu-conta").hidden = true; iniciarTutorial(irPara); };
$("btn-conta").onclick = (e) => { e.stopPropagation(); $("menu-conta").hidden = !$("menu-conta").hidden; };
document.addEventListener("click", (e) => { if (!$("menu-conta").contains(e.target)) $("menu-conta").hidden = true; });
$("nav-recolher").onclick = () => $("lateral").classList.toggle("recolhida");
const buscaGlobal = () => {
  const t = $("busca-global").value.trim();
  if (t && disponivel("Central de consulta")) irPara("Central de consulta", { termo: t });
};
$("busca-global").addEventListener("keydown", (e) => { if (e.key === "Enter") buscaGlobal(); });
$("btn-busca").onclick = buscaGlobal;

// Login: mostrar/ocultar senha, contador, Caps Lock.
$("olho").innerHTML = OLHO(false);
$("olho").onclick = () => {
  const mostrar = $("senha").type === "password";
  $("senha").type = mostrar ? "text" : "password";
  $("olho").innerHTML = OLHO(mostrar);
  $("olho").title = mostrar ? "Ocultar senha" : "Mostrar senha";
};
$("senha").addEventListener("input", () => { contarSenha(); alertaLogin(""); });
$("usuario").addEventListener("input", () => alertaLogin(""));
const verCaps = (e) => { if (e.getModifierState) $("caps").hidden = !(e.getModifierState("CapsLock") && document.activeElement === $("senha")); };
$("senha").addEventListener("keyup", verCaps);
$("senha").addEventListener("keydown", verCaps);
$("senha").addEventListener("blur", () => ($("caps").hidden = true));
$("usuario").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("senha").focus(); } });

// Sessão lembrada no aparelho ou só desta aba.
try { sessao = JSON.parse(localStorage.getItem(CHAVE_SESSAO) || sessionStorage.getItem(CHAVE_SESSAO) || "null"); } catch { sessao = null; }
if (sessao) carregar(); else mostrarLogin();
