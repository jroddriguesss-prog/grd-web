// GRD | Centro de Controle — consulta web (somente leitura), no visual do app.
// Lê a mesma base que o "GRD Nuvem": login no Supabase, última publicação, base.json.gz.
import { CONFIG } from "./config.js";
import { ESQUEMA } from "./esquema.js";
// Volt (assistente.js) e tutorial carregam só quando usados (velocidade, 18/12/2026): a tela de entrada e a
// primeira área abrem sem esperar por eles; logo depois de entrar, o Volt é baixado em segundo plano.
let Assist = null, assistP = null;
const carregarAssist = () => (Assist ? Promise.resolve(Assist) : (assistP ||= import("./assistente.js").then((m) => (Assist = m)).catch((e) => { assistP = null; throw e; })));
const iniciarTutorial = (...a) => import("./tutorial.js").then((m) => m.iniciarTutorial(...a)).catch(() => aviso("Não foi possível abrir o tutorial agora. Confira a internet e tente de novo."));

const $ = (id) => document.getElementById(id);
// Linhas por página das tabelas: escolha de cada aparelho (100, 200, 500 ou 1000).
const TAMANHOS_PAGINA = [100, 200, 500, 1000];
let POR_PAGINA = (() => { try { const v = Number(localStorage.getItem("grd-web-por-pagina")); return TAMANHOS_PAGINA.includes(v) ? v : 200; } catch { return 200; } })();
const CHAVE_SESSAO = "grd-web-sessao";
// Cores do tema (variáveis do style.css): seguem o tema claro/escuro sem redesenhar. Só em contexto CSS (style=...).
const COR = { amber: "var(--amber)", gold: "var(--orange)", green: "var(--green)", red: "var(--red)", blue: "var(--blue)", muted: "var(--muted)" };
let sessao = null;   // {access, refresh, expira, usuario, papel, areas}
let base = null;     // Management decodificado
let execucoes = [];  // histórico de execuções (tendência)
let pub = null;      // última publicação
let atual = "Início";
let rede = null;     // última resposta da nuvem {ok, ms, em}: barra de status no rodapé

// ---------------- HTTP / Supabase ----------------
async function http(metodo, caminho, { corpo, token, bruto, prefer } = {}) {
  const headers = { apikey: CONFIG.chavePublica };
  if (token) headers.Authorization = "Bearer " + token;
  if (corpo !== undefined) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  let r;
  // Tempo até a resposta chegar (sem contar o download do conteúdo): é o que o rodapé mostra.
  const t0 = performance.now();
  try {
    r = await fetch(CONFIG.url + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  } catch {
    marcarRede(false);
    throw new Error("Sem conexão com a nuvem. Confira a internet.");
  }
  marcarRede(true, performance.now() - t0);
  if (!r.ok) {
    const e = new Error("HTTP " + r.status);
    e.status = r.status;
    try { const d = await r.json(); e.detalhe = d.erro || d.message || d.msg || ""; } catch { e.detalhe = ""; }
    throw e;
  }
  if (bruto) return r;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
// Chamada autenticada com a sessão atual.
const api = async (metodo, caminho, corpo, prefer) => http(metodo, caminho, { corpo, token: await tokenValido(), prefer });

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

// Ao sair, a próxima pessoa começa no Início (sem os passos de Voltar desta sessão). Sessão
// vencida não limpa: quem entra de novo volta para a área em que estava (se ainda tiver acesso).
function encerrarTela(limpar = true) {
  fecharConferencia();
  // Volt: o balão, o efeito elétrico e a apresentação saem junto com a conta.
  fecharVolt(false); pararAuras(); $("volt-dica")?.remove(); document.body.classList.remove("com-volt");
  if (!limpar) return;
  try { history.replaceState(null, "", location.pathname + location.search); } catch { /* sem histórico */ }   // o link da tela também sai
  atual = "Início";
}

// motivo: texto na tela de entrada; evento: o que fica na Atividade da conta. Na saída por inatividade as
// notificações continuam chegando ao aparelho (a pessoa só foi desconectada; não tirou a conta dele).
async function sair(motivo = "", evento = "saida") {
  const s = sessao;
  if (s) await Promise.race([registrarAcesso(evento, s.access), new Promise((r) => setTimeout(r, 1500))]);
  sessao = null; base = null; pub = null; conversa = null; nuvemConversas = null; exportaPasta = undefined;
  fecharFiltroColuna(); estadoColunas.clear(); fecharAvisoInatividade();
  encerrarTela();
  esquecerSessao();
  // Conta fora do aparelho: as notificações dela param de chegar aqui (voltam no próximo login).
  if (s) { if (evento !== "inatividade") await esquecerPushDoAparelho(s.access); try { await http("POST", "/auth/v1/logout", { corpo: {}, token: s.access }); } catch { /* sem efeito */ } }
  mostrarLogin(motivo);
}

function sairComMotivo(msg) {
  sessao = null; base = null; conversa = null; nuvemConversas = null; exportaPasta = undefined;
  fecharFiltroColuna(); estadoColunas.clear();
  encerrarTela(false);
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
  baseNova = null; baseVerificada = Date.now();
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
// Número da GRD como o app mostra (gestao.grd_display): só dígitos → 5 dígitos (21 → 00021).
const grdTxt = (g) => { const s = chaveGrd(g); return /^\d+$/.test(s) ? s.padStart(5, "0") : s; };

function carregando(msg) {
  $("carregando-txt").textContent = msg || "";
  $("carregando").hidden = !msg;
}
// Efeito de carregamento: o ícone do GRD (chip) com a corrente passando pelos pinos, aproximando e
// afastando (.quantum em style.css). Os 20 pinos acendem em volta, um atrás do outro.
const CHIP_CARGA = (() => {
  const ps = [31, 40.5, 50, 59.5, 69], ciano = "#3FD0E8", ambar = "#F5A524";
  const linhas = [...ps.map((x) => [x, 12, x, 25, ciano]), ...ps.map((y) => [75, y, 88, y, ambar]),
    ...[...ps].reverse().map((x) => [x, 75, x, 88, ciano]), ...[...ps].reverse().map((y) => [12, y, 25, y, ciano])];
  const pinos = linhas.map(([x1, y1, x2, y2, c], i) => `<line class="pino" style="animation-delay:calc(var(--q-vel) * ${(i / linhas.length).toFixed(2)})" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}"/>`).join("");
  return `<svg viewBox="0 0 100 100"><g stroke-width="3" stroke-linecap="round">${pinos}</g>` +
    `<rect x="25" y="25" width="50" height="50" rx="8" fill="#1B2530" stroke="${ciano}" stroke-width="2.5"/>` +
    `<text x="50" y="56" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="17" fill="#F2F4F7">GRD</text>` +
    `<line x1="38" y1="64" x2="62" y2="64" stroke="${ambar}" stroke-width="2.5" stroke-linecap="round"/></svg>`;
})();
const QUANTUM = `<div class="quantum" aria-hidden="true">${CHIP_CARGA}</div>`;
document.querySelectorAll("#carregando .quantum").forEach((q) => (q.innerHTML = CHIP_CARGA));
const esperando = (txt) => `<div class="superficie espera">${QUANTUM}<span>${txt}</span></div>`;
function aviso(msg, ms = 4500) {
  const d = document.createElement("div");
  d.className = "aviso"; d.textContent = msg;
  $("avisos").appendChild(d);
  setTimeout(() => d.remove(), ms);
}
// Copia para a área de transferência; se o navegador não deixar, mostra o texto para copiar à mão.
async function copiar(texto, msg, ms) {
  try { await navigator.clipboard.writeText(texto); aviso(msg, ms); }
  catch { window.prompt("Copie com Ctrl+C:", texto); }
}

// Ícones desenhados como no app (qt_visual.icon), grade 24×24.
const ICONES = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  refresh: '<path d="M19.4 7.5A9 9 0 0 0 3.6 9"/><path d="M4.6 16.5A9 9 0 0 0 20.4 15"/><path d="M3 4v7h7"/><path d="M21 20v-7h-7"/>',
  kanban: '<rect x="2" y="3" width="5" height="18" rx="1"/><rect x="10" y="3" width="5" height="13" rx="1"/><rect x="18" y="3" width="4" height="8" rx="1"/>',
  zap: '<path d="M13 2 4 14h7l-1 8 10-12h-7z"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  imprimir: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="1"/><path d="M7 14h10v7H7z"/>',
  filtro: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  alerta: '<path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18v.01"/>',
  presente: '<rect x="3" y="8" width="18" height="5" rx="1"/><path d="M5 13v8h14v-8M12 8v13M12 8c-2-4-6-4-6-1s6 1 6 1zm0 0c2-4 6-4 6-1s-6 1-6 1z"/>',
  escudo: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  colunas: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16M15 4v16"/>',
  estrela: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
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
  // Engrenagem de verdade (com dentes): o desenho antigo, círculo com raios, era quase igual ao sol do tema.
  settings: '<path d="M18.82 10.43 21.41 10.68V13.32L18.82 13.57 17.94 15.71 19.59 17.72 17.72 19.59 15.71 17.94 13.57 18.82 13.32 21.41H10.68L10.43 18.82 8.29 17.94 6.28 19.59 4.41 17.72 6.06 15.71 5.18 13.57 2.59 13.32V10.68L5.18 10.43 6.06 8.29 4.41 6.28 6.28 4.41 8.29 6.06 10.43 5.18 10.68 2.59H13.32L13.57 5.18 15.71 6.06 17.72 4.41 19.59 6.28 17.94 8.29Z"/><circle cx="12" cy="12" r="3"/>',
  casa: '<path d="M3 11.2 12 3.6l9 7.6"/><path d="M5.5 9.2v11.3h13V9.2"/><path d="M10 20.5v-6h4v6"/>',
  usuario: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  sino: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.8 2H4.2z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M7 12l3 3 7-7"/>',
  cross: '<circle cx="12" cy="12" r="9"/><path d="M8 8l8 8M16 8l-8 8"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v9M7.5 12h9"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  database: '<ellipse cx="12" cy="6" rx="9" ry="3"/><path d="M3 6v12M21 6v12"/><path d="M3 15c0 1.7 4 3 9 3s9-1.3 9-3"/><path d="M3 18c0 1.7 4 3 9 3s9-1.3 9-3"/>',
  files: '<rect x="7" y="3" width="13" height="18" rx="1"/><path d="M4 6v12"/><path d="M10 9h7M10 13h7"/>',
  layers: '<path d="M2 8l10-5 10 5-10 5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  folder: '<path d="M3 20V5h7l2 3h9v12z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/><circle cx="12" cy="17.3" r=".6"/>',
  sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  lua: '<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/>',
  estrela: '<path d="M12 3.2l2.7 5.5 6 .9-4.35 4.25 1.03 6L12 17.03 6.62 19.85l1.03-6L3.3 9.6l6-.9z"/>',
  // Assistente: análises rápidas, selos e caixa de pergunta
  cadeado: '<rect x="5" y="11" width="14" height="10" rx="1.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
  painel: '<path d="M3.5 17.5a8.5 8.5 0 1 1 17 0"/><path d="M12 17.5l4.5-5.5"/><circle cx="12" cy="17.5" r="1.3"/><path d="M6.4 12.3l1.3.8M12 6.6v1.5M17.6 12.3l-1.3.8"/>',
  mapa: '<path d="M3 6.5l6-3 6 3 6-3v14l-6 3-6-3-6 3z"/><path d="M9 3.5v14M15 6.5v14"/>',
  fila: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h1.5M4 12h1.5M4 18h1.5"/>',
  tag: '<path d="M3 12.2V4h8.2L21 13.8 13.8 21z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
  repetir: '<path d="M17 3l3 3-3 3"/><path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H20"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H4"/>',
  tendencia: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  tarefa: '<rect x="5" y="4" width="14" height="17" rx="1.5"/><path d="M9 4V2.8h6V4"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>',
  equipe: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14.5a5 5 0 0 1 4.5 5"/>',
  limpar: '<path d="M9 20.5h11"/><path d="M4.4 14.6l9.2-9.2a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8l-7.5 7.5a2 2 0 0 1-1.4.6H7.6a2 2 0 0 1-1.4-.6l-1.8-1.8a2 2 0 0 1 0-2.5z"/><path d="M9.5 9.5l5 5"/>',
  chat: '<path d="M3.5 5h17v11.5H10.5L5.5 20.5v-4h-2z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3.6 6.6 12 13l8.4-6.4"/>',
  // Volt (o assistente): balão de conversa com um raio; tela cheia e fechar do balão flutuante
  volt: '<path d="M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 3.8V16.5h-2A1.5 1.5 0 0 1 3 15V6a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M12.9 7.3 9.9 11.2h2.6l-1 3.2 3.1-4h-2.6z"/>',
  expandir: '<path d="M14 4h6v6"/><path d="M20 4l-6.5 6.5"/><path d="M10 20H4v-6"/><path d="M4 20l6.5-6.5"/>',
  fechar: '<path d="M6 6l12 12M18 6 6 18"/>',
};
const ico = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONES[n] || '<rect x="4" y="4" width="16" height="16" rx="1"/>'}</svg>`;

// ---------------- Navegação (mesmas áreas e grupos do app) ----------------
const AREAS = {
  "Visão geral": "dashboard", "Consolidação": "refresh", "Central de consulta": "search", "Rastreabilidade": "trace",
  "Pendências": "alert", "Envio SIGEM": "send", "Emissões": "files", "Auditoria": "check", "Automações": "zap",
  "Indicadores": "chart", "Assistente Inteligente": "volt", "Exportações": "export", "Histórico": "history",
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
// Uma linha do que cada área faz (cartões do Início), resumida do subtítulo da própria área.
const DESCRICAO = {
  "Consolidação": "Lê as conferências e publica a base",
  "Central de consulta": "Pesquisa por TAG, GRD ou taxonomia",
  "Pendências": "Reprovações, análises e alertas",
  "Envio SIGEM": "Aprovados e postagem no SIGEM",
  "Emissões": "Numeração única das GRDs",
  "Rastreabilidade": "Linha do tempo de cada TAG",
  "Visão geral": "Gráficos da situação atual",
  "Auditoria": "Achados técnicos e revisões",
  "Automações": "Agendamentos e rotinas do notebook",
  "Indicadores": "Histórico diário e previsões",
  "Assistente Inteligente": "Volt: perguntas sobre a base",
  "Planejamento": "Atividades, inspeções e metas",
  "Histórico": "Execuções da consolidação",
  "Exportações": "Planilhas do Excel da base",
  "Backups": "Cópias verificadas dos bancos",
  "Configurações": "Usuários, alertas e manutenção",
};
// Todas as áreas funcionam na web. Leitura vem da base publicada e das cópias que o notebook
// envia (espelho); ações que gravam no servidor viram pedidos que o notebook executa.
const NA_WEB = new Set(Object.keys(AREAS));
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
// Manutenção: áreas bloqueadas pelo Administrador (tabela manutencao na nuvem).
// Para os demais usuários a área fica apagada com o motivo; o Administrador continua entrando.
let manutencao = {};   // area -> {motivo, por, desde}
const souAdmin = () => sessao?.papel === "Administrador";
const emManutencao = (n) => !!manutencao[n];
async function lerManutencao() {
  try { manutencao = Object.fromEntries((await api("GET", "/rest/v1/manutencao?select=area,motivo,por,desde")).map((m) => [m.area, m])); }
  catch { /* tabela ainda não criada: nenhuma área em manutenção */ }
}
const disponivel = (n) => NA_WEB.has(n) && permitido(n) && (!emManutencao(n) || souAdmin());
const motivo = (n) => (!permitido(n) ? `${n} — sem permissão para o seu perfil`
  : emManutencao(n) ? `${n} — em manutenção${manutencao[n].motivo ? ": " + manutencao[n].motivo : ""}. Tente mais tarde.` : `${n} — indisponível`);

// Menu lateral como no app: "Navegação" recolhe para só ícones e cada grupo recolhe/expande pelo
// cabeçalho. Fica guardado neste aparelho. Ao abrir uma área, o grupo dela abre (a área nunca aparece solta
// sob um grupo recolhido); se o usuário recolher o grupo da área aberta, o cabeçalho fica âmbar com "•".
const CHAVE_NAV = "grd-web-nav";
// Seta dos grupos (deixa claro que o cabeçalho abre e recolhe): para baixo aberto, gira para a direita recolhido.
const SETA_NAV = '<svg class="seta" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
const navPref = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE_NAV) || "{}");
    return { recolhida: v.recolhida === true, fechados: Array.isArray(v.fechados) ? v.fechados.filter((s) => SECOES.some(([n]) => n === s)) : [] };
  } catch { return { recolhida: false, fechados: [] }; }
})();
const gravarNav = () => { try { localStorage.setItem(CHAVE_NAV, JSON.stringify(navPref)); } catch { /* sem espaço: vale só nesta sessão */ } };
function aplicarMenu() {
  $("lateral").classList.toggle("recolhida", navPref.recolhida);
  $("nav-recolher").title = navPref.recolhida ? "Expandir o menu" : "Recolher o menu (só ícones)";
  $("nav-recolher").setAttribute("aria-expanded", String(!navPref.recolhida));
  montarNav();
}
function alternarMenu() { navPref.recolhida = !navPref.recolhida; gravarNav(); aplicarMenu(); }
let revelarAtivo = false;   // irPara liga: o próximo montarNav rola o menu até a área aberta
function montarNav() {
  const fechados = new Set(navPref.recolhida ? [] : navPref.fechados);
  $("nav").innerHTML = `<button class="nav-item${atual === "Início" ? " ativo" : ""}" data-area="Início" title="Início">${ico("casa")}<span class="rot">Início</span></button>` +
    SECOES.map(([s, nomes]) => {
      const fechado = fechados.has(s), comAberta = nomes.includes(atual);
      return `<button class="nav-secao${fechado ? " fechada" : ""}${fechado && comAberta ? " com-aberta" : ""}" data-secao="${esc(s)}" aria-expanded="${!fechado}" title="${esc(s)}: ${navPref.recolhida ? "expandir o menu" : fechado && comAberta ? `a área aberta (${esc(atual)}) está neste grupo; clique para expandir` : "recolher ou expandir este grupo"}">${SETA_NAV}<span class="rot">${esc(s)}${fechado && comAberta ? " •" : ""}</span></button>`
        + nomes.map((n) => {
          const ok = disponivel(n), m = emManutencao(n) && permitido(n), oculto = fechado;
          return `<button class="nav-item${ok ? "" : " off"}${m ? " manut" : ""}${atual === n ? " ativo" : ""}${oculto ? " no-fechado" : ""}" data-area="${n}" title="${ok && !m ? n : m && ok ? n + " — em manutenção (você entra como Administrador)" : motivo(n)}">${ico(AREAS[n])}<span class="rot">${n}</span>${m ? '<span class="selo-manut" aria-label="em manutenção">🔧</span>' : ""}</button>`;
        }).join("");
    }).join("");
  $("nav").querySelectorAll(".nav-item").forEach((b) => (b.onclick = () => irPara(b.dataset.area)));
  if (revelarAtivo) {
    // Ao abrir uma área, o item dela fica à vista no menu (rola só o menu; no celular, a faixa de áreas).
    revelarAtivo = false;
    const nav = $("nav"), a = nav.querySelector(".nav-item.ativo");
    if (a) {
      const n = nav.getBoundingClientRect(), r = a.getBoundingClientRect();
      if (r.top < n.top || r.bottom > n.bottom) nav.scrollTop += r.top - n.top - (n.height - r.height) / 2;
      if (r.left < n.left || r.right > n.right) nav.scrollLeft += r.left - n.left - 8;
    }
  }
  $("nav").querySelectorAll(".nav-secao").forEach((b) => (b.onclick = () => {
    if (navPref.recolhida) { alternarMenu(); return; }   // como no app: no modo ícones o cabeçalho expande o menu
    const s = b.dataset.secao;
    navPref.fechados = navPref.fechados.includes(s) ? navPref.fechados.filter((x) => x !== s) : [...navPref.fechados, s];
    gravarNav(); montarNav();
  }));
}

// Voltar, como no painel do app (botão Voltar e Alt+←). Cada área aberta vira um passo no histórico
// do navegador: a seta do site, o voltar do navegador ou do celular e Alt+← levam à área anterior.
// ---------------- Links diretos (18/12/2026) ----------------
// O endereço acompanha a tela: #/area?filtro=valor (ex.: #/rastreabilidade?termo=FE-120942). Dá para mandar o link
// no Teams ou no e-mail: quem abre (logado, com permissão) cai direto ali; sem login, entra e segue para lá.
// Só vão no endereço filtros simples (texto, número, sim/não); nada de senha ou dado da sessão.
const slugArea = (a) => dobrar(a).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const AREA_DO_SLUG = () => new Map(["Início", "Minha conta", ...Object.keys(AREAS)].map((a) => [slugArea(a), a]));
function linkDe(area, opcoes = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(opcoes || {})) {
    if (v === "" || v === null || v === undefined || v === false || v === "Todas" || v === "Todos" || (k === "pagina" && !v)) continue;   // padrão da tela não vai no link
    if (["string", "number", "boolean"].includes(typeof v) && String(v).length <= 200) q.set(k, String(v));
  }
  const s = q.toString();
  return "#/" + slugArea(area) + (s ? "?" + s : "");
}
function lerLink(hash = location.hash) {
  const m = /^#\/([a-z0-9-]+)(?:\?(.*))?$/.exec(hash || "");
  const area = m && AREA_DO_SLUG().get(m[1]);
  if (!area) return null;
  const opcoes = {};
  for (const [k, v] of new URLSearchParams(m[2] || "")) opcoes[k] = k === "pagina" ? Math.max(0, Number(v) || 0) : v === "true" ? true : v === "false" ? false : v;
  return { area, opcoes };
}
const enderecoDe = (area, opcoes) => location.pathname + location.search + linkDe(area, opcoes);
addEventListener("hashchange", () => {   // link colado na barra de endereço com o site já aberto
  if (!sessao || $("tela-app").hidden) return;
  const l = lerLink();
  if (l && (l.area !== atual || location.hash !== linkDe(atual, history.state?.opcoes))) irPara(l.area, l.opcoes);
});
async function copiarLinkTela() {
  const url = location.origin + enderecoDe(atual, history.state?.grd ? history.state.opcoes : {});
  copiar(url, "Link desta tela copiado. Quem abrir (com acesso a esta área) cai direto aqui.", 5000);
}
function registrarPasso(area, opcoes, modo, anterior) {
  if (modo !== "historico") {
    const est = history.state?.grd ? history.state : null, nivel = est?.nivel ?? 0;
    let guardar;
    try { guardar = structuredClone(opcoes || {}); } catch { guardar = {}; }
    const url = enderecoDe(area, guardar);
    try {
      if (modo === "trocar" || !est || area === anterior) history.replaceState({ grd: 1, area, opcoes: guardar, nivel, anterior: est?.anterior ?? null }, "", url);
      else history.pushState({ grd: 1, area, opcoes: guardar, nivel: nivel + 1, anterior }, "", url);
    } catch { /* histórico indisponível: a navegação continua normal */ }
  }
  const b = $("btn-voltar");
  if (b) {
    const est = history.state?.grd ? history.state : null, destino = est?.nivel > 0 && est.anterior ? est.anterior : "Início";
    b.hidden = atual === "Início";
    b.title = `Voltar para ${destino} (Alt+←)`;
  }
}
function voltar() {
  if (history.state?.grd && history.state.nivel > 0) history.back();
  else irPara("Início");
}
addEventListener("popstate", (e) => {
  if (!sessao || $("tela-app").hidden) return;
  const s = e.state?.grd ? e.state : null;
  irPara(s ? s.area : "Início", s?.opcoes || {}, "historico");
});

let manutLida = 0;
// modo: "novo" (clique: novo passo no histórico), "trocar" (substitui o passo atual) ou
// "historico" (veio do Voltar/navegador: o histórico já está no lugar).
function irPara(area, opcoes = {}, modo = "novo") {
  // Confere a manutenção de novo (no máximo a cada minuto) sem atrasar a navegação.
  if (Date.now() - manutLida > 60000) { manutLida = Date.now(); lerManutencao().then(() => { montarNav(); atualizarVolt(); if (atual !== "Início" && !disponivel(atual)) { aviso(motivo(atual)); irPara("Início", {}, "trocar"); } }); }
  const anterior = atual;
  fecharFiltroColuna();
  entradaPendente = Date.now();   // a área que abrir agora anima a entrada (ver "Entrada animada")
  // "Minha conta" (senha e pedidos) é de todo usuário; a área Configurações completa é do Administrador.
  if (area === "Minha conta") {
    if (disponivel("Configurações")) area = "Configurações";
    else { atual = area; pararAuras("area"); $("trilha").textContent = "CENTRO DE CONTROLE  /  MINHA CONTA"; montarNav(); desenharConfiguracoes(opcoes); registrarPasso(area, opcoes, modo, anterior); atualizarVolt(); return; }
  }
  if (area !== "Início" && !disponivel(area)) {
    aviso(motivo(area).replace(/\.?$/, "."));
    // Ao voltar (ou ao reabrir) numa área que deixou de estar disponível, cai no Início.
    if (modo !== "novo") irPara("Início", {}, "trocar");
    return;
  }
  atual = area;
  pararAuras("area");   // efeito elétrico do Volt da tela que está saindo
  $("trilha").textContent = "CENTRO DE CONTROLE  /  " + area.toUpperCase();
  // O grupo da área aberta fica aberto no menu, com a seta para baixo: a hierarquia fica clara.
  const grupoArea = SECOES.find(([, nomes]) => nomes.includes(area))?.[0];
  if (grupoArea && navPref.fechados.includes(grupoArea)) { navPref.fechados = navPref.fechados.filter((s) => s !== grupoArea); gravarNav(); }
  revelarAtivo = true;
  montarNav();
  const c = $("conteudo");
  c.scrollTop = 0;
  c.dataset.tela = "";   // a área que abrir agora mostra o esqueleto enquanto carrega (carregandoArea)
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
  else if (area === "Consolidação") desenharConsolidacao();
  else if (area === "Planejamento") desenharPlanejamento(opcoes);
  else if (area === "Assistente Inteligente") desenharAssistente();
  else if (area === "Automações") desenharAutomacoes();
  else if (area === "Backups") desenharBackups();
  else if (area === "Configurações") desenharConfiguracoes(opcoes);
  // Faixa fora do conteúdo: telas que carregam depois não a apagam.
  let faixa = $("faixa-manut");
  if (!faixa) { faixa = document.createElement("div"); faixa.id = "faixa-manut"; faixa.className = "faixa-manut"; $("conteudo").before(faixa); }
  const mostrar = area !== "Início" && emManutencao(area) && souAdmin();
  faixa.hidden = !mostrar;
  if (mostrar) faixa.textContent = `🔧 ${area} em manutenção${manutencao[area].motivo ? ": " + manutencao[area].motivo : ""} — bloqueada para os demais usuários. Libere em Configurações › Manutenção.`;
  registrarPasso(area, opcoes, modo, anterior);
  atualizarVolt();
}

// ---------------- Entrada animada do conteúdo ----------------
// Como o AnimatedContent (React Bits) pedido: cada bloco da tela sobe 100 px e aparece, um depois do outro
// (0,08 s entre eles), em 0,8 s com desaceleração forte (power3.out). O que está abaixo da dobra anima ao
// passar de 90% da altura da janela (limiar 0,1), uma vez só. Vale ao abrir uma área e na tela de acesso;
// filtros, páginas da tabela e o tutorial não repetem a animação. Com "reduzir movimento" no sistema, nada anima.
const ENTRADA = { distancia: 100, duracao: 800, intervalo: 80, limiar: 0.1, curva: "cubic-bezier(.165,.84,.44,1)", maxFila: 15 };
const GRADES_ENTRADA = ".grade-cartoes,.grade-3,.tiles,.quadro,.manut-grade,.catalogo";
const menosMovimento = matchMedia("(prefers-reduced-motion: reduce)");
let entradaPendente = 0, entradaObs = null;
const entradaAnims = new Set();
function terminarEntrada() {
  entradaObs?.disconnect();
  entradaObs = null;
  for (const a of entradaAnims) a.finish();
  entradaAnims.clear();
  document.querySelectorAll("[data-entrada]").forEach((el) => { el.style.removeProperty("opacity"); delete el.dataset.entrada; });
}
function animarEntrada(alvos) {
  terminarEntrada();
  // Aba em segundo plano (ninguém vendo), "reduzir movimento" ou tutorial aberto: mostra direto.
  if (document.hidden || menosMovimento.matches || document.querySelector(".tour") || !alvos.length || !("IntersectionObserver" in window)) return;
  alvos.forEach((el) => { el.dataset.entrada = ""; el.style.opacity = "0"; });
  const obs = new IntersectionObserver((itens) => {
    itens.filter((i) => i.isIntersecting).map((i) => i.target)
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .forEach((el, i) => {
        obs.unobserve(el);
        const a = el.animate([{ opacity: 0, transform: `translateY(${ENTRADA.distancia}px)` }, { opacity: 1, transform: "none" }],
          { duration: ENTRADA.duracao, delay: Math.min(i, ENTRADA.maxFila) * ENTRADA.intervalo, easing: ENTRADA.curva, fill: "backwards" });
        el.style.removeProperty("opacity");
        delete el.dataset.entrada;
        entradaAnims.add(a);
        a.onfinish = a.oncancel = () => entradaAnims.delete(a);
      });
  }, { rootMargin: `0px 0px -${ENTRADA.limiar * 100}% 0px` });
  entradaObs = obs;
  alvos.forEach((el) => obs.observe(el));
  // Rede de segurança: se o navegador não avisar a tempo, o que já está na tela aparece assim mesmo.
  setTimeout(() => {
    if (obs !== entradaObs) return;
    for (const el of alvos) {
      if (!el.isConnected || !("entrada" in el.dataset)) continue;
      const r = el.getBoundingClientRect();
      if (r.top < innerHeight * (1 - ENTRADA.limiar) && r.bottom > 0) { obs.unobserve(el); el.style.removeProperty("opacity"); delete el.dataset.entrada; }
    }
  }, 2500);
}
// Blocos da tela: filhos diretos da página; grades de cartões, módulos e quadros entram cartão a cartão.
function blocosDeEntrada(pagina) {
  const out = [];
  const visitar = (el) => {
    for (const f of el.children) {
      if (f.matches(GRADES_ENTRADA) || getComputedStyle(f).display === "contents") visitar(f);
      else if (f.getClientRects().length) out.push(f);
    }
  };
  visitar(pagina);
  return out;
}
// A área recém-aberta anima quando termina de desenhar (as que buscam dados desenham depois).
new MutationObserver(() => {
  const pag = $("conteudo").querySelector(":scope > .pagina");
  if (!pag || !entradaPendente || Date.now() - entradaPendente > 20000) return;
  entradaPendente = 0;
  animarEntrada(blocosDeEntrada(pag));
}).observe($("conteudo"), { childList: true });
// O tutorial mede as posições na tela: a entrada termina na hora antes de ele destacar o primeiro passo.
function abrirTutorial(opcoes) {
  // comVolt: o passo do botão do Volt só aparece para quem tem a área Assistente Inteligente (e fora de manutenção).
  iniciarTutorial(irTutorial, { ...opcoes, comVolt: !!sessao && disponivel("Assistente Inteligente") });
  if (document.querySelector(".tour")) terminarEntrada();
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

// Logotipo elétrico (eletrico.js): o chip e os pinos do emblema viram fios de energia. É só enfeite: sem
// WebGL2, ou se o arquivo não carregar, o emblema fica como sempre foi.
const CHIP_EMBLEMA = "M71 44H185A27 27 0 0 1 212 71V185A27 27 0 0 1 185 212H71A27 27 0 0 1 44 185V71A27 27 0 0 1 71 44Z";
function logoEletrico(svg, opcoes = {}) {
  if (!svg || svg.dataset.eletrico) return;
  svg.dataset.eletrico = "1";
  const mascara = {
    largura: 256, altura: 256,
    desenhar(ctx) {
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      const chip = new Path2D(CHIP_EMBLEMA);
      ctx.fill(chip);
      ctx.stroke(chip);
      const pinos = svg.querySelector("g path")?.getAttribute("d");
      if (pinos) ctx.stroke(new Path2D(pinos));
    },
  };
  import("./eletrico.js").then(({ eletrizar }) => eletrizar(svg, mascara, opcoes)).catch((e) => console.warn("Logotipo elétrico:", e));
}

// Abertura animada, igual à do app: 3 s de entrada letra a letra, 3 s parada, 2 s saindo.
const LINHAS_BV =[[["BEM VINDO AO", "greeting"]], [["CENTRO DE CONTROLE", "title"]], [["DE", "connector"], ["GRD", "hero"]], [["CONSAG-UDA", "signature"]]];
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
  setTimeout(() => { bv.hidden = true; $("login-estatico").classList.add("on"); logoEletrico($("login-estatico").querySelector(".emblema-heroi"), { margem: 34 }); }, 8000);
  // Emblema pequeno (34 px): efeito bem mais leve, senão os fios se juntam num borrão de luz.
  logoEletrico(document.querySelector(".login-mast .emblema"), {
    margem: 14, fios: 2, espessura: 0.9, estalo: 0.6, arcos: 0, velocidade: 1.2,
    intensidade: 0.45, brilho: 0.4, cintilar: 0.15, cursorIntensidade: 0.3,
  });
  document.querySelectorAll(".check-l").forEach((l, i) => setTimeout(() => l.classList.add("on"), 400 + 500 * i));
  animarEntrada([...$("form-login").children].filter((el) => el.getClientRects().length));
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
  $("btn-conta").innerHTML = ico("usuario") + '<span class="rot-conta">Conta</span>';   // a engrenagem fica só para Configurações
  $("btn-conta").setAttribute("aria-label", `Conta: ${sessao.usuario} • ${sessao.papel}`);
  $("btn-conta").className = "btn";
  $("btn-conta").title = `${sessao.usuario} • ${sessao.papel}`;
  $("btn-busca").innerHTML = ico("search");
  $("btn-busca").className = "btn";
  $("conta-info").textContent = `${sessao.usuario} • ${sessao.papel}`;
  $("nav-recolher").innerHTML = ico("menu") + '<span class="rot">Navegação</span>';
  $("lateral").classList.toggle("recolhida", navPref.recolhida);
  $("nav-recolher").title = navPref.recolhida ? "Expandir o menu" : "Recolher o menu (só ícones)";
  if (!$("btn-voltar")) {
    const b = document.createElement("button");
    b.id = "btn-voltar"; b.className = "btn voltar"; b.hidden = true;
    b.innerHTML = ico("back") + '<span class="rot-voltar">Voltar</span>';
    b.onclick = voltar;
    $("trilha").before(b);
  }
  if (!$("btn-link")) {   // links diretos: copia o endereço da tela aberta, com os filtros
    const l = document.createElement("button");
    l.id = "btn-link"; l.type = "button"; l.className = "btn btn-link";
    l.title = "Copiar o link desta tela (com os filtros), para mandar no Teams ou no e-mail";
    l.setAttribute("aria-label", "Copiar o link desta tela");
    l.innerHTML = ico("link");
    l.onclick = copiarLinkTela;
    $("trilha").after(l);
  }
  document.title = "GRD | Centro de Controle • V5.6.2 • NUVEM";
  $("btn-tutorial").innerHTML = ico("help") + '<span class="rot-tut">Tutorial</span>';
  desenharCircuito();
  montarVolt();
  // Link direto (#/area?…) vale primeiro; senão, recarregar a página (F5) mantém a área aberta e os passos para voltar.
  const passo = history.state?.grd ? history.state : null, link = lerLink();
  const viaLink = link && !(passo && passo.area === link.area && location.hash === linkDe(passo.area, passo.opcoes));
  if (viaLink && link.area !== "Início" && link.area !== "Minha conta" && !disponivel(link.area)) {
    irPara("Início", {}, "trocar");
    aviso(motivo(link.area).replace(/\.?$/, ".") + " O link recebido não abre para o seu perfil.", 7000);
  } else irPara(viaLink ? link.area : passo ? passo.area : atual, viaLink ? link.opcoes : passo?.opcoes || {}, "trocar");
  iniciarStatus();
  iniciarAlertas();
  conferirNotificacoes();
  abrirDestinoNotif();
  setTimeout(() => abrirTutorial({ automatico: true }), 400);
  setTimeout(apresentarVolt, 2500);
  // Volt baixado em segundo plano, depois que a primeira tela já apareceu (fica pronto para a primeira pergunta).
  if (disponivel("Assistente Inteligente")) setTimeout(() => carregarAssist().catch(() => {}), 3000);
  iniciarInatividade();
  marcarNovidades();
}
// O tutorial troca de área sem empilhar passos no Voltar.
const irTutorial = (area, opcoes) => irPara(area, opcoes, "trocar");

function secao(titulo, sub, acoes = "") {
  return `<div class="secao-topo"><div class="tit"><h2 class="titulo">${titulo}</h2><div class="mudo">${sub}</div></div>${acoes}</div>`;
}
const recarregarBtn = `<button class="btn" data-acao="recarregar">${ico("refresh")}Recarregar</button>`;

// nota: linha opcional embaixo do número (no Início, a variação desde o dia anterior).
function cartao(titulo, icone, cor, valor, extra = "", acao = "", mini = false, nota = "") {
  return `<div class="cartao${acao ? " clic" : ""}${mini ? " mini" : ""}" ${acao ? `data-ir="${esc(acao)}" tabindex="0" role="button"` : ""} title="${acao ? "Clique para abrir os registros relacionados." : ""}">
    <div class="cab" style="--c:${cor}"><span style="color:${cor}">${ico(icone)}</span><span>${titulo}</span></div>
    <div class="val"><span class="num" style="color:${cor}">${valor}</span><span class="extra" style="color:${cor}">${extra}</span></div>${nota}</div>`;
}

function rosca(linhas, modo, campoFiltro = "") {
  const total = linhas.reduce((s, [, v]) => s + v, 0);
  const r = 80, cx = 95, cy = 95, circ = 2 * Math.PI * r;
  let ini = 0;
  const filt = (n, valor) => (campoFiltro ? ` data-filtro="${campoFiltro}|${esc(valor || n)}"` : "");
  const sel = (n, valor) => campoFiltro && filtro[campoFiltro] === (valor || n);
  const arcos = total ? linhas.map(([n, v, c, valor]) => {
    const tam = circ * v / total;
    const a = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" style="stroke:${c}" stroke-width="${sel(n, valor) ? 22 : 18}" stroke-dasharray="${tam} ${circ - tam}" stroke-dashoffset="${-ini}" transform="rotate(-90 ${cx} ${cy})"${filt(n, valor)}><title>${esc(n)}: ${fmt(v)} (${pct(v, total)})${campoFiltro ? " — clique para filtrar" : ""}</title></circle>`;
    ini += tam; return a;
  }).join("") : "";
  const centro = modo === "approved" ? pct(linhas[0][1], total) : fmt(total);
  const rot = modo === "approved" ? "APROVAÇÃO" : modo === "delivery" ? "APROVADOS" : "OCORRÊNCIAS";
  return `<div class="rosca"><svg viewBox="0 0 190 190"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" style="stroke:var(--trilho)" stroke-width="18"/>${arcos}
    <text x="${cx}" y="${cy + 2}" text-anchor="middle" style="fill:var(--text)" font-size="26" font-weight="700">${centro}</text>
    <text x="${cx}" y="${cy + 24}" text-anchor="middle" style="fill:var(--muted)" font-size="10">${rot}</text></svg>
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
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--amber);stop-opacity:.19"/><stop offset="1" style="stop-color:var(--amber);stop-opacity:0"/></linearGradient></defs>
    ${[t, (t + b) / 2, b].map((y) => `<line x1="${l}" x2="${rr}" y1="${y}" y2="${y}" style="stroke:var(--line)" stroke-dasharray="4 4"/>`).join("")}
    ${pts.length > 1 ? `<polygon points="${pts[0][0]},${b} ${linha} ${pts[pts.length - 1][0]},${b}" fill="url(#g)"/><polyline points="${linha}" fill="none" style="stroke:var(--amber)" stroke-width="2"/>` : ""}
    ${pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" style="fill:var(--amber)"><title>${p[2]}: ${fmt(p[3])}</title></circle>`).join("")}
    <text x="${l}" y="${H - 6}" style="fill:var(--muted)" font-size="11">${dados[0][0].slice(0, 10)}</text>
    <text x="${rr}" y="${H - 6}" style="fill:var(--muted)" font-size="11" text-anchor="end">${dados[dados.length - 1][0].slice(0, 10)}</text></svg>`;
}

// ---------------- Início ----------------
// Variação desde o dia anterior. As observações diárias dos Indicadores vêm na própria base publicada e usam as
// mesmas contagens da situação na última GRD; o total consolidado é o da última execução de cada dia.
function anteriorAoDia(lista, dia) {
  for (let i = (lista || []).length - 1; i >= 0; i--) if (lista[i]?.day && lista[i].day < dia) return lista[i];
  return null;
}
// sentido "sobe-ruim": subir é ruim (vermelho) e cair é bom (verde); "neutro": a seta só informa.
function variacao(atual, antes, dia, sentido) {
  if (!dia || antes === null || antes === undefined || !Number.isFinite(Number(antes))) return "";
  const d = Number(atual || 0) - Number(antes), data = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  const dica = `Comparado com ${data} (${fmt(antes)}), o último dia anterior registrado nos Indicadores.`;
  if (!d) return `<div class="var" title="${dica}">= igual a ${data}</div>`;
  const cor = sentido === "sobe-ruim" ? (d > 0 ? " ruim" : " bom") : "";
  return `<div class="var${cor}" title="${dica}">${d > 0 ? "▲" : "▼"} ${fmt(Math.abs(d))} desde ${data}</div>`;
}

// Acesso rápido: módulos marcados com a estrela, por usuário, guardados neste aparelho (como os favoritos do app).
const MAX_FAV = 6;
const chaveFav = () => "grd-web-favoritos:" + (sessao?.usuario || "");
function favoritos() {
  try {
    const v = JSON.parse(localStorage.getItem(chaveFav()) || "[]");
    return Array.isArray(v) ? v.filter((n) => typeof n === "string" && n in AREAS).slice(0, MAX_FAV) : [];
  } catch { return []; }
}
function alternarFavorito(area) {
  let lista = favoritos();
  if (lista.includes(area)) lista = lista.filter((n) => n !== area);
  else if (lista.length >= MAX_FAV) { aviso(`O acesso rápido guarda até ${MAX_FAV} módulos. Tire a estrela de um para incluir outro.`); return; }
  else lista.push(area);
  try { localStorage.setItem(chaveFav(), JSON.stringify(lista)); } catch { aviso("Este navegador não deixou guardar o acesso rápido."); return; }
  desenharInicio();
  document.querySelector(`.fav[data-fav="${CSS.escape(area)}"]`)?.focus();
}

// Base nova: o site confere sozinho (a cada 2 min, com a tela aberta) e pelo botão; carregar fica a critério do
// usuário, para ninguém perder o que está fazendo.
let baseNova = null, baseVerificada = 0, verificandoBase = false;
const hora = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
function estadoBase() {
  if (baseNova) return `<div class="estado nova" id="estado-base" data-tour="inicio-estado">
      <div class="estado-cab">●&nbsp; BASE NOVA DISPONÍVEL</div>
      <span class="mudo">Publicada em ${quandoLocal(baseNova.criada_em)} • a aberta é de ${quandoLocal(pub.criada_em)}</span>
      <button class="btn primario" id="base-atualizar">${ico("refresh")}Atualizar agora</button></div>`;
  return `<div class="estado" id="estado-base" data-tour="inicio-estado">
      <div class="estado-cab">●&nbsp; BASE PUBLICADA<button class="btn-mini" id="base-verificar" title="Verificar agora se há base nova (se houver, ela é carregada)" aria-label="Verificar agora se há base nova">${ico("refresh")}</button></div>
      <span class="mudo">Consolidada em ${quando(base.last_run)}</span>
      <span class="mudo">Publicada em ${quandoLocal(pub.criada_em)}</span>
      <span class="mudo pequeno">${baseVerificada ? `Verificada às ${hora(baseVerificada)} • ` : ""}confere sozinho a cada 2 min</span></div>`;
}
function ligarEstadoBase() {
  const v = $("base-verificar"), a = $("base-atualizar");
  if (v) v.onclick = () => verificarBaseNova(true);
  if (a) a.onclick = atualizarBase;
}
function desenharEstadoBase() {
  const el = $("estado-base"), selo = $("as-base");
  if (el && base && pub) { el.outerHTML = estadoBase(); ligarEstadoBase(); }
  if (selo && base && pub) { selo.outerHTML = seloBaseAs(); ligarSeloBaseAs(); }
  const stVolt = document.querySelector('#volt-painel [data-as="status"]');
  if (stVolt && base && pub) stVolt.innerHTML = voltStatus();
  desenharStatus();
}
// Como Conta › Recarregar base, mas com uma base já aberta: se a nuvem falhar no meio do download, a base aberta
// continua na tela e só aparece um aviso (sessão vencida continua levando ao login, por tokenValido).
async function atualizarBase() {
  try {
    carregando("Baixando a base nova…");
    await baixarBase();
    await Promise.all([lerManutencao(), lerNotebook()]);
    manutLida = Date.now();
    mostrarApp();
    aviso(`✓ Base atualizada: publicada em ${quandoLocal(pub.criada_em)}.`);
    verificarMudancasStatus();
  } catch (e) {
    const motivo = String(e.detalhe || e.message || "").trim().replace(/[.!]?$/, ".");
    if (sessao) aviso(`Não foi possível carregar a base nova agora. ${motivo} A base aberta continua na tela.`);
  } finally {
    carregando("");
  }
}
async function verificarBaseNova(manual = false) {
  if (!sessao || !pub || verificandoBase) return;
  verificandoBase = true;
  $("base-verificar")?.classList.add("girando");
  let ok = false;
  try {
    const r = await api("GET", "/rest/v1/publicacoes?select=pasta,criada_em&order=id.desc&limit=1");
    baseVerificada = Date.now();
    baseNova = r[0] && r[0].pasta !== pub.pasta ? r[0] : null;
    ok = true;
  } catch (e) {
    if (manual) aviso("Não foi possível verificar agora: " + (e.detalhe || e.message));
  } finally {
    verificandoBase = false;
    desenharEstadoBase();
  }
  if (!ok || !manual) return;
  if (baseNova) await atualizarBase();
  else aviso(`Você já está com a base mais recente (publicada em ${quandoLocal(pub.criada_em)}).`);
}

// Barra de status (rodapé, em todas as telas): nuvem (tempo até a resposta chegar), sinal do notebook e a base aberta.
const marcarRede = (ok, ms) => { rede = { ok, ms: ok && ms !== undefined ? Math.round(ms) : null, em: Date.now() }; desenharStatus(); };
function haQuanto(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
}
function desenharStatus() {
  const n = $("st-nuvem"), nb = $("st-notebook"), b = $("st-base");
  if (!n || !nb || !b) return;
  const marcar = (el, cls, txt, dica) => { el.className = "st" + (cls ? " " + cls : ""); el.textContent = txt; el.title = dica; };
  if (!rede) marcar(n, "", "● Nuvem", "Conexão com a nuvem.");
  else if (!rede.ok) marcar(n, "ruim", "● Nuvem: sem conexão", `Sem resposta da nuvem às ${hora(rede.em)}. Confira a internet; o site tenta de novo sozinho.`);
  else marcar(n, "bom", "● Nuvem conectada" + (rede.ms !== null ? ` · ${rede.ms} ms` : ""), `Tempo de resposta da última consulta à nuvem, há ${haQuanto(rede.em)}.`);
  if (!notebook) marcar(nb, "ruim", "● Notebook: sem sinal", "A ponte do notebook não deu sinal. Pedidos ficam na fila e são executados quando ele ligar.");
  else if (notebookOnline()) marcar(nb, "bom", notebook.ocupado ? "● Notebook ligado • ocupado" : "● Notebook ligado",
    `Visto há ${haQuanto(Date.parse(notebook.visto_em))}. ` + (notebook.ocupado ? `Agora: ${notebook.ocupado}. Outros pedidos começam quando terminar.` : "Pedidos são executados em poucos segundos."));
  else marcar(nb, "alerta", "● Notebook sem sinal", `Sem sinal desde ${quandoLocal(notebook.visto_em)}: desligado, suspenso, sem internet ou com a ponte parada. Pedidos ficam na fila por até 2 horas.`);
  b.hidden = !pub;
  if (!pub) return;
  if (baseNova) marcar(b, "st-base alerta", "⬆ Base nova disponível: clique para carregar", `Publicada em ${quandoLocal(baseNova.criada_em)}.`);
  else marcar(b, "st-base", `Base publicada em ${quandoLocal(pub.criada_em)}`, (baseVerificada ? `Verificada às ${hora(baseVerificada)}. ` : "") + "Clique para verificar agora se há base nova.");
  // Data de cada planilha base usada na base aberta (publicações a partir de 18/12/2026 trazem a lista).
  const g = $("st-planilhas"), l = planilhasDaBase();
  if (!g) return;
  g.hidden = !l?.length;
  if (!l?.length) return;
  const chave = l.map((p) => p.fonte + p.modificada + (p.extraida || "")).join("|") + new Date().toDateString();
  if (g.dataset.chave === chave) return;   // redesenha só quando a lista ou o dia mudam
  g.dataset.chave = chave;
  g.replaceChildren(Object.assign(document.createElement("span"), { textContent: "Planilhas:", className: "st-rotulo" }));
  const ordem = (p) => { const i = Object.keys(ROTULO_PLANILHA).indexOf(p.fonte); return i < 0 ? 99 : i; };
  for (const p of [...l].sort((a, b) => ordem(a) - ordem(b))) {
    const el = Object.assign(document.createElement("button"), { type: "button" });
    const rot = ROTULO_PLANILHA[p.fonte] || p.fonte, ref = dataPlanilha(p), det = `${p.fonte} (${p.arquivo}): ${detalhePlanilha(p)}`;
    if (!ref) marcar(el, "st-base alerta", `${rot}: sem data`, `${p.fonte} (${p.arquivo}): o notebook não conseguiu ler a data do arquivo nesta publicação.`);
    else if (ehHoje(ref)) marcar(el, "st-base", `${rot} hoje ${hora(Date.parse(ref))}`, `${det}. Clique para ver todas as planilhas.`);
    else marcar(el, "st-base velha", `${rot} ${dataCurta(ref)}`, `${det}; não é de hoje. Clique para ver todas as planilhas.`);
    el.onclick = () => aviso(textoPlanilhas());
    g.append(el);
  }
}
// Rótulo curto no rodapé, na ordem em que aparecem.
const ROTULO_PLANILHA = { "Consulta Geral SIGEM": "SIGEM", "Consolidação SIGEM": "Consolidação", "Pré-alocação": "Pré-alocação", "Comprovante eGRDT": "eGRDT", "SGP (aprovadores)": "SGP" };
const dataCurta = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");
// A Consulta Geral traz dentro dela a hora em que foi extraída do SIGEM ("Consulta Geral 18/12/2026 08:37:38"),
// que vem na nota da base; ela vale mais que a hora em que o arquivo foi salvo na pasta.
function extracaoSigem() {
  const m = /Consulta Geral (\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})/.exec(base?.consulta?.sigem_note || "");
  return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]).toISOString() : "";
}
const planilhasDaBase = () => (Array.isArray(pub?.resumo?.planilhas)
  ? pub.resumo.planilhas.map((p) => (p.fonte === "Consulta Geral SIGEM" && extracaoSigem() ? { ...p, extraida: extracaoSigem() } : p)) : null);
const dataPlanilha = (p) => p.extraida || p.modificada || "";
const detalhePlanilha = (p) => (p.extraida ? `extraída do SIGEM em ${quandoLocal(p.extraida)}` + (p.modificada ? ` e salva na pasta em ${quandoLocal(p.modificada)}` : "")
  : p.modificada ? `salva na pasta em ${quandoLocal(p.modificada)}` : "data indisponível");
const ehHoje = (iso) => new Date(iso).toDateString() === new Date().toDateString();
function textoPlanilhas() {
  const l = planilhasDaBase();
  if (!l) return "Esta publicação não traz as datas das planilhas (só as publicadas a partir de 18/12/2026).";
  return `Planilhas da base publicada em ${quandoLocal(pub.criada_em)}: ` +
    l.map((p) => `${p.fonte}: ${detalhePlanilha(p)}${dataPlanilha(p) && !ehHoje(dataPlanilha(p)) ? " (não é de hoje)" : ""}`).join(" • ") + ".";
}
let statusIniciado = false, statusChecado = 0;
async function atualizarStatus() {
  if (!sessao || $("tela-app").hidden) return;
  if (document.hidden || Date.now() - statusChecado < 100000) { desenharStatus(); return; }
  statusChecado = Date.now();
  await Promise.all([lerNotebook(), verificarBaseNova()]);
}
function iniciarStatus() {
  desenharStatus();
  if (statusIniciado) return;
  statusIniciado = true;
  statusChecado = Date.now();   // carregar() acabou de ler o notebook e a base
  $("st-base").onclick = () => (baseNova ? atualizarBase() : verificarBaseNova(true));
  setInterval(atualizarStatus, 2 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) atualizarStatus(); });
}

function desenharInicio() {
  const t = base.totals || {}, st = base.status_counts || {};
  const total = t.documents || Object.values(st).reduce((a, b) => a + b, 0);
  const dia = String(base.last_run || "").slice(0, 10), h = extras.indicadores;
  const ob = anteriorAoDia(h?.observations, dia), og = ob?.scopes?.Geral, ex = anteriorAoDia(h?.executions, dia);
  // "Alertas" soma todas as pendências; as operacionais são as não aprovadas na última GRD (gestao.project).
  const operacionais = (st["REPROVADO"] || 0) + (st["EM ANÁLISE"] || 0) + (st["REVISAR"] || 0), tecnicos = (t.pending || 0) - operacionais;
  const divisao = tecnicos >= 0 ? `<div class="var" title="Operacionais: reprovadas, em análise e a revisar na última GRD. Técnicos: disciplina, leitura e validação das fontes.">${fmt(operacionais)} operacionais • ${fmt(tecnicos)} técnicos</div>` : "";
  const favs = favoritos(), rapidos = favs.filter(disponivel);
  const acesso = rapidos.length
    ? `<div class="acesso-rapido"><span class="ar-tit">${ico("estrela")}Acesso rápido</span>${rapidos.map((n) => `<button class="ar-item" data-area="${esc(n)}" title="${esc(n)}: ${esc(DESCRICAO[n] || "")}">${ico(AREAS[n])}<span>${esc(n)}</span></button>`).join("")}</div>`
    : `<div class="acesso-rapido vazio">${ico("estrela")}<span>Clique na estrela de um módulo para fixá-lo aqui, no acesso rápido.</span></div>`;
  const grupos = GRUPOS_INICIO.map(([g, nomes], i) => `<section class="grupo ${i ? "gestao" : "op"}"><div class="grupo-tit">${g}</div><div class="tiles">${nomes.map((n) => {
    const ok = disponivel(n), fav = favs.includes(n);
    const estrela = ok ? `<button class="fav${fav ? " on" : ""}" data-fav="${n}" aria-pressed="${fav}" title="${fav ? "Tirar do acesso rápido" : "Fixar no acesso rápido"}" aria-label="${fav ? `Tirar ${n} do acesso rápido` : `Fixar ${n} no acesso rápido`}">${ico("estrela")}</button>` : "";
    return `<div class="tile-caixa"><button class="tile${ok ? "" : " off"}${fav ? " favorito" : ""}" data-area="${n}" title="${ok ? `${n}: ${DESCRICAO[n] || ""}` : motivo(n)}">${ico(AREAS[n])}<span class="txt"><span class="tile-nome">${n}</span><span class="tile-sub">${DESCRICAO[n] || ""}</span></span></button>${estrela}</div>`;
  }).join("")}</div></section>`).join("");
  $("conteudo").innerHTML = `<div class="pagina inicio">
    <div class="superficie inicio-topo">
      <div class="inicio-tit"><h2 class="titulo">Central de acesso</h2>
        <div class="mudo">Controle da qualidade • Elétrica, Instrumentação e Telecom &nbsp;|&nbsp; Sessão: ${esc(sessao.usuario)} • ${esc(sessao.papel)} • acesso pela nuvem (web)</div>
        ${acesso}</div>
      ${estadoBase()}
    </div>
    <div class="grade-cartoes" data-tour="inicio-cartoes">
      ${cartao("Registros consolidados", "database", COR.amber, fmt(t.consolidated), "", "Central de consulta", false, variacao(t.consolidated, ex?.consolidated, ex?.day, "neutro"))}
      ${cartao("Reprovadas na última GRD", "cross", COR.red, fmt(st["REPROVADO"]), pct(st["REPROVADO"] || 0, total), "Pendências|Reprovação atual", false, variacao(st["REPROVADO"], og?.denied, ob?.day, "sobe-ruim"))}
      ${cartao("Em análise na última GRD", "history", COR.gold, fmt(st["EM ANÁLISE"]), pct(st["EM ANÁLISE"] || 0, total), "Pendências|Em análise atual", false, variacao(st["EM ANÁLISE"], og?.analysis, ob?.day, "neutro"))}
      ${cartao("Alertas", "alert", COR.gold, fmt(t.pending), "", "Pendências|Todas", false, divisao)}
    </div>
    <div class="superficie modulos" data-tour="inicio-modulos"><div class="linha"><h3 class="sec">Módulos do sistema</h3><span class="esp"></span><span class="mudo">${Object.keys(AREAS).filter(permitido).length} de ${Object.keys(AREAS).length} áreas no seu perfil • ${Object.keys(AREAS).filter(disponivel).length} na versão web</span></div>${grupos}</div>
  </div>`;
  ligarConteudo();
  ligarEstadoBase();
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

// ---------- Mesmas regras do app (identidade.py, consulta.py, sigem_complementos.py) ----------
// Taxonomia sem revisão + REV efetiva (identidade.split_revision): o sufixo igual à REV sai; com a
// REV preenchida e a taxonomia terminando em outra revisão válida (_A com REV 0), vale a taxonomia.
const SUFIXO_REV = /^(?:[0-9]{1,2}|[A-Z]{1,2})$/;
function separarRevisao(tax, rev) {
  tax = String(tax ?? "").trim(); rev = String(rev ?? "").trim().toUpperCase();
  const up = tax.toUpperCase();
  if (rev && up.endsWith("_" + rev) && up.length > rev.length + 1) return [tax.slice(0, -rev.length - 1), rev];
  if (rev) {
    const i = up.lastIndexOf("_"), suf = up.slice(i + 1);
    if (i > 0 && suf !== rev && SUFIXO_REV.test(suf)) return [tax.slice(0, i), suf];
  }
  return [tax, rev];
}
const chaveRevisao = (r) => { const [b, v] = separarRevisao(r.raw[0], r.raw[1]); return [b.toUpperCase(), v]; };
// Ordem natural dentro de cada família de revisão (0, 2, 10; A, B, AA) — consulta.revision_order.
function ordemRevisao(rev) {
  rev = String(rev).trim().toUpperCase();
  if (/^[0-9]{1,20}$/.test(rev)) return ["N", Number(rev)];
  if (/^[A-Z]{1,8}$/.test(rev)) { let n = 0; for (const ch of rev) n = n * 26 + ch.charCodeAt(0) - 64; return ["L", n]; }
  return ["?", 0];
}
// "Somente última revisão" e "Último envio": calculados uma vez por base, sobre todos os registros,
// antes dos demais filtros (consulta._compute_latest_revision_selection / _compute_latest_send_selection).
const selecoesCache = new WeakMap();
function selecoesDaBase(recs) {
  let s = selecoesCache.get(recs);
  if (s) return s;
  const grdNum = (r) => { const g = chaveGrd(r.raw[2]); return /^[0-9]+$/.test(g) ? Number(g) : null; };
  const grupos = new Map();
  for (const r of recs) {
    const [b, v] = chaveRevisao(r);
    let g = grupos.get(b);
    if (!g) grupos.set(b, (g = new Map()));
    if (!g.has(v)) g.set(v, []);
    g.get(v).push(r);
  }
  const ultRev = new Set(), ambiguas = new Set(), ultEnvio = new Set();
  for (const [b, revs] of grupos) {
    // Última revisão: maior REV de cada família; séries diferentes ou empates → maior GRD, se inequívoca.
    const familias = new Map();
    for (const v of revs.keys()) { const [f, n] = ordemRevisao(v); if (!familias.has(f)) familias.set(f, []); familias.get(f).push([n, v]); }
    let cand = [];
    for (const rs of familias.values()) { const m = Math.max(...rs.map((x) => x[0])); cand.push(...rs.filter((x) => x[0] === m).map((x) => x[1])); }
    if (cand.length > 1) {
      const ult = new Map(cand.map((v) => { const gs = revs.get(v).map(grdNum); return [v, gs.length && gs.every((n) => n !== null) ? Math.max(...gs) : null]; }));
      if ([...ult.values()].every((n) => n !== null)) { const m = Math.max(...ult.values()); cand = cand.filter((v) => ult.get(v) === m); }
      if (cand.length > 1) ambiguas.add(b);
    }
    for (const v of cand) for (const r of revs.get(v)) ultRev.add(r);
    // Último envio: a GRD de maior número da taxonomia, mesmo com REV menor; todas as ocorrências dela.
    const todos = [...revs.values()].flat(), nums = todos.filter((r) => grdNum(r) !== null);
    if (nums.length) { const m = Math.max(...nums.map(grdNum)); for (const r of nums) if (grdNum(r) === m) ultEnvio.add(r); }
    else for (const r of todos) ultEnvio.add(r);
  }
  s = { ultRev, ambiguas, ultEnvio };
  selecoesCache.set(recs, s);
  return s;
}

// Evidências complementares (sigem_complementos.Complement): as colunas que o app mostra depois do
// Status SGP, mais a data do último comprovante eGRDT ao lado da pré-alocação. A de recusa só traz
// texto quando o status exibido é recusado (columns_for).
const CAB_COMPLEMENTOS = ["Pré-alocação", "Data do último eGRDT", "eGRDT / comprovante", "Comentário de recusa SIGEM"];
const ROT_COMPLEMENTOS = ["Pré-alocação", "Comprovante eGRDT", "Consolidação SIGEM"];
const SEM_FONTE = "Fonte não configurada";
const chaveCabeca = (v) => String(v ?? "").trim().normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]/g, "");
const RECUSAS = new Set(["RECUSADO", "RECUSADA", "REPROVADO", "REPROVADA"]);
const recusado = (status) => RECUSAS.has(chaveCabeca(status));
// Data do último comprovante eGRDT desta taxonomia + REV (a mesma chave da coluna eGRDT): a maior data
// de emissão das linhas do comprovante, que sigem_complementos.eg_info grava como "| emissão dd/mm/aaaa".
const RE_EMISSAO = /\| emissão (\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}):(\d{2}))?/g;
function dataUltimoEgrdt(r) {
  let data = "", chave = "";
  for (const m of String(r.extra?.egrdt?.detail ?? "").matchAll(RE_EMISSAO)) {
    const k = m[3] + m[2] + m[1] + (m[4] ?? "00") + (m[5] ?? "00") + (m[6] ?? "00");
    if (k > chave) { chave = k; data = m[0].slice("| emissão ".length); }
  }
  return data;
}
const complementos = (r, status) => [r.extra?.pre?.text ?? SEM_FONTE, dataUltimoEgrdt(r), r.extra?.egrdt?.text ?? SEM_FONTE, recusado(status) ? (r.extra?.refusal?.text ?? "") : ""];
const celulasComplemento = (r, status) => complementos(r, status).map((v) => [v]);
// Envio SIGEM: o comentário de recusa aparece quando ESTA REV está recusada no SIGEM, ou quando o
// documento está recusado na última postagem (de outra REV: o texto publicado vem com "REV x:" na frente).
const statusRecusaEnvio = (d) => (recusado(d.sigem_status) ? d.sigem_status : recusado(d.record.sigem) ? d.record.sigem : "");
// Coluna que vai só no arquivo exportado (como no app): o comentário da planilha de conferência.
function detalheComplementos(r, status) {
  const x = r.extra || {};
  return (recusado(status) ? "" : "Histórico complementar (não é comentário de recusa atual).\n")
    + [x.pre, x.egrdt, x.refusal].map((e, i) => `${ROT_COMPLEMENTOS[i]}: ${e?.detail ?? SEM_FONTE}`).join("\n");
}

// Última REV postada: a REV da última linha do documento na Consulta SIGEM importada — a mesma linha
// de onde vem o Status SIGEM (gestao.Management.sigem_last: taxonomia sem REV → [linha, REV, status]).
function sigemUltima(r) {
  const e = base?.sigem_last?.[chaveRevisao(r)[0]];
  return Array.isArray(e) ? { linha: e[0], rev: String(e[1] ?? "").trim(), status: e[2] ?? "" } : null;
}
const revPostada = (r) => { const e = sigemUltima(r); return e ? e.rev || "(sem REV)" : ""; };
const textoRevPostada = (r) => { const e = sigemUltima(r); return e ? `Última REV postada: ${e.rev || "sem REV"} (linha ${e.linha ?? "—"} da Consulta SIGEM)` : "Última REV postada: documento não localizado na Consulta SIGEM"; };

// Arquivo de origem de cada ocorrência (a conferência no OneDrive do notebook).
const caminhoFonte = (r) => String(r?.raw?.[8] ?? "");
const nomeArquivo = (c) => String(c).split(/[\\/]/).pop();
function fonteExibida(r) {
  const c = caminhoFonte(r), raiz = String(base?.consulta?.root ?? "").replace(/[\\/]+$/, "");
  if (!c) return "—";
  return raiz && c.toLowerCase().startsWith(raiz.toLowerCase() + "\\") ? raiz.split(/[\\/]/).pop() + "\\" + c.slice(raiz.length + 1) : c;
}
// O navegador não abre pastas do computador. "Pasta original" copia o caminho trocando o usuário
// de quem consolidou por %USERPROFILE%: no Windows (tecla Windows + R) abre a mesma pasta do OneDrive
// em qualquer computador que sincroniza a biblioteca.
const pastaNoComputador = (c) => String(c).replace(/[\\/][^\\/]*$/, "").replace(/^[A-Za-z]:\\Users\\[^\\]+/i, "%USERPROFILE%");
function abrirPastaOriginal(r) {
  if (!sessao || sessao.papel === "Visualizador") { aviso("Abertura de pastas não está habilitada no perfil Visualizador."); return; }
  const c = caminhoFonte(r);
  if (!c) { aviso("Ocorrência sem arquivo de origem registrado."); return; }
  copiar(pastaNoComputador(c), "Caminho da pasta copiado. No Windows: tecla Windows + R, cole (Ctrl+V) e Enter. Abre se a pasta do OneDrive estiver sincronizada neste computador.", 9000);
}

// Situação atual por taxonomia (operacional.current_documents): maior GRD numérica de cada taxonomia.
let atualPorBase = null;
function situacaoAtual() {
  if (!atualPorBase) atualPorBase = situacaoDe(base.consulta.records);
  return atualPorBase;
}
// Mesma regra para qualquer lista de registros (também a de uma publicação anterior, nas mudanças de status).
function situacaoDe(records) {
  const grupos = new Map();
  for (const r of records) { const k = baseDe(r); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); }
  const mapa = new Map();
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
    const r0 = sel[0];
    mapa.set(k, { balde, estado, pasta: disc === "ELÉTRICA" || disc === "INSTRUMENTAÇÃO" ? disc : "Outras / múltiplas", disc,
      grd: [...new Set(sel.map((r) => padGrd(chaveGrd(r.raw[2]))))].join(", "), rev: String(r0.raw[1] ?? ""), tax: r0.raw[0], tag: r0.tag || "",
      comentario: [...new Set(sel.map((r) => String(r.raw[5] ?? "").trim()).filter(Boolean))].join(" | ") });
  }
  return mapa;
}

// ---------- Mudanças de status (base atual x uma publicação anterior; a nuvem guarda as 10 últimas) ----------
// "Visto": a última publicação que este usuário viu na aba Mudanças de status (guardado neste aparelho).
// Ao carregar uma base nova, compara com ela e avisa quantos documentos mudaram de status desde então.
const TIPOS_MUDANCA = ["Mudou de status", "Nova GRD, mesmo status", "Novo na base", "Saiu da base"];
const chaveVistoStatus = () => "grd-web-status-visto:" + (sessao?.usuario || "");
const lerVistoStatus = () => { try { return localStorage.getItem(chaveVistoStatus()) || ""; } catch { return ""; } };
const gravarVistoStatus = (pasta) => { try { localStorage.setItem(chaveVistoStatus(), pasta); } catch { /* sem armazenamento */ } };
let mudStatus = { estado: "nada", contra: null, itens: [], nota: "" };
const situacoesAntigas = new Map();   // pasta -> situação (guarda no máximo 2 publicações na memória)
async function listarPublicacoes() {
  const l = await api("GET", "/rest/v1/publicacoes?select=pasta,protocolo,criada_em&order=id.desc&limit=10");
  return (Array.isArray(l) ? l : []).filter((p) => /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/.test(p.pasta) && p.protocolo === CONFIG.protocolo);
}
async function situacaoDaPublicacao(pasta) {
  if (pasta === pub?.pasta) return situacaoAtual();
  if (situacoesAntigas.has(pasta)) return situacoesAntigas.get(pasta);
  const token = await tokenValido();
  const r = await http("GET", `/storage/v1/object/authenticated/publicacoes/${pasta}/base.json.gz`, { token, bruto: true });
  const tupla = decodificar(JSON.parse(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).text()));
  if (!Array.isArray(tupla) || !tupla[0]?.consulta?.records) throw new Error("Publicação anterior em formato inesperado.");
  const s = situacaoDe(tupla[0].consulta.records);
  if (situacoesAntigas.size >= 2) situacoesAntigas.delete(situacoesAntigas.keys().next().value);
  situacoesAntigas.set(pasta, s);
  return s;
}
function compararSituacoes(antiga, nova) {
  const itens = [];
  const item = (tipo, k, a, n) => { const x = n || a; return { tipo, chave: k, de: a ? a.estado : "", para: n ? n.estado : "", grdDe: a ? a.grd : "", grdPara: n ? n.grd : "",
    rev: x.rev, revDe: a ? a.rev : "", tax: x.tax, tag: x.tag, disc: x.disc, pasta: x.pasta, comentario: n ? n.comentario : "" }; };
  for (const [k, n] of nova) {
    const a = antiga.get(k);
    if (!a) itens.push(item("Novo na base", k, null, n));
    else if (a.estado !== n.estado) itens.push(item("Mudou de status", k, a, n));
    else if (a.grd !== n.grd) itens.push(item("Nova GRD, mesmo status", k, a, n));
  }
  for (const [k, a] of antiga) if (!nova.has(k)) itens.push(item("Saiu da base", k, a, null));
  return itens;
}
async function calcularMudancas(contra) {
  const [antiga, nova] = await Promise.all([situacaoDaPublicacao(contra.pasta), Promise.resolve(situacaoAtual())]);
  return compararSituacoes(antiga, nova);
}
// Depois de carregar uma base: avisa (uma vez) quantos documentos mudaram de status desde a última visita.
async function verificarMudancasStatus() {
  if (!sessao || !pub || !permitido("Rastreabilidade")) return;
  const visto = lerVistoStatus();
  if (!visto) { gravarVistoStatus(pub.pasta); return; }   // primeira vez neste aparelho: começa a contar a partir de agora
  if (visto === pub.pasta) { mudStatus = { estado: "nada", contra: null, itens: [], nota: "" }; return; }
  try {
    const pubs = await listarPublicacoes();
    let contra = pubs.find((p) => p.pasta === visto), nota = "";
    if (!contra) { contra = pubs.find((p) => p.pasta !== pub.pasta); nota = "A publicação da sua última visita já saiu da nuvem (ficam as 10 últimas): comparando com a publicação anterior."; }
    if (!contra) return;
    const itens = await calcularMudancas(contra);
    mudStatus = { estado: "novo", contra, itens, nota };
    const n = itens.filter((x) => x.tipo === "Mudou de status").length;
    if (n) avisoMudancas(n);
  } catch { /* sem rede ou publicação anterior indisponível: tenta na próxima base */ }
}
function avisoMudancas(n) {
  const d = document.createElement("div");
  d.className = "aviso aviso-clicavel";
  d.innerHTML = `🔔 <b>${fmt(n)} documento(s) mudaram de status</b> desde a sua última visita. <u>Ver as mudanças</u>`;
  d.title = "Abre Rastreabilidade › Mudanças de status";
  d.onclick = () => { d.remove(); irPara("Rastreabilidade", { aba: "Mudanças de status" }); };
  $("avisos").appendChild(d);
  setTimeout(() => d.remove(), 15000);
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
// Filtros de coluna no cabeçalho, estilo Excel, como no app (qt_tables.FilterHeader / FilterPopup):
// ▾ (ou botão direito) abre a lista de valores com pesquisa, "(Selecionar tudo)", classificar e limpar;
// clicar no título ordena (A → Z, Z → A, ordem original). Só ocultam linhas da exibição e valem por
// tabela (área + colunas) enquanto o site está aberto: nova pesquisa mantém os filtros, como no Excel.
// "Exportar filtro" leva exatamente as linhas visíveis, na ordem da tela.
const VAZIOS = "(Vazios)";
const MAX_VALORES = 3000;
const estadoColunas = new Map();
let filtroAberto = null;
const textoCelula = (v) => String(v ?? "").trim() || VAZIOS;
function colunasDe(cab) {
  const chave = atual + "\u0001" + cab.join("\u0001");
  let e = estadoColunas.get(chave);
  if (!e) estadoColunas.set(chave, (e = { area: atual, filtros: new Map(), ordem: null }));
  return e;
}
// "Limpar filtros" da tela também limpa os filtros e a ordem das colunas (qt_pages.QueryPage.clear).
function limparColunas(area = atual) {
  for (const [k, e] of estadoColunas) if (e.area === area) estadoColunas.delete(k);
}
function passaColunas(est, linha, pular = -1) {
  for (const [c, permitidos] of est.filtros) if (c !== pular && !permitidos.has(linha[c] ?? VAZIOS)) return false;
  return true;
}
// Ordem dos valores (qt_tables.sortable): números pelo valor, datas dd/mm/aaaa pela data, textos em ordem
// natural (sem distinguir maiúsculas e acentos); vazios sempre no fim, como no Excel.
const COLADOR = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
const RE_DATA_BR = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const RE_NUM_BR = /^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?%?$/;
function chaveOrdem(t) {
  if (t === VAZIOS) return [3, 0];
  const m = RE_DATA_BR.exec(t);
  if (m) return [1, m[3] + m[2] + m[1] + (m[4] ?? "00") + (m[5] ?? "00") + (m[6] ?? "00")];
  if (RE_NUM_BR.test(t)) return [0, Number(t.replace(/\./g, "").replace(",", ".").replace("%", ""))];
  return [2, t];
}
function compararOrdem(a, b, desc = false) {
  if (a[0] === 3 || b[0] === 3) return a[0] === b[0] ? 0 : a[0] === 3 ? 1 : -1;
  const r = a[0] !== b[0] ? a[0] - b[0] : a[0] === 2 ? COLADOR.compare(a[1], b[1]) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
  return desc ? -r : r;
}
const ordenarValores = (vs) => vs.map((v) => [v, chaveOrdem(v)]).sort((a, b) => compararOrdem(a[1], b[1])).map((x) => x[0]);

// mais (opcional): colunas que só vão no arquivo exportado, depois das da tela — { cab: [...], valores: (linha) => [...] }.
// Copiar taxonomia: a da linha selecionada, ou todas as linhas visíveis (filtros da barra e das colunas),
// uma por linha, sem repetir — para colar no Excel, no SIGEM ou na Consulta em lote.
// Vale para toda tabela com coluna "Taxonomia…" e para todos os perfis (copiar não é exportar).
const botoesCopiar = `<button class="btn" id="copiar-tax" hidden disabled title="Selecione uma linha da tabela">${ico("copy")}Copiar taxonomia</button>`
  + `<button class="btn" id="copiar-lista" hidden title="Copia as taxonomias de todas as linhas do filtro (inclusive dos filtros de coluna), uma por linha, sem repetir">Copiar taxonomias do filtro</button>`;
function ligarCopiar(cab, celulas, vis) {
  const um = $("copiar-tax"), todos = $("copiar-lista");
  if (!um || !todos) return () => {};
  const col = cab.findIndex((h) => /^taxonomia/i.test(h));
  um.hidden = col < 0; todos.hidden = col < 0;   // na Central de consulta também (o de baixo, junto das ações, continua)
  if (col < 0) return () => {};
  const taxDe = (x) => String(celulas(x)[col]?.[0] ?? "").trim();
  todos.disabled = !vis.length;
  todos.onclick = () => {
    const tx = [...new Set(vis.map(taxDe).filter(Boolean))];
    if (!tx.length) { aviso("Nenhuma taxonomia no filtro."); return; }
    copiar(tx.join("\r\n"), `${fmt(tx.length)} taxonomia(s) copiada(s), uma por linha. Cole no Excel ou na Consulta em lote.`);
  };
  return (x) => {
    const t = x ? taxDe(x) : "";
    um.disabled = !t;
    um.title = t ? "Copia: " + t : "Selecione uma linha da tabela";
    um.onclick = () => t && copiar(t, "Taxonomia copiada: " + t);
  };
}
// ---------------- Ferramentas das tabelas (18/12/2026) ----------------
// "Colunas": esconder/mostrar colunas (guardado por usuário, tela e conjunto de colunas, neste aparelho).
// "Filtros salvos": guarda a tela com os filtros da barra, os filtros de coluna e a ordenação, com um nome,
// para reabrir com um clique (ex.: "Reprovados Instrumentação"). Até 30 por usuário, neste aparelho.
const chaveOcultas = () => "grd-web-colunas:" + (sessao?.usuario || "");
const assinaturaCab = (cab) => atual + "|" + cab.join("|");
function lerOcultasTodas() { try { const v = JSON.parse(localStorage.getItem(chaveOcultas()) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } }
function colunasOcultas(cab) {
  const nomes = lerOcultasTodas()[assinaturaCab(cab)];
  const s = new Set(Array.isArray(nomes) ? cab.map((h, i) => (nomes.includes(h) ? i : -1)).filter((i) => i >= 0) : []);
  return s.size >= cab.length ? new Set() : s;   // nunca todas escondidas
}
function gravarOcultas(cab, ocultas) {
  const todas = lerOcultasTodas(), k = assinaturaCab(cab);
  if (ocultas.size) todas[k] = [...ocultas].map((i) => cab[i]); else delete todas[k];
  try { localStorage.setItem(chaveOcultas(), JSON.stringify(todas)); } catch { aviso("Sem espaço no navegador para guardar a escolha de colunas."); }
}
const chaveSalvos = () => "grd-web-filtros-salvos:" + (sessao?.usuario || "");
function filtrosSalvos() { try { const v = JSON.parse(localStorage.getItem(chaveSalvos()) || "[]"); return Array.isArray(v) ? v.filter((x) => x && x.nome && x.area) : []; } catch { return []; } }
function gravarSalvos(lista) {
  try { localStorage.setItem(chaveSalvos(), JSON.stringify(lista.slice(0, 30))); return true; }
  catch { aviso("Sem espaço no navegador para guardar o filtro. Exclua filtros salvos antigos."); return false; }
}
function estadoDaTela(area = atual) {
  const colunas = [];
  for (const [k, e] of estadoColunas) if (e.area === area && (e.filtros.size || e.ordem))
    colunas.push({ cab: k.split("\u0001").slice(1), filtros: [...e.filtros].map(([c, v]) => [c, [...v]]), ordem: e.ordem });
  let opcoes = {};
  try { opcoes = structuredClone(history.state?.grd && history.state.area === area ? history.state.opcoes || {} : {}); } catch { opcoes = {}; }
  delete opcoes.pagina;
  return { area, opcoes, colunas };
}
function abrirFiltroSalvo(f) {
  limparColunas(f.area);
  for (const c of f.colunas || []) {
    if (!Array.isArray(c.cab)) continue;
    estadoColunas.set(f.area + "\u0001" + c.cab.join("\u0001"), { area: f.area, filtros: new Map((c.filtros || []).map(([col, v]) => [col, new Set(v)])), ordem: c.ordem || null });
  }
  irPara(f.area, f.opcoes || {});
  aviso(`Filtro “${f.nome}” aberto.`, 2500);
}
function painelFerramenta(botao, html) {
  fecharFiltroColuna();
  const el = document.createElement("div");
  el.className = "filtro-col tb-painel"; el.setAttribute("role", "dialog");
  el.innerHTML = html;
  document.body.appendChild(el);
  filtroAberto = { el, botao };
  if (!matchMedia("(max-width: 560px)").matches) {
    const r = botao.getBoundingClientRect(), larg = el.offsetWidth, alt = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(r.right - larg, innerWidth - larg - 8)) + "px";
    el.style.top = Math.max(8, r.bottom + 4 + alt > innerHeight - 8 ? r.top - alt - 4 : r.bottom + 4) + "px";
  }
  return el;
}
function ferramentasTabela(cab, est, ocultas, aoMudar) {
  const pag = $("paginas");
  if (!pag) return;
  let caixa = $("tb-ferramentas");
  if (!caixa) { caixa = document.createElement("span"); caixa.id = "tb-ferramentas"; caixa.className = "tb-ferramentas"; pag.before(caixa); }
  const nSalvos = filtrosSalvos().filter((f) => f.area === atual).length;
  caixa.innerHTML = `<button type="button" class="btn tb-ferr${ocultas.size ? " on" : ""}" id="tb-colunas" title="Escolher as colunas da tabela">${ico("colunas")}Colunas${ocultas.size ? ` <span class="tb-n">${cab.length - ocultas.size}/${cab.length}</span>` : ""}</button>`
    + `<button type="button" class="btn tb-ferr" id="tb-salvos" title="Guardar esta tela com os filtros, ou abrir um filtro guardado">${ico("estrela")}Filtros salvos${nSalvos ? ` <span class="tb-n">${nSalvos}</span>` : ""}</button>`;
  const bc = $("tb-colunas"), bs = $("tb-salvos");
  bc.onclick = () => {
    if (filtroAberto?.botao === bc) { fecharFiltroColuna(); return; }
    const el = painelFerramenta(bc, `<div class="fc-titulo">Colunas da tabela</div><div class="mudo pequeno">Desmarque para esconder. Fica guardado neste aparelho; o Exportar filtro leva só as colunas visíveis.</div>
      <div class="fc-lista">${cab.map((h, i) => `<label class="fc-item"><input type="checkbox" data-c="${i}"${ocultas.has(i) ? "" : " checked"}><span>${esc(h)}</span></label>`).join("")}</div>
      <div class="fc-botoes"><button type="button" class="btn" data-acao="todas">Mostrar todas</button><span class="esp"></span><button type="button" class="btn" data-acao="cancelar">Cancelar</button><button type="button" class="btn primario" data-acao="aplicar">Aplicar</button></div>`);
    const caixas = [...el.querySelectorAll("[data-c]")], ok = el.querySelector('[data-acao="aplicar"]');
    const conferir = () => (ok.disabled = !caixas.some((c) => c.checked));
    caixas.forEach((c) => (c.onchange = conferir));
    el.querySelector('[data-acao="todas"]').onclick = () => { caixas.forEach((c) => (c.checked = true)); conferir(); };
    el.querySelector('[data-acao="cancelar"]').onclick = () => { fecharFiltroColuna(); bc.focus(); };
    ok.onclick = () => { gravarOcultas(cab, new Set(caixas.filter((c) => !c.checked).map((c) => Number(c.dataset.c)))); fecharFiltroColuna(); aoMudar(0); };
  };
  bs.onclick = () => {
    if (filtroAberto?.botao === bs) { fecharFiltroColuna(); return; }
    const desenhar = () => {
      const todos = filtrosSalvos(), daqui = todos.filter((f) => f.area === atual), outros = todos.filter((f) => f.area !== atual && podeAbrir(f.area));
      const item = (f) => `<div class="tb-salvo"><button type="button" class="tb-abrir" data-abrir="${esc(f.id)}" title="Abrir ${esc(f.nome)}"><b>${esc(f.nome)}</b><span class="mudo pequeno">${esc(f.area)}</span></button><button type="button" class="btn mini" data-excluir="${esc(f.id)}" title="Excluir este filtro salvo" aria-label="Excluir ${esc(f.nome)}">✕</button></div>`;
      const el = painelFerramenta(bs, `<div class="fc-titulo">Filtros salvos</div>
        <label class="mudo pequeno">Guardar esta tela como está (filtros da barra, das colunas e a ordem)<input id="tb-nome" maxlength="60" placeholder="Nome, ex.: Reprovados Instrumentação"></label>
        <div class="fc-botoes"><span class="esp"></span><button type="button" class="btn primario" data-acao="salvar">${ico("estrela")}Salvar filtro</button></div>
        <div class="fc-lista tb-lista">${daqui.length ? daqui.map(item).join("") : `<div class="mudo pequeno">Nenhum filtro salvo nesta tela.</div>`}
        ${outros.length ? `<div class="mudo pequeno tb-sep">De outras telas</div>${outros.map(item).join("")}` : ""}</div>`);
      const nome = el.querySelector("#tb-nome");
      const salvar = () => {
        const n = nome.value.trim();
        if (!n) { nome.focus(); aviso("Dê um nome ao filtro."); return; }
        const novo = { id: reqId(), nome: n, ...estadoDaTela(), criado: new Date().toISOString() };
        if (JSON.stringify(novo).length > 200000) { aviso("Filtro grande demais para guardar (muitos valores marcados nos filtros de coluna)."); return; }
        const lista = [novo, ...filtrosSalvos().filter((f) => !(f.area === novo.area && f.nome.toLowerCase() === n.toLowerCase()))];
        if (gravarSalvos(lista)) { aviso(`✓ Filtro “${n}” salvo. Abra em Filtros salvos, nesta ou em qualquer tela.`, 4000); fecharFiltroColuna(); ferramentasTabela(cab, est, ocultas, aoMudar); }
      };
      el.querySelector('[data-acao="salvar"]').onclick = salvar;
      nome.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); salvar(); } });
      el.querySelectorAll("[data-abrir]").forEach((b) => (b.onclick = () => { const f = filtrosSalvos().find((x) => x.id === b.dataset.abrir); fecharFiltroColuna(); if (f) abrirFiltroSalvo(f); }));
      el.querySelectorAll("[data-excluir]").forEach((b) => (b.onclick = () => {
        const f = filtrosSalvos().find((x) => x.id === b.dataset.excluir);
        if (!f || !confirm(`Excluir o filtro salvo “${f.nome}”?`)) return;
        gravarSalvos(filtrosSalvos().filter((x) => x.id !== f.id)); desenhar(); ferramentasTabela(cab, est, ocultas, aoMudar);
      }));
      if (!matchMedia("(pointer: coarse)").matches) nome.focus();
    };
    desenhar();
  };
}
// ---------------- Estados padrão (18/12/2026) ----------------
// Mesmo desenho para "nada encontrado", "carregando" e "não deu certo" em todas as telas.
function estadoVazio(icone, titulo, texto = "", acoes = "", tipo = "") {
  return `<div class="estado${tipo ? " " + tipo : ""}" role="${tipo === "erro" ? "alert" : "status"}"><span class="estado-ico" aria-hidden="true">${ico(icone)}</span>`
    + `<b class="estado-tit">${esc(titulo)}</b>${texto ? `<span class="estado-txt">${texto}</span>` : ""}${acoes ? `<span class="estado-acoes">${acoes}</span>` : ""}</div>`;
}
const estadoTabela = (nLinhas, nFiltrosCol, nCols) => `<tr class="vazio-linha"><td colspan="${Math.max(1, nCols)}">${nFiltrosCol
  ? estadoVazio("filtro", "Nenhuma linha passa nos filtros das colunas", `${fmt(nLinhas)} linha(s) antes desses filtros.`, `<button type="button" class="btn" id="tb-limpar-col">Limpar filtros das colunas</button>`)
  : estadoVazio("search", "Nada encontrado", "Nenhum registro com os filtros desta tela. Confira a pesquisa ou clique em Limpar filtros.")}</td></tr>`;
// Esqueleto da página enquanto a área busca os dados do notebook/nuvem (no lugar da tela cheia de carregamento):
// a pessoa vê onde vai aparecer cada parte e pode trocar de área enquanto isso.
const esqueleto = (texto) => `<div class="pagina esqueleto" aria-busy="true"><div class="sk sk-tit"></div><div class="sk sk-sub"></div>
  <div class="superficie sk-barra">${'<div class="sk sk-campo"></div>'.repeat(4)}</div>
  <div class="sk-msg" role="status">${QUANTUM}<span>${esc(texto)}</span></div>
  <div class="superficie sk-tabela">${'<div class="sk sk-linha"></div>'.repeat(9)}</div></div>`;
// Ao entrar na área: esqueleto. Atualização da tela já aberta (depois de um pedido, "Recarregar"): o aviso de
// carregamento de sempre, sem apagar a tela. Quem chama continua fechando com carregando("") no finally.
function carregandoArea(area, texto) {
  if (atual !== area) return;
  const c = $("conteudo");
  if (c.dataset.tela === area) { carregando(texto); return; }
  c.dataset.tela = area;
  c.innerHTML = esqueleto(texto);
}
function tabela(cab, linhas, celulas, pagina, aoMudar, aoSelecionar, mais = null) {
  fecharFiltroColuna();
  const est = colunasDe(cab);
  // Textos de todas as linhas só quando há filtro, ordem ou lista de valores aberta: sem custo no padrão.
  let textos = null;
  const textosDe = () => textos || (textos = linhas.map((x) => celulas(x).map((c) => textoCelula(c[0]))));
  let vis = linhas;
  if (est.filtros.size || est.ordem) {
    const t = textosDe();
    let idx = [...linhas.keys()];
    if (est.filtros.size) idx = idx.filter((i) => passaColunas(est, t[i]));
    if (est.ordem) {
      const { col, desc } = est.ordem, ch = [];
      for (const i of idx) ch[i] = chaveOrdem(t[i][col] ?? VAZIOS);
      idx.sort((a, b) => compararOrdem(ch[a], ch[b], desc));
    }
    vis = idx.map((i) => linhas[i]);
  }
  const selCopiar = ligarCopiar(cab, celulas, vis);
  const ocultas = colunasOcultas(cab), mostrar = cab.map((_, i) => i).filter((i) => !ocultas.has(i));
  const total = Math.max(1, Math.ceil(vis.length / POR_PAGINA));
  const p = Math.min(pagina, total - 1);
  const fatia = vis.slice(p * POR_PAGINA, (p + 1) * POR_PAGINA);
  const caixa = $("caixa");
  const dica = "Clique para ordenar (A → Z, Z → A, ordem original) • ▾ ou botão direito para filtrar, como no Excel";
  caixa.innerHTML = `<table><thead><tr>${mostrar.map((i) => {
    const h = cab[i], on = est.filtros.has(i), ord = est.ordem?.col === i ? (est.ordem.desc ? "↓" : "↑") : "";
    return `<th class="th-col" data-col="${i}" title="${dica}" tabindex="0" aria-sort="${est.ordem?.col === i ? (est.ordem.desc ? "descending" : "ascending") : "none"}"><span class="th-cab"><span class="th-rot">${esc(h)}</span>${ord ? `<span class="th-ord">${ord}</span>` : ""}`
      + `<button type="button" class="th-filtro${on ? " on" : ""}" title="${on ? "Filtro ativo nesta coluna" : "Filtrar esta coluna"}" aria-label="Filtrar a coluna ${esc(h)}">${on ? "▼" : "▾"}</button></span></th>`;
  }).join("")}</tr></thead><tbody>${fatia.length ? "" : estadoTabela(linhas.length, est.filtros.size, mostrar.length)}${fatia.map((x, i) =>
    `<tr data-i="${i}">${((cs) => mostrar.map((c) => cs[c] || [""]))(celulas(x)).map(([v, st]) => `<td${st ? classeStatus(v) : ""} title="${esc(v)}">${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  caixa.querySelectorAll("th.th-col").forEach((th) => {
    const c = Number(th.dataset.col), botao = th.querySelector(".th-filtro");
    const abrir = () => abrirFiltroColuna(botao, c, cab, est, textosDe, aoMudar);
    botao.onclick = (e) => { e.stopPropagation(); if (filtroAberto?.botao === botao) fecharFiltroColuna(); else abrir(); };
    th.oncontextmenu = (e) => { e.preventDefault(); abrir(); };
    th.onclick = () => {
      const o = est.ordem;
      est.ordem = o?.col !== c ? { col: c, desc: false } : !o.desc ? { col: c, desc: true } : null;
      aoMudar(0);
    };
    // Teclado: Enter/Espaço no cabeçalho ordena; Shift+F10 / tecla de menu abre o filtro da coluna.
    th.onkeydown = (e) => {
      if (e.target !== th) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); th.onclick(); }
      else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); abrir(); }
    };
  });
  const limparCol = $("tb-limpar-col");
  if (limparCol) limparCol.onclick = () => { est.filtros.clear(); aoMudar(0); };
  // Teclado nas linhas: Tab entra na tabela, setas andam, Enter/Espaço seleciona (como o clique).
  const trs = [...caixa.querySelectorAll("tbody tr[data-i]")];
  trs.forEach((tr, k) => (tr.tabIndex = k ? -1 : 0));
  caixa.onkeydown = (e) => {
    const tr = e.target.closest?.("tbody tr[data-i]");
    if (!tr || e.target !== tr) return;
    const k = trs.indexOf(tr), ir = { ArrowDown: k + 1, ArrowUp: k - 1, Home: 0, End: trs.length - 1, PageDown: k + 15, PageUp: k - 15 }[e.key];
    if (ir !== undefined) {
      e.preventDefault();
      const nova = trs[Math.max(0, Math.min(trs.length - 1, ir))];
      tr.tabIndex = -1; nova.tabIndex = 0; nova.focus();
    } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tr.click(); }
  };
  caixa.querySelectorAll("tbody tr[data-i]").forEach((tr) => (tr.onclick = () => {
    caixa.querySelectorAll("tr.sel").forEach((x) => x.classList.remove("sel"));
    tr.classList.add("sel");
    selCopiar(fatia[Number(tr.dataset.i)]);
    aoSelecionar(fatia[Number(tr.dataset.i)]);
  }));
  $("paginas").innerHTML = (total > 1 ? `<button class="btn" ${p === 0 ? "disabled" : ""} data-p="${p - 1}">Anterior</button><span class="mudo">Página ${p + 1} de ${total}</span><button class="btn" ${p >= total - 1 ? "disabled" : ""} data-p="${p + 1}">Próxima</button>` : "")
    + (vis.length > TAMANHOS_PAGINA[0] ? `<label class="por-pagina" title="Linhas por página (vale para todas as tabelas neste aparelho)"><select id="por-pagina" aria-label="Linhas por página">${TAMANHOS_PAGINA.map((n) => `<option value="${n}"${n === POR_PAGINA ? " selected" : ""}>${n} por página</option>`).join("")}</select></label>` : "");
  $("paginas").querySelectorAll("button").forEach((b) => (b.onclick = () => aoMudar(Number(b.dataset.p))));
  if ($("por-pagina")) $("por-pagina").onchange = (e) => {
    const primeira = p * POR_PAGINA;   // continua mostrando a mesma linha do topo
    POR_PAGINA = Number(e.target.value);
    try { localStorage.setItem("grd-web-por-pagina", String(POR_PAGINA)); } catch { /* só nesta sessão */ }
    aoMudar(Math.floor(primeira / POR_PAGINA));
  };
  ferramentasTabela(cab, est, ocultas, aoMudar);
  infoColunas(est, vis.length, linhas.length, aoMudar);
  const exp = $("exportar");
  if (exp) {
    exp.hidden = !podeExportar();
    exp.disabled = !vis.length;
    // Colunas só do Excel (ex.: Comentário): entram logo depois de mais.depois (padrão do usuário,
    // 17/12/2026: Comentário depois de "Status atual"); sem essa coluna na tela, vão para o fim.
    // Colunas escondidas na tela (botão Colunas) também ficam fora do arquivo: exporta o que se vê.
    const cabV = mostrar.map((i) => cab[i]), valV = (x) => { const cs = celulas(x); return mostrar.map((i) => (cs[i] || [""])[0]); };
    const pos = mais ? (mais.depois && cabV.includes(mais.depois) ? cabV.indexOf(mais.depois) + 1 : cabV.length) : cabV.length;
    const juntar = (a, b) => [...a.slice(0, pos), ...b, ...a.slice(pos)];
    exp.onclick = () => exportarExcel(exp.dataset.nome || "GRD", mais ? juntar(cabV, mais.cab) : cabV, vis,
      mais ? (x) => juntar(valV(x), mais.valores(x)) : valV, descreverFiltros(cab, est, ocultas));
  }
  selCopiar(null);
  aoSelecionar(null);
}
// Aba FILTROS do "Exportar filtro": resumo da tela, filtros da barra, filtros de coluna e ordenação.
function descreverFiltros(cab, est, ocultas = new Set()) {
  const out = [];
  const resumo = $("contagem")?.textContent.trim();
  if (resumo) out.push(["Resumo da tela", resumo]);
  out.push(...filtrosDaTela());
  for (const [c, vs] of [...est.filtros].sort((a, b) => a[0] - b[0])) {
    const lista = [...vs].join(", ");
    out.push(["Filtro de coluna: " + cab[c], lista.length > 30000 ? lista.slice(0, 30000) + ` … (${fmt(vs.size)} valores)` : lista]);
  }
  if (est.ordem) out.push(["Ordenação", `${cab[est.ordem.col]} (${est.ordem.desc ? "Z → A" : "A → Z"})`]);
  if (ocultas.size) out.push(["Colunas escondidas na tela (fora deste arquivo)", [...ocultas].map((i) => cab[i]).join(", ")]);
  return out;
}
// Ao lado da contagem da tela: quantas linhas o filtro de coluna deixa visíveis e o botão para limpar.
function infoColunas(est, visiveis, total, aoMudar) {
  const ct = $("contagem");
  if (!ct) return;
  let info = $("contagem-col");
  if (!info) { info = document.createElement("span"); info.id = "contagem-col"; info.className = "contagem-col"; ct.after(info); }
  info.hidden = !est.filtros.size;
  info.innerHTML = est.filtros.size ? `• Filtro de coluna: <b>${fmt(visiveis)}</b> de ${fmt(total)}<button type="button" class="btn mini" id="limpar-colunas">Limpar filtros de coluna</button>` : "";
  if (est.filtros.size) $("limpar-colunas").onclick = () => { est.filtros.clear(); aoMudar(0); };
}

// Lista de valores de uma coluna (qt_tables.FilterPopup), com os valores das linhas que passam
// pelos DEMAIS filtros, como no Excel.
function fecharFiltroColuna() {
  if (!filtroAberto) return;
  filtroAberto.el.remove();
  filtroAberto = null;
}
document.addEventListener("pointerdown", (e) => {
  if (filtroAberto && !filtroAberto.el.contains(e.target) && !e.target.closest?.(".th-filtro, .tb-ferr")) fecharFiltroColuna();
}, true);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !filtroAberto) return;
  e.preventDefault();   // o Esc fecha só o filtro (não o balão do Volt junto)
  const b = filtroAberto.botao;
  fecharFiltroColuna(); b?.focus();
});
function abrirFiltroColuna(botao, col, cab, est, textosDe, aoMudar) {
  fecharFiltroColuna();
  const vistos = new Set();
  for (const linha of textosDe()) if (passaColunas(est, linha, col)) vistos.add(linha[col] ?? VAZIOS);
  const valores = ordenarValores([...vistos]), dobrados = valores.map(dobrar);
  const filtroAtual = est.filtros.get(col);
  const marcado = new Map(valores.map((v) => [v, !filtroAtual || filtroAtual.has(v)]));
  const el = document.createElement("div");
  el.className = "filtro-col";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Filtro da coluna " + cab[col]);
  el.innerHTML = `<div class="fc-titulo">${esc(cab[col])}</div>
    <div class="fc-ordem"><button type="button" class="btn" data-ordem="asc">Classificar A → Z</button><button type="button" class="btn" data-ordem="desc">Z → A</button></div>
    <input type="search" class="fc-busca" placeholder="Pesquisar valores" aria-label="Pesquisar valores">
    <label class="fc-tudo"><input type="checkbox">(Selecionar tudo)</label>
    <div class="fc-lista"></div>
    <div class="fc-nota mudo"></div>
    <div class="fc-botoes"><button type="button" class="btn" data-acao="limpar"${filtroAtual ? "" : " disabled"}>Limpar filtro</button><span class="esp"></span><button type="button" class="btn" data-acao="cancelar">Cancelar</button><button type="button" class="btn primario" data-acao="aplicar">Aplicar</button></div>`;
  document.body.appendChild(el);
  filtroAberto = { el, botao };
  const busca = el.querySelector(".fc-busca"), tudo = el.querySelector(".fc-tudo input"), lista = el.querySelector(".fc-lista");
  const nota = el.querySelector(".fc-nota"), ok = el.querySelector('[data-acao="aplicar"]');
  let mostrados = valores;
  const pesquisando = () => !!busca.value.trim();
  const sincronizar = () => {
    const on = mostrados.reduce((n, v) => n + (marcado.get(v) ? 1 : 0), 0);
    tudo.checked = mostrados.length > 0 && on === mostrados.length;
    tudo.indeterminate = on > 0 && on < mostrados.length;
    // Com pesquisa digitada, Aplicar vale só para os valores encontrados (como no Excel).
    ok.disabled = !(pesquisando() ? on : [...marcado.values()].some(Boolean));
  };
  const desenhar = () => {
    const q = dobrar(busca.value.trim());
    mostrados = q ? valores.filter((_, i) => dobrados[i].includes(q)) : valores;
    lista.innerHTML = mostrados.slice(0, MAX_VALORES).map((v, i) => `<label class="fc-item" title="${esc(v)}"><input type="checkbox" data-i="${i}"${marcado.get(v) ? " checked" : ""}><span>${esc(v)}</span></label>`).join("");
    nota.textContent = mostrados.length > MAX_VALORES ? `Mostrando ${fmt(MAX_VALORES)} de ${fmt(mostrados.length)} valores; use a pesquisa.` : `${fmt(mostrados.length)} valor(es)`;
    sincronizar();
  };
  lista.addEventListener("change", (e) => {
    const i = Number(e.target.dataset.i);
    if (Number.isInteger(i)) { marcado.set(mostrados[i], e.target.checked); sincronizar(); }
  });
  tudo.addEventListener("change", () => {
    const v = !mostrados.every((x) => marcado.get(x));
    for (const x of mostrados) marcado.set(x, v);
    lista.querySelectorAll("input").forEach((cb) => (cb.checked = v));
    sincronizar();
  });
  const aplicar = () => {
    const escolhidos = (pesquisando() ? mostrados : valores).filter((v) => marcado.get(v));
    if (!escolhidos.length) return;
    if (escolhidos.length === valores.length) est.filtros.delete(col); else est.filtros.set(col, new Set(escolhidos));
    fecharFiltroColuna(); aoMudar(0);
  };
  let atraso;
  busca.addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(desenhar, 150); });
  busca.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(atraso); desenhar(); aplicar(); } });
  ok.onclick = aplicar;
  el.querySelector('[data-acao="cancelar"]').onclick = () => { fecharFiltroColuna(); botao.focus(); };
  el.querySelector('[data-acao="limpar"]').onclick = () => { est.filtros.delete(col); fecharFiltroColuna(); aoMudar(0); };
  el.querySelectorAll("[data-ordem]").forEach((b) => (b.onclick = () => { est.ordem = { col, desc: b.dataset.ordem === "desc" }; fecharFiltroColuna(); aoMudar(0); }));
  desenhar();
  // Celular: painel no rodapé da tela (CSS). Computador: logo abaixo do ▾, dentro da janela.
  if (!matchMedia("(max-width: 560px)").matches) {
    const r = botao.getBoundingClientRect(), larg = el.offsetWidth, alt = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(r.right - larg, innerWidth - larg - 8)) + "px";
    el.style.top = Math.max(8, r.bottom + 4 + alt > innerHeight - 8 ? innerHeight - alt - 8 : r.bottom + 4) + "px";
  }
  if (!matchMedia("(pointer: coarse)").matches) busca.focus();
}

// Exportação: Excel de verdade (.xlsx), como no app (consulta.export_query): cabeçalho azul-escuro em
// negrito, primeira linha congelada, filtro no cabeçalho, colunas na largura do conteúdo e a aba FILTROS
// com a origem dos dados. Texto continua texto (a GRD 00012 não vira 12), datas viram datas do Excel e
// números, números. O arquivo é montado no próprio navegador, sem biblioteca externa.
// "Exportar filtro" liberado para todos os perfis, inclusive Visualizador (decisão do usuário, 16/12/2026).
// O app instalado continua sem exportação para o Visualizador. A área Exportações segue as permissões de área.
const podeExportar = () => !!sessao;
const NS_PLANILHA = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_RELACAO = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PACOTE = "http://schemas.openxmlformats.org/package/2006/relationships";
const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const XML_INVALIDO = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const xmlTexto = (s) => String(s).replace(XML_INVALIDO, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xmlAtributo = (s) => xmlTexto(s).replace(/"/g, "&quot;");
const colunaExcel = (n) => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
// Datas dd/mm/aaaa ou aaaa-mm-dd (com hora opcional) viram data do Excel: dias desde 30/12/1899.
const RE_DATA_XLSX = /^(?:(\d{2})\/(\d{2})\/(\d{4})|(\d{4})-(\d{2})-(\d{2}))(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
function dataExcel(s) {
  const m = RE_DATA_XLSX.exec(s);
  if (!m) return null;
  const y = Number(m[3] ?? m[4]), mes = Number(m[2] ?? m[5]), dia = Number(m[1] ?? m[6]);
  const hh = Number(m[7] ?? 0), mi = Number(m[8] ?? 0), ss = Number(m[9] ?? 0);
  if (hh > 23 || mi > 59 || ss > 59) return null;
  const t = Date.UTC(y, mes - 1, dia, hh, mi, ss), dt = new Date(t);
  if (t < Date.UTC(1900, 2, 1) || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== dia) return null;
  return { serial: (t - Date.UTC(1899, 11, 30)) / 864e5, estilo: m[9] !== undefined ? 4 : m[7] !== undefined ? 3 : 2 };
}
// Estilos (xl/styles.xml): 0 padrão, 1 cabeçalho, 2 data, 3 data e hora, 4 data e hora com segundos.
const celulaTexto = (ref, s, estilo = 0) => {
  if (s.length > 32767) s = s.slice(0, 32760) + " […]";   // limite de texto de uma célula do Excel
  return `<c r="${ref}"${estilo ? ` s="${estilo}"` : ""} t="inlineStr"><is><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ""}>${xmlTexto(s)}</t></is></c>`;
};
function celulaXlsx(ref, v) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") return Number.isFinite(v) ? `<c r="${ref}"><v>${v}</v></c>` : celulaTexto(ref, String(v));
  if (typeof v === "boolean") return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;   // VERDADEIRO/FALSO, como no app
  const s = String(v), d = dataExcel(s.trim());
  return d ? `<c r="${ref}" s="${d.estilo}"><v>${d.serial}</v></c>` : celulaTexto(ref, s);
}
// Largura pelo conteúdo (primeira linha de cada texto), entre 10 e 65, como as colunas largas do app.
function largurasExcel(cab, matriz) {
  return cab.map((h, j) => {
    let m = Math.min(String(h).length + 5, 30);
    for (let i = 0; i < matriz.length && i < 2000; i++) {
      const v = matriz[i][j];
      if (v === null || v === undefined) continue;
      // Booleano aparece como VERDADEIRO/FALSO no Excel em português; abaixo de 13 o Excel mostra "#####".
      if (typeof v === "boolean") { m = Math.max(m, 13); continue; }
      const s = String(v), q = s.indexOf("\n");
      m = Math.max(m, (q < 0 ? s.length : q) + 2);
    }
    return Math.max(10, Math.min(65, m));
  });
}
// tabela = true: a área vira uma TABELA do Excel (estilo TableStyleMedium2, como o anexo dos e-mails programados),
// com o filtro da própria tabela; o cabeçalho fica com as cores do estilo (s=5: só quebra de linha).
function planilhaXml(cab, matriz, { larguras, filtro = false, congelar = false, selecionada = false, ocultas = [], altura = 34, tabela = false }) {
  const area = "A1:" + colunaExcel(Math.max(1, cab.length) - 1) + (matriz.length + 1);
  const letras = cab.map((_, j) => colunaExcel(j));
  const xml = [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS_PLANILHA}" xmlns:r="${NS_RELACAO}">`,
    `<dimension ref="${area}"/><sheetViews><sheetView workbookViewId="0"${selecionada ? ' tabSelected="1"' : ""}>`,
    congelar ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>` : "",
    `</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`,
    `<cols>${larguras.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"${ocultas.includes(j) ? ' hidden="1"' : ""}/>`).join("")}</cols>`,
    `<sheetData><row r="1" ht="${altura}" customHeight="1">${cab.map((h, j) => celulaTexto(letras[j] + 1, String(h), tabela ? 5 : 1)).join("")}</row>`];
  matriz.forEach((linha, i) => {
    const r = i + 2;
    let s = `<row r="${r}">`;
    for (let j = 0; j < letras.length; j++) s += celulaXlsx(letras[j] + r, linha[j]);
    xml.push(s + "</row>");
  });
  xml.push("</sheetData>", filtro && !tabela ? `<autoFilter ref="${area}"/>` : "",
    `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>`,
    `<ignoredErrors><ignoredError sqref="${area}" numberStoredAsText="1"/></ignoredErrors>`,
    tabela ? `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>` : "", `</worksheet>`);
  return xml.join("");
}
// Parte xl/tables/tableN.xml. Os nomes das colunas precisam ser iguais ao texto do cabeçalho e únicos.
function tabelaXml(id, nome, cab, nLinhas) {
  const ref = "A1:" + colunaExcel(Math.max(1, cab.length) - 1) + (Math.max(1, nLinhas) + 1);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="${NS_PLANILHA}" id="${id}" name="${nome}" displayName="${nome}" ref="${ref}" totalsRowShown="0">`
    + `<autoFilter ref="${ref}"/><tableColumns count="${cab.length}">${cab.map((h, j) => `<tableColumn id="${j + 1}" name="${xmlAtributo(h)}"/>`).join("")}</tableColumns>`
    + `<tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`;
}
// Cabeçalho de tabela: uma linha só, sem vazio e sem repetir (o Excel compara sem diferenciar maiúsculas).
function cabecalhoTabela(cab) {
  const vistos = new Set();
  return cab.map((h, j) => {
    const base = String(h ?? "").replace(XML_INVALIDO, "").replace(/\s+/g, " ").trim().slice(0, 250) || `Coluna ${j + 1}`;
    let n = base, k = 2;
    while (vistos.has(n.toLowerCase())) n = `${base} (${k++})`;
    vistos.add(n.toLowerCase());
    return n;
  });
}
const ESTILOS_XLSX = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${NS_PLANILHA}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy hh:mm:ss"/></numFmts>`
  + `<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts>`
  + `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF132C40"/><bgColor indexed="64"/></patternFill></fill></fills>`
  + `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>`
  + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
  + `<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
  + `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`
  + `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
  + `<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs>`
  + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`;
// Pacote .xlsx = ZIP com as partes XML. Comprime com o deflate do navegador; sem ele, guarda sem compressão.
const TABELA_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABELA_CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function deflate(b) {
  if (typeof CompressionStream === "undefined") return null;
  try { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()); }
  catch { return null; }
}
async function zipar(partes) {
  const enc = new TextEncoder(), agora = new Date(), blocos = [], central = [];
  const hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1);
  const data = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate();
  let pos = 0;
  for (const [nome, texto] of partes) {
    const n = enc.encode(nome), dados = enc.encode(texto), crc = crc32(dados), z = await deflate(dados);
    const metodo = z && z.length < dados.length ? 8 : 0, corpo = metodo ? z : dados;
    const cab = (assinatura, tam) => { const v = new DataView(new ArrayBuffer(tam)); v.setUint32(0, assinatura, true); return v; };
    const l = cab(0x04034b50, 30);
    [[4, 20], [6, 0x0800], [8, metodo], [10, hora], [12, data], [26, n.length]].forEach(([o, x]) => l.setUint16(o, x, true));
    [[14, crc], [18, corpo.length], [22, dados.length]].forEach(([o, x]) => l.setUint32(o, x, true));
    blocos.push(new Uint8Array(l.buffer), n, corpo);
    const c = cab(0x02014b50, 46);
    [[4, 20], [6, 20], [8, 0x0800], [10, metodo], [12, hora], [14, data], [28, n.length]].forEach(([o, x]) => c.setUint16(o, x, true));
    [[16, crc], [20, corpo.length], [24, dados.length], [42, pos]].forEach(([o, x]) => c.setUint32(o, x, true));
    central.push(new Uint8Array(c.buffer), n);
    pos += 30 + n.length + corpo.length;
  }
  const tamCentral = central.reduce((s, p) => s + p.length, 0), fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, partes.length, true); fim.setUint16(10, partes.length, true);
  fim.setUint32(12, tamCentral, true); fim.setUint32(16, pos, true);
  return new Blob([...blocos, ...central, new Uint8Array(fim.buffer)], { type: TIPO_XLSX });
}
// abas: [{ nome, xml, filtro?: "$A$1:..." (autofiltro), tabela?: { cab, linhas } (aba gerada com planilhaXml(..., {tabela: true})) }]
async function montarXlsx(abas) {
  const cabXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
  const iso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const tipoPlanilha = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
  // Tabelas: tbGRD na primeira, tbGRD2, tbGRD3… nas seguintes (nome único no arquivo, como pede o Excel).
  let nt = 0;
  const tabelas = abas.map((a, i) => (a.tabela ? { aba: i, id: ++nt, nome: nt === 1 ? "tbGRD" : "tbGRD" + nt, ...a.tabela } : null)).filter(Boolean);
  return zipar([
    ["[Content_Types].xml", cabXml + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
      + abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${tipoPlanilha}"/>`).join("")
      + tabelas.map((t) => `<Override PartName="/xl/tables/table${t.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`).join("")
      + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
      + `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`],
    ["_rels/.rels", cabXml + `<Relationships xmlns="${NS_PACOTE}"><Relationship Id="rId1" Type="${NS_RELACAO}/officeDocument" Target="xl/workbook.xml"/>`
      + `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${NS_RELACAO}/extended-properties" Target="docProps/app.xml"/></Relationships>`],
    ["docProps/core.xml", cabXml + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:creator>GRD | Centro de Controle</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`],
    ["docProps/app.xml", cabXml + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>GRD Centro de Controle</Application></Properties>`],
    ["xl/workbook.xml", cabXml + `<workbook xmlns="${NS_PLANILHA}" xmlns:r="${NS_RELACAO}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>`
      + abas.map((a, i) => `<sheet name="${xmlAtributo(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + `</sheets>`
      + (abas.some((a) => a.filtro) ? `<definedNames>${abas.map((a, i) => a.filtro ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlTexto(a.nome)}'!${a.filtro}</definedName>` : "").join("")}</definedNames>` : "")
      + `</workbook>`],
    ["xl/_rels/workbook.xml.rels", cabXml + `<Relationships xmlns="${NS_PACOTE}">`
      + abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_RELACAO}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
      + `<Relationship Id="rId${abas.length + 1}" Type="${NS_RELACAO}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", ESTILOS_XLSX],
    ...abas.map((a, i) => [`xl/worksheets/sheet${i + 1}.xml`, a.xml]),
    ...tabelas.flatMap((t) => [
      [`xl/worksheets/_rels/sheet${t.aba + 1}.xml.rels`, cabXml + `<Relationships xmlns="${NS_PACOTE}"><Relationship Id="rId1" Type="${NS_RELACAO}/table" Target="../tables/table${t.id}.xml"/></Relationships>`],
      [`xl/tables/table${t.id}.xml`, tabelaXml(t.id, t.nome, t.cab, t.linhas)],
    ]),
  ]);
}
// Aba de dados em tabela (formato do anexo dos e-mails) — usada por todas as exportações.
function abaTabela(nome, cab, matriz, { selecionada = false, ocultas = [], altura = 34 } = {}) {
  const c = cabecalhoTabela(cab);
  return { nome, xml: planilhaXml(c, matriz, { larguras: largurasExcel(c, matriz), congelar: true, selecionada, ocultas, altura, tabela: true }), tabela: { cab: c, linhas: matriz.length } };
}
// Aba FILTRO (Item / Valor), como a do anexo: cabeçalho azul-escuro em negrito.
const abaFiltro = (info, nome = "FILTRO") => ({ nome, xml: planilhaXml(["Item", "Valor"], info, { larguras: [42, 110] }) });
function baixarArquivo(blob, arquivo) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = arquivo;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// Filtros da tela (rótulo e valor de cada campo da barra de filtros), para a aba FILTROS.
function filtrosDaTela() {
  const out = [];
  document.querySelectorAll("#conteudo .filtros label").forEach((l) => {
    const campo = l.querySelector("input, select");
    if (!campo || l.closest("[hidden]")) return;
    const rotulo = [...l.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").replace(/\s+/g, " ").trim();
    if (rotulo) out.push(["Filtro: " + rotulo, campo.type === "checkbox" ? (campo.checked ? "Sim" : "Não") : String(campo.value ?? "").trim() || "(vazio)"]);
  });
  return out;
}
// ===== Formato das exportações (21/12/2026: "quero que quando eu exporto, em qualquer botão, seja o mesmo
// formato, em tabela e que as colunas sejam estruturadas da mesma forma" + "há uma forma de fazer com que eu
// escolha como deve ser exportado?"). Todo botão de exportar abre a janela de escolha:
//   • Igual ao anexo do e-mail — as 18 colunas do anexo dos e-mails programados (planilha_ultimo_envio.py), na
//     mesma ordem e com os mesmos valores do arquivo do app (publicacao.export_discipline);
//   • Anexo + colunas desta tela — as 18 e, no fim, o que a tela tem a mais;
//   • Como está na tela — as colunas e nomes da tela;
//   • modelos salvos pela pessoa (Personalizado → marcar, ordenar e salvar com um nome; ficam neste aparelho).
// O arquivo sai sempre como TABELA do Excel (TableStyleMedium2, cabeçalho congelado) + aba FILTRO (Item/Valor).
// As opções do anexo só aparecem nas exportações de documentos (linhas que são registros da base).
const COLUNAS_ANEXO = ["RIR", "REV", "GRD", "Nota fiscal", "AP", "RP", "Comentário", "Taxonomia sem revisão", "Status última conferência", "Status SIGEM",
  "Disciplina", "Arquivo", "Disciplina da taxonomia", "Validação da disciplina", "Situação da fonte", "Pré-alocação", "eGRDT / comprovante", "Comentário de recusa SIGEM"];
// Colunas de um registro (c.r = registro, c.comp = complementos SIGEM). As 18 do anexo primeiro, depois as do site.
const CATALOGO_REGISTRO = new Map([
  ["RIR", (c) => c.r.raw[0]], ["REV", (c) => c.r.raw[1]], ["GRD", (c) => grdTxt(c.r.raw[2])], ["Nota fiscal", (c) => nfDe(c.r)],
  ["AP", (c) => c.r.raw[3]], ["RP", (c) => c.r.raw[4]], ["Comentário", (c) => c.r.raw[5] ?? ""],
  ["Taxonomia sem revisão", (c) => separarRevisao(c.r.raw[0], c.r.raw[1])[0]], ["Status última conferência", (c) => c.r.latest],
  ["Status SIGEM", (c) => c.r.sigem ?? ""], ["Disciplina", (c) => c.r.raw[7]], ["Arquivo", (c) => fonteExibida(c.r)],
  ["Disciplina da taxonomia", (c) => c.r.raw[10]], ["Validação da disciplina", (c) => c.r.raw[11]], ["Situação da fonte", (c) => c.r.raw[12]],
  ["Pré-alocação", (c) => c.comp[0]], ["eGRDT / comprovante", (c) => c.comp[2]], ["Comentário de recusa SIGEM", (c) => c.comp[3]],
  ["Status desta GRD", (c) => c.r.per_grd], ["TAG / documento", (c) => c.r.tag], ["Última REV postada", (c) => revPostada(c.r)],
  ["Data do último eGRDT", (c) => c.comp[1]], ["Tipo", (c) => (c.r.conflict ? "CONFLITO" : "CONSOLIDADO")], ["Status SGP", (c) => c.r.extra?.sgp?.text ?? ""],
]);
// Colunas da tela que são a mesma informação de uma coluna do registro (com outro nome na tela).
const MESMA_COLUNA = { "Taxonomia completa": "RIR", "Taxonomia": "RIR", "Disciplina pasta": "Disciplina", "Status atual": "Status última conferência",
  "Situação fonte": "Situação da fonte", "Fonte": "Situação da fonte", "Arquivo original": "Arquivo", "TAG": "TAG / documento", "Status da GRD": "Status desta GRD" };
// Colunas que o arquivo do notebook (Elétrica/Instrumentação salvas no OneDrive) não tem: só o site calcula.
const SO_NO_SITE = ["Status desta GRD", "TAG / documento", "Última REV postada", "Data do último eGRDT", "Tipo", "Status SGP"];
// Registro da base por trás de uma linha exportada: o próprio registro ou o .record de um item do Envio SIGEM.
function registroDaLinha(x) {
  if (x && Array.isArray(x.raw) && "latest" in x) return [x, x.sigem];
  if (x && x.record && Array.isArray(x.record.raw)) return [x.record, "sigem_status" in x ? statusRecusaEnvio(x) : x.record.sigem];
  return null;
}
const CHAVE_EXPORTAR = "grd-web-exportar";
function prefsExportar() {
  try { const p = JSON.parse(localStorage.getItem(CHAVE_EXPORTAR) || "{}"); return { ultimo: p.ultimo || {}, modelos: p.modelos || {} }; }
  catch { return { ultimo: {}, modelos: {} }; }
}
function salvarPrefsExportar(p) { try { localStorage.setItem(CHAVE_EXPORTAR, JSON.stringify(p)); } catch { /* só nesta sessão */ } }
// Todas as colunas possíveis numa exportação: [{ nome, fn(ctx) }]. Documentos: as do registro (anexo primeiro) e as
// que só a tela tem; demais exportações: as da tela.
function colunasPossiveis(cab, comRegistro) {
  const lista = [], vistos = new Set();
  const add = (nome, fn) => { if (!vistos.has(nome)) { vistos.add(nome); lista.push({ nome, fn }); } };
  if (comRegistro) COLUNAS_ANEXO.forEach((n) => add(n, CATALOGO_REGISTRO.get(n)));
  cab.forEach((h, j) => {
    const n = comRegistro ? MESMA_COLUNA[h] || h : h;
    add(n, comRegistro && CATALOGO_REGISTRO.has(n) ? CATALOGO_REGISTRO.get(n) : (c) => c.tela[j]);
  });
  if (comRegistro) for (const [n, fn] of CATALOGO_REGISTRO) add(n, fn);
  return lista;
}
// Colunas de um formato escolhido: { cols: [{nome, fn}], faltaram: [nomes do modelo que esta exportação não tem] }.
function colunasDoFormato(f, cab, comRegistro) {
  const todas = colunasPossiveis(cab, comRegistro), por = new Map(todas.map((c) => [c.nome, c]));
  if (f.chave === "tela") return { cols: cab.map((h, j) => ({ nome: h, fn: (c) => c.tela[j] })), faltaram: [] };
  if (f.chave === "anexo") return { cols: COLUNAS_ANEXO.map((n) => por.get(n)), faltaram: [] };
  if (f.chave === "anexo_tela") {
    const telaN = new Set(cab.map((h) => MESMA_COLUNA[h] || h));
    return { cols: [...COLUNAS_ANEXO.map((n) => por.get(n)), ...todas.filter((c) => !COLUNAS_ANEXO.includes(c.nome) && telaN.has(c.nome))], faltaram: [] };
  }
  const nomes = f.colunas || [];
  return { cols: nomes.filter((n) => por.has(n)).map((n) => por.get(n)), faltaram: nomes.filter((n) => !por.has(n)) };
}
// Matriz final da exportação no formato escolhido.
function aplicarFormato(f, cab, linhas, valores, comRegistro) {
  const { cols, faltaram } = colunasDoFormato(f, cab, comRegistro);
  const matriz = linhas.map((l) => {
    const rr = comRegistro ? registroDaLinha(l) : null;
    let tela, comp;
    const ctx = { r: rr?.[0], get tela() { return tela ?? (tela = valores(l)); }, get comp() { return comp ?? (comp = complementos(rr[0], rr[1])); } };
    return cols.map((c) => { const v = c.fn(ctx); return v === undefined ? "" : v; });
  });
  return { cab: cols.map((c) => c.nome), matriz, faltaram };
}
const grupoExportar = (nome, comRegistro) => (comRegistro ? "documentos" : "tela:" + nome);
// Janela "Como exportar?". Devolve { chave, rotulo, colunas? } ou null (cancelado).
function escolherFormato({ nome, cab, comRegistro, n, nota = "" }) {
  return new Promise((fim) => {
    document.getElementById("dlg-exportar")?.remove();
    const prefs = prefsExportar(), grupo = grupoExportar(nome, comRegistro);
    const modelos = () => prefs.modelos[grupo] || [];
    const todas = colunasPossiveis(cab, comRegistro).map((c) => c.nome);
    const extrasTela = comRegistro ? colunasDoFormato({ chave: "anexo_tela" }, cab, true).cols.slice(COLUNAS_ANEXO.length).map((c) => c.nome) : [];
    const fixos = [
      ...(comRegistro ? [
        ["anexo", "Igual ao anexo do e-mail", `As ${COLUNAS_ANEXO.length} colunas do anexo dos e-mails programados, na mesma ordem.`],
        ["anexo_tela", "Anexo + colunas desta tela", extrasTela.length ? `As ${COLUNAS_ANEXO.length} do anexo e, no fim: ${extrasTela.join(", ")}.` : "Esta tela não tem colunas além das do anexo."],
      ] : []),
      ["tela", "Como está na tela", `${cab.length} coluna(s), com os nomes e a ordem desta tela.`],
    ];
    const rotulos = () => [...fixos.map(([k, r]) => [k, r]), ...modelos().map((m) => ["modelo:" + m.nome, m.nome]), ["personalizado", "Personalizado"]];
    let escolha = prefs.ultimo[grupo];
    if (!rotulos().some(([k]) => k === escolha)) escolha = comRegistro ? "anexo" : "tela";
    const d = document.createElement("div");
    d.id = "dlg-exportar"; d.className = "modal-fundo";
    d.innerHTML = `<div class="modal exportar" role="dialog" aria-modal="true" aria-labelledby="ex-tit">
      <div class="linha"><h3 class="sec" id="ex-tit">${ico("export")} Como exportar?</h3><span class="esp"></span><button class="btn" id="ex-fechar">Fechar</button></div>
      <div class="mudo">${esc(nome.replace(/_/g, " "))} • ${fmt(n)} linha(s) • o arquivo sai como tabela do Excel, no mesmo estilo do anexo dos e-mails, com a aba FILTRO.</div>
      <div class="ex-opcoes" id="ex-opcoes" role="radiogroup" aria-labelledby="ex-tit"></div>
      <div class="ex-editor" id="ex-editor" hidden>
        <div class="linha"><span class="mudo">Marque as colunas e use ↑ ↓ para a ordem.</span><span class="esp"></span><button class="btn" id="ex-todas">Todas</button><button class="btn" id="ex-nenhuma">Nenhuma</button></div>
        <ol class="ex-lista" id="ex-lista"></ol>
        <label class="ex-salvar">Salvar como modelo (opcional)<input id="ex-modelo" maxlength="40" placeholder="Ex.: Para o SIGEM" autocomplete="off"></label>
      </div>
      ${nota ? `<div class="mudo pequeno">${nota}</div>` : ""}
      <div class="linha"><span class="mudo pequeno" id="ex-conta"></span><span class="esp"></span><button class="btn" id="ex-cancelar">Cancelar</button><button class="btn primario" id="ex-ok">${ico("export")}Exportar</button></div>
    </div>`;
    document.body.appendChild(d);
    const voltarFoco = document.activeElement;
    let ordem = [];   // editor: [{nome, on}]
    const fechar = (v) => { d.remove(); document.removeEventListener("keydown", tecla, true); voltarFoco?.focus?.(); fim(v); };
    const tecla = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); fechar(null); } };
    document.addEventListener("keydown", tecla, true);
    d.onclick = (e) => { if (e.target === d) fechar(null); };
    $("ex-fechar").onclick = $("ex-cancelar").onclick = () => fechar(null);
    const colunasDe = (k) => {
      if (k.startsWith("modelo:")) return modelos().find((m) => "modelo:" + m.nome === k)?.colunas || [];
      return colunasDoFormato({ chave: k }, cab, comRegistro).cols.map((c) => c.nome);
    };
    const desenharLista = () => {
      $("ex-lista").innerHTML = ordem.map((c, i) => `<li class="${c.on ? "" : "off"}"><label><input type="checkbox" data-i="${i}"${c.on ? " checked" : ""}>${esc(c.nome)}</label>`
        + `<button class="btn" data-sobe="${i}" title="Subir" aria-label="Subir ${esc(c.nome)}"${i ? "" : " disabled"}>↑</button><button class="btn" data-desce="${i}" title="Descer" aria-label="Descer ${esc(c.nome)}"${i < ordem.length - 1 ? "" : " disabled"}>↓</button></li>`).join("");
      $("ex-lista").querySelectorAll("input").forEach((x) => (x.onchange = () => { ordem[Number(x.dataset.i)].on = x.checked; desenharLista(); contar(); }));
      const mover = (i, j) => { [ordem[i], ordem[j]] = [ordem[j], ordem[i]]; desenharLista(); $("ex-lista").querySelector(`[data-${j < i ? "sobe" : "desce"}="${j}"]`)?.focus(); };
      $("ex-lista").querySelectorAll("[data-sobe]").forEach((b) => (b.onclick = () => mover(Number(b.dataset.sobe), Number(b.dataset.sobe) - 1)));
      $("ex-lista").querySelectorAll("[data-desce]").forEach((b) => (b.onclick = () => mover(Number(b.dataset.desce), Number(b.dataset.desce) + 1)));
    };
    const contar = () => {
      const k = escolha, cols = k === "personalizado" ? ordem.filter((c) => c.on).map((c) => c.nome) : colunasDe(k);
      $("ex-conta").textContent = `${cols.length} coluna(s)`;
      $("ex-ok").disabled = !cols.length;
    };
    const desenharOpcoes = () => {
      const desc = (k) => fixos.find((f) => f[0] === k)?.[2] ?? (k === "personalizado" ? "Escolher e ordenar as colunas; pode salvar como modelo para as próximas vezes." : `${colunasDe(k).length} coluna(s) • modelo salvo neste aparelho`);
      $("ex-opcoes").innerHTML = rotulos().map(([k, r]) => `<label class="ex-op"><input type="radio" name="ex-f" value="${esc(k)}"${k === escolha ? " checked" : ""}>`
        + `<b>${esc(r)}</b>${k.startsWith("modelo:") ? `<button type="button" class="btn ex-apagar" data-apagar="${esc(k.slice(7))}" title="Apagar este modelo" aria-label="Apagar o modelo ${esc(r)}">✕</button>` : "<span></span>"}`
        + `<span class="mudo pequeno">${esc(desc(k))}</span></label>`).join("");
      $("ex-opcoes").querySelectorAll("input").forEach((x) => (x.onchange = () => selecionar(x.value)));
      $("ex-opcoes").querySelectorAll("[data-apagar]").forEach((b) => (b.onclick = (e) => {
        e.preventDefault();
        const m = b.dataset.apagar;
        if (!confirm(`Apagar o modelo "${m}"? Isso não altera nenhum arquivo já exportado.`)) return;
        prefs.modelos[grupo] = modelos().filter((x) => x.nome !== m);
        if (escolha === "modelo:" + m) escolha = comRegistro ? "anexo" : "tela";
        salvarPrefsExportar(prefs); desenharOpcoes(); selecionar(escolha);
      }));
    };
    const selecionar = (k) => {
      const antes = escolha;
      escolha = k;
      const ed = k === "personalizado";
      if (ed && $("ex-editor").hidden) {
        // Começa do formato que estava marcado (colunas dele, na ordem dele) e o resto desmarcado no fim.
        const base = colunasDe(antes === "personalizado" ? (comRegistro ? "anexo" : "tela") : antes).filter((nm) => todas.includes(nm));
        ordem = [...base.map((nm) => ({ nome: nm, on: true })), ...todas.filter((nm) => !base.includes(nm)).map((nm) => ({ nome: nm, on: false }))];
        desenharLista();
      }
      $("ex-editor").hidden = !ed;
      contar();
    };
    $("ex-todas").onclick = () => { ordem.forEach((c) => (c.on = true)); desenharLista(); contar(); };
    $("ex-nenhuma").onclick = () => { ordem.forEach((c) => (c.on = false)); desenharLista(); contar(); };
    $("ex-ok").onclick = () => {
      let f;
      if (escolha === "personalizado") {
        const cols = ordem.filter((c) => c.on).map((c) => c.nome), nm = $("ex-modelo").value.replace(/\s+/g, " ").trim();
        if (!cols.length) return;
        f = { chave: "personalizado", rotulo: nm ? `Modelo "${nm}"` : "Personalizado", colunas: cols };
        if (nm) {
          prefs.modelos[grupo] = [...modelos().filter((m) => m.nome !== nm), { nome: nm, colunas: cols }].slice(-12);
          prefs.ultimo[grupo] = "modelo:" + nm;
        } else prefs.ultimo[grupo] = comRegistro ? "anexo" : "tela";
      } else {
        const m = escolha.startsWith("modelo:") ? modelos().find((x) => "modelo:" + x.nome === escolha) : null;
        f = m ? { chave: escolha, rotulo: `Modelo "${m.nome}"`, colunas: m.colunas } : { chave: escolha, rotulo: rotulos().find(([k]) => k === escolha)?.[1] || escolha };
        prefs.ultimo[grupo] = escolha;
      }
      salvarPrefsExportar(prefs);
      fechar(f);
    };
    desenharOpcoes();
    selecionar(escolha);
    ($("ex-opcoes").querySelector("input:checked") || $("ex-ok")).focus();
  });
}
const quandoAgora = (agora) => { const d = (n) => String(n).padStart(2, "0"); return `${d(agora.getDate())}/${d(agora.getMonth() + 1)}/${agora.getFullYear()} ${d(agora.getHours())}:${d(agora.getMinutes())}:${d(agora.getSeconds())}`; };
// opcoes: aba (nome da 1ª aba), ocultas (títulos das colunas que ficam ocultas), altura (do cabeçalho),
// formato (já escolhido: não abre a janela), nota (texto extra na janela).
async function exportarExcel(nome, cab, linhas, valores, filtros = [], opcoes = {}) {
  if (!podeExportar()) { aviso("Exportação não está habilitada no perfil Visualizador."); return; }
  const comRegistro = linhas.length > 0 && linhas.every((l) => registroDaLinha(l));
  const formato = opcoes.formato || await escolherFormato({ nome, cab, comRegistro, n: linhas.length, nota: opcoes.nota });
  if (!formato) return;
  carregando("Gerando o arquivo do Excel…");
  await new Promise((r) => setTimeout(r, 30));   // deixa o aviso aparecer antes do trabalho
  try {
    const { cab: cabF, matriz, faltaram } = aplicarFormato(formato, cab, linhas, valores, comRegistro);
    const agora = new Date(), d = (n) => String(n).padStart(2, "0");
    const arquivo = `${nome}_${agora.getFullYear()}${d(agora.getMonth() + 1)}${d(agora.getDate())}_${d(agora.getHours())}${d(agora.getMinutes())}.xlsx`;
    const aba = (opcoes.aba || (comRegistro && formato.chave !== "tela" ? "CONSOLIDADO" : nome.replace(/_/g, " ").toUpperCase())).replace(/[\\/?*[\]:']/g, " ").trim().slice(0, 31) || "DADOS";
    const ocultas = (opcoes.ocultas || []).map((h) => cabF.indexOf(h)).filter((j) => j >= 0);
    const info = [
      ["Exportação", nome.replace(/_/g, " ")],
      ["Formato", formato.rotulo],
      ["Exportado em", quandoAgora(agora)],
      ["Exportado por", sessao?.usuario ?? ""],
      ["Área", atual],
      ["Base publicada na nuvem em", pub?.criada_em ? quandoLocal(pub.criada_em) : "—"],
      ["Linhas exportadas", linhas.length],
      ["Colunas", cabF.length],
      ...(faltaram.length ? [["Colunas do modelo que esta exportação não tem", faltaram.join(", ")]] : []),
      ...filtros,
      ["Consulta SIGEM", base?.consulta?.sigem_note ?? ""],
      ...(base?.consulta?.extra_notes || []).map((n) => ["Fonte complementar", n]),
      ["Aviso", "Dados da base publicada na nuvem (somente leitura). Conflitos são registros de auditoria, não consolidação oficial."],
    ];
    const blob = await montarXlsx([abaTabela(aba, cabF, matriz, { selecionada: true, ocultas, altura: opcoes.altura || 34 }), abaFiltro(info, aba === "FILTRO" ? "ORIGEM" : "FILTRO")]);
    baixarArquivo(blob, arquivo);
    aviso(`Exportado: ${arquivo} • ${fmt(linhas.length)} linha(s) • ${formato.rotulo}${faltaram.length ? ` • ${faltaram.length} coluna(s) do modelo não existem nesta tela` : ""}`);
  } catch (e) {
    aviso("Não foi possível gerar o Excel: " + (e?.message || e));
  } finally {
    carregando("");
  }
}
const botaoExportar = (nome) => `<button class="btn primario" id="exportar" data-nome="${nome}" hidden>${ico("export")}Exportar filtro</button>`;

const opcoes = (lista, sel) => lista.map((v) => `<option${v === sel ? " selected" : ""}>${esc(v)}</option>`).join("");

// Central de consulta (qt_pages.QueryPage): mesmas colunas do app — inclusive Status SGP e as
// evidências complementares (pré-alocação, comprovante eGRDT, comentário de recusa SIGEM) —,
// "Somente última revisão" / "Último envio" e as ações da ocorrência selecionada.
const DICA_ULT_REV = "Somente a última revisão de cada taxonomia. Compara a REV de cada taxonomia em toda a base antes dos demais filtros. Mantém as ocorrências da revisão escolhida; séries mistas usam a maior GRD quando inequívoca, empates permanecem visíveis.";
const DICA_ULT_ENVIO = "Somente o último envio de cada taxonomia: vale a GRD mais recente (maior número), mesmo que a REV nela seja menor. Mantém todas as ocorrências dessa GRD.";
// Nota fiscal: tirada do caminho da conferência. Pasta de GRD de NF sempre traz "NF" no nome
// (ex.: "GRD-00357-2026 - RIR- NF-49111", "NF 3194", "(NF-87)", "NF-253.532"). Vale a pasta mais
// próxima da planilha que cite NF; pontos do número são tirados (253.532 → 253532).
const RE_NF = /(?<![A-Za-z0-9])NF(?![A-Za-z])\s*[-–:.]?\s*(\d[\d.]*\d|\d)?/i;
const NF_SEM_NUMERO = "Sem número";
const cacheNf = new Map();
// arquivo=true: o último trecho do caminho é a planilha (fica de fora); false: o caminho é a própria pasta.
function nfDoCaminho(c, arquivo = true) {
  c = String(c ?? "");
  if (!c) return "";
  const chave = (arquivo ? "a|" : "p|") + c;
  if (cacheNf.has(chave)) return cacheNf.get(chave);
  const raiz = String(base?.consulta?.root ?? "").replace(/[\\/]+$/, "");
  const rel = raiz && c.toLowerCase().startsWith(raiz.toLowerCase() + "\\") ? c.slice(raiz.length + 1) : c;
  const partes = rel.split(/[\\/]/).filter(Boolean);
  const pastas = (arquivo ? partes.slice(0, -1) : partes).reverse();
  let nf = "";
  for (const p of pastas) {
    const m = RE_NF.exec(p);
    if (m) { nf = m[1] ? m[1].replace(/\./g, "") : NF_SEM_NUMERO; break; }
  }
  cacheNf.set(chave, nf);
  return nf;
}
const nfDe = (r) => nfDoCaminho(caminhoFonte(r));
// Telas que só têm o número da GRD (pendências, auditoria, emissões, mudanças de status): a NF vem
// da pasta das conferências daquela GRD na base publicada. "00357", "357", "GRD-00357-2026" e
// listas "00357, 00358" são aceitos.
let mapaNf = null, mapaNfDaBase = null;
const numeroGrd = (x) => (String(x ?? "").match(/\d+/)?.[0] || "").replace(/^0+/, "");
function nfDaGrd(g) {
  if (mapaNfDaBase !== base) {
    mapaNf = new Map(); mapaNfDaBase = base;
    for (const r of base?.consulta?.records || []) {
      const nf = nfDe(r);
      if (!nf) continue;
      for (const x of String(r.raw[2] ?? "").split(",")) { const k = numeroGrd(x); if (k && !mapaNf.has(k)) mapaNf.set(k, nf); }
    }
  }
  return [...new Set(String(g ?? "").split(",").map((x) => mapaNf.get(numeroGrd(x))).filter(Boolean))].join(", ");
}
const nfPendencia = (p) => nfDoCaminho(p?.path) || nfDaGrd(p?.grd);
// Registro de GRDs: o caminho informado é a pasta da GRD (pode ainda não estar na base); senão, a base.
const nfRegistro = (x) => nfDoCaminho(x?.caminho, false) || nfDaGrd(x?.numero);
// Vários registros (uma TAG em várias GRDs): todas as NFs, sem repetir.
const nfsDe = (rs) => [...new Set(rs.map(nfDe).filter(Boolean))].join(", ");
// Comentário na própria tabela, logo depois de "Status atual" (pedido do usuário, 17/12/2026); o
// Exportar filtro sai na mesma ordem da tela.
const CAB_CONSULTA = ["GRD", "Nota fiscal", "Taxonomia completa", "REV", "TAG / documento", "Status desta GRD", "Status atual", "Comentário", "Disciplina pasta", "Status SIGEM", "Última REV postada", "Situação fonte", "Tipo", "Status SGP", ...CAB_COMPLEMENTOS];
const celulasConsulta = (r) => [[grdTxt(r.raw[2])], [nfDe(r)], [r.raw[0]], [r.raw[1]], [r.tag], [r.per_grd, 1], [r.latest, 1], [r.raw[5] ?? ""], [r.raw[7]], [r.sigem ?? ""], [revPostada(r)], [estadoFonte(r), 1],
  [r.conflict ? "CONFLITO" : "CONSOLIDADO", 1], [r.extra?.sgp?.text ?? ""], ...celulasComplemento(r, r.sigem)];
function detalheRegistro(r) {
  if (!r) return "Selecione uma ocorrência para ver comentário e origem.";
  const x = r.raw;
  return `${x[0]}  |  GRD ${grdTxt(x[2])}  |  REV ${x[1] ?? ""}${nfDe(r) ? `  |  NF ${nfDe(r)}` : ""}\n`
    + `TAG: ${r.tag || "—"}  •  Status desta GRD: ${r.per_grd || "—"}  •  Status atual: ${r.latest || "—"}  •  SIGEM: ${r.sigem || "—"}\n`
    + textoRevPostada(r) + "\n"
    + `AP: ${x[3] ?? ""} | RP: ${x[4] ?? ""} | Disciplina da pasta: ${x[7] || "—"} | Disciplina da taxonomia: ${x[10] || "—"} | Validação: ${x[11] || "—"}\n`
    + `Comentário: ${x[5] || "Sem comentário"}\n`
    + `Fonte: ${fonteExibida(r)} (linha ${x[9] ?? "—"})\n`
    + detalheComplementos(r, r.sigem)
    + `\nSGP: ${r.extra?.sgp?.text ?? SEM_FONTE} • ${r.extra?.sgp?.detail ?? SEM_FONTE}`;
}
const PREVIA_XLSX = /\.(xlsx|xlsm)$/i;
// Os filtros ficam guardados no passo do histórico: Voltar para a Central reabre a mesma pesquisa.
function guardarOpcoes(area, opcoes) {
  if (!history.state?.grd || history.state.area !== area) return;
  try { history.replaceState({ ...history.state, opcoes }, "", enderecoDe(area, opcoes)); } catch { /* sem histórico */ }
}
function desenharConsulta({ termo = "", status = "", grd = "", nf = "", soNf = false, disc = "Todas", situacao = "Todos", conf = false, ultRev = false, ultEnvio = false, pagina = 0, lote = false, aba = "" } = {}) {
  if (lote || aba === "Consulta em lote") return desenharLote();
  const recs = base.consulta.records;
  const discs = ["Todas", ...new Set(recs.map((r) => r.raw[7]).filter(Boolean))];
  const sts = ["Todos", ...new Set(recs.map((r) => r.per_grd).filter(Boolean))];
  const atuais = ["Todos", ...new Set(recs.map((r) => r.latest).filter(Boolean))];
  const marcado = (v) => (v ? " checked" : "");
  $("conteudo").innerHTML = `<div class="pagina" style="gap:7px">
    ${secao("Central de consulta", "Pesquisa somente leitura • base publicada")}
    ${abasConsulta("Consulta individual")}
    <div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label style="flex:4">Pesquisar<input id="c-termo" type="search" placeholder="Taxonomia, TAG ou comentário" value="${esc(termo)}"></label>
      <label style="flex:1">GRD exata<input id="c-grd" type="text" placeholder="ex.: 00405" style="min-width:110px" value="${esc(grd)}"></label>
      <label style="flex:1" title="Número da nota fiscal, tirado do nome da pasta da GRD (ex.: 49111 ou 253.532)">Nota fiscal<input id="c-nf" type="text" placeholder="ex.: 49111" style="min-width:110px" value="${esc(nf)}"></label>
      <label>Disciplina da pasta<select id="c-disc">${opcoes(discs, disc)}</select></label>
      <label>Status desta GRD<select id="c-status">${opcoes(sts, status || "Todos")}</select></label>
      <label>Status atual<select id="c-atual">${opcoes(atuais, situacao)}</select></label>
      <label class="chk" title="Somente registros de GRDs de nota fiscal (pasta com &quot;NF&quot; no nome)"><input id="c-sonf" type="checkbox"${marcado(soNf)}>Somente com NF</label>
      <label class="chk"><input id="c-conf" type="checkbox"${marcado(conf)}>Incluir conflitantes</label>
      <label class="chk" title="${esc(DICA_ULT_REV)}"><input id="c-ultrev" type="checkbox"${marcado(ultRev && !ultEnvio)}>Somente última revisão</label>
      <label class="chk" title="${esc(DICA_ULT_ENVIO)}"><input id="c-ultenvio" type="checkbox"${marcado(ultEnvio)}>Último envio</label>
      <button class="btn" id="c-limpar">Limpar filtros</button>
      <button class="btn primario" id="c-ir">${ico("search")}Pesquisar</button>
    </div>
    <div class="linha" data-tour="contagem"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div>${botoesCopiar}${botaoExportar("Consulta")}</div>
    <div class="tabela-caixa" id="caixa"></div>
    <pre class="detalhe" id="detalhe"></pre>
    <div class="linha acoes-registro">
      <button class="btn" id="c-conferencia" disabled>${ico("files")}Visualizar conferência</button>
      <button class="btn" id="c-pasta" disabled>${ico("folder")}Pasta original</button>
      <button class="btn" id="c-copiar" disabled>Copiar taxonomia</button>
      <button class="btn" id="c-rastro" disabled>${ico("trace")}Rastreabilidade</button>
      <button class="btn" id="c-volt" disabled${disponivel("Assistente Inteligente") ? "" : " hidden"} title="O Volt resume este documento em uma frase: situação, GRD, REV, SIGEM, SGP e o último comentário">${ico("bot")}Perguntar ao Volt</button>
    </div></div>`;
  ligarAbasConsulta();
  let escolhido = null;
  const acoes = () => {
    const r = escolhido, c = caminhoFonte(r), st = r ? estadoFonte(r) : "";
    const okConf = !!r && st === "OK" && PREVIA_XLSX.test(c);
    $("c-conferencia").disabled = !okConf;
    $("c-conferencia").title = !r ? "Selecione uma ocorrência" : okConf ? "Abre a planilha de conferência (somente leitura), lida agora no notebook"
      : st !== "OK" ? `Fonte em situação ${st || "desconhecida"}: atualize a consolidação` : "Prévia de leitura disponível para XLSX e XLSM";
    const visual = sessao?.papel === "Visualizador";
    $("c-pasta").disabled = !r || !c || visual;
    $("c-pasta").title = visual ? "Abertura de pastas não está habilitada no perfil Visualizador" : "Copia o caminho da pasta da conferência para abrir no Windows (tecla Windows + R)";
    $("c-copiar").disabled = !r;
    $("c-rastro").disabled = !r || !disponivel("Rastreabilidade");
    $("c-volt").disabled = !r;
  };
  const aplicar = (pag = 0) => {
    const tm = dobrar($("c-termo").value.trim()), g = $("c-grd").value.trim().replace(/^0+/, "");
    // "GRD-00521", "GRD 521" ou "GRD-00521-2026" na pesquisa: a base guarda só o número.
    const gTermo = /^grd[\s_.:-]*0*(\d{1,7})(?:\s*[-\/_]\s*(?:20)?\d{2})?$/.exec(tm)?.[1];
    const d = $("c-disc").value, s = $("c-status").value, a = $("c-atual").value, conf = $("c-conf").checked;
    const ur = $("c-ultrev").checked, ue = $("c-ultenvio").checked;
    const nfBusca = $("c-nf").value.trim().replace(/^NF\s*[-:]?\s*/i, "").replace(/\./g, ""), soNf = $("c-sonf").checked;
    const sel = ur || ue ? selecoesDaBase(recs) : null;
    const lista = recs.filter((r) => (!ur || sel.ultRev.has(r)) && (!ue || sel.ultEnvio.has(r))
      && (!soNf || nfDe(r)) && (!nfBusca || nfDe(r).includes(nfBusca))
      && (conf || !r.conflict) && (d === "Todas" || r.raw[7] === d) && (s === "Todos" || r.per_grd === s) && (a === "Todos" || r.latest === a)
      && (!g || String(r.raw[2]).split(",").some((x) => x.trim().replace(/^0+/, "") === g))
      && (!tm || dobrar(r.raw[0]).includes(tm) || dobrar(r.tag).includes(tm) || dobrar(r.raw[5]).includes(tm) || dobrar(r.raw[2]).includes(tm) || (nfDe(r) && nfDe(r).includes(tm))
        || (gTermo && String(r.raw[2]).split(",").some((x) => x.trim().replace(/^0+/, "") === gTermo))));
    const nfs = new Set(lista.map(nfDe).filter(Boolean));
    const extra = (nfBusca || soNf ? ` • ${fmt(nfs.size)} nota(s) fiscal(is)` : "") + (ur ? " • Últimas REV" + (sel.ambiguas.size ? ` • ${fmt(sel.ambiguas.size)} taxonomia(s) com REV ambígua na base` : "") : "")
      + (ue ? " • Último envio (GRD mais recente)" : "");
    $("contagem").textContent = `${fmt(lista.length)} registro(s) no filtro • ${fmt(recs.length)} na base${extra}`;
    tabela(CAB_CONSULTA, lista, celulasConsulta, pag, aplicar,
      (r) => { escolhido = r; $("detalhe").textContent = detalheRegistro(r); acoes(); });
    guardarOpcoes("Central de consulta", { termo: $("c-termo").value, grd: $("c-grd").value, nf: $("c-nf").value, soNf, disc: d, status: s, situacao: a, conf, ultRev: ur, ultEnvio: ue, pagina: pag });
  };
  let atraso;
  $("c-termo").addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(() => aplicar(0), 250); });
  $("c-grd").addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(() => aplicar(0), 250); });
  $("c-nf").addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(() => aplicar(0), 250); });
  ["c-disc", "c-status", "c-atual", "c-conf", "c-sonf"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  // Critérios alternativos, como no app: marcar um desmarca o outro.
  $("c-ultrev").addEventListener("change", () => { if ($("c-ultrev").checked) $("c-ultenvio").checked = false; aplicar(0); });
  $("c-ultenvio").addEventListener("change", () => { if ($("c-ultenvio").checked) $("c-ultrev").checked = false; aplicar(0); });
  $("c-ir").onclick = () => aplicar(0);
  $("c-limpar").onclick = () => { limparColunas(); desenharConsulta(); };
  $("c-conferencia").onclick = () => escolhido && abrirConferencia(caminhoFonte(escolhido));
  $("c-pasta").onclick = () => escolhido && abrirPastaOriginal(escolhido);
  $("c-copiar").onclick = () => escolhido && copiar(escolhido.raw[0], "Taxonomia copiada");
  $("c-rastro").onclick = () => escolhido && irPara("Rastreabilidade", { termo: escolhido.tag });
  $("c-volt").onclick = () => escolhido && perguntarAoVolt(String(escolhido.tag || "").trim() ? `TAG ${String(escolhido.tag).trim()}` : `Taxonomia ${escolhido.raw[0]}`);
  aplicar(Number(pagina) || 0);
}

// =====================================================================================
// Consulta em lote (lote.py / qt_pages.BatchPage): uma lista (Excel, CSV ou colada) pesquisada de uma
// vez na base publicada, com os mesmos modos, resultados e as cinco abas da exportação do app.
// O arquivo é lido só no navegador: nada da lista sai do aparelho.
// =====================================================================================
const MODOS_LOTE = ["TAG exata", "Taxonomia completa exata", "Taxonomia sem revisão exata", "GRD exata", "Taxonomia + REV"];
const LIMITE_LOTE = 100000;
const VISOES_LOTE = ["Ocorrências", "Situação atual", "Não localizados / filtrados", "Todas as entradas"];
const ESTADOS_LOTE = ["ENCONTRADO", "NÃO LOCALIZADO", "EXCLUÍDO PELOS FILTROS", "INVÁLIDO"];
const CAB_ENTRADAS = ["Linha Excel", "Valor importado", "REV", "Resultado", "Ocorrências no banco", "Ocorrências nos filtros", "Entrada repetida", "Observação"];
const CAB_SITUACAO = ["Taxonomia sem revisão", "REV", "TAG", "Última GRD", "Nota fiscal", "Status última", "Situação da fonte", "Ocorrências no banco"];
// Mesmas colunas da Central de consulta, com o Comentário logo depois de "Status atual" (padrão de
// todas as exportações). Usado também por Exportações › Consulta completa.
const CAB_LOTE_EXCEL = ["GRD", "Nota fiscal", "Taxonomia completa", "REV", "TAG / documento", "Status desta GRD", "Status atual", "Comentário", "Disciplina pasta", "Status SIGEM", "Última REV postada", "Situação fonte", "Tipo", "Status SGP", ...CAB_COMPLEMENTOS];
const valoresLoteExcel = (r) => [padGrd(r.raw[2]), nfDe(r), r.raw[0], r.raw[1], r.tag, r.per_grd, r.latest, r.raw[5] ?? "", r.raw[7], r.sigem ?? "", revPostada(r), estadoFonte(r),
  r.conflict ? "CONFLITO" : "CONSOLIDADO", r.extra?.sgp?.text ?? "", ...complementos(r, r.sigem)];
const FILTROS_LOTE = { disc: "Todas", status: "Todos", situacao: "Todos", conf: false, ultRev: false, ultEnvio: false };
const loteEstado = { colar: false, arquivo: null, aba: "", coluna: "A", primeira: 2, modo: MODOS_LOTE[0], colRev: "B", colado: "",
  visao: VISOES_LOTE[0], filtros: { ...FILTROS_LOTE }, resultado: null, assinatura: "" };

// Comparação exata como no app (consulta.folded): sem tirar acentos, só maiúsculas/minúsculas e espaços nas pontas.
const exatoLote = (s) => String(s ?? "").trim().normalize("NFKC").toLowerCase();
// Taxonomia sem revisão do registro (consulta.Record.base): o sufixo "_REV" sai só quando é a própria REV.
function semRevisaoLote(r) {
  const t = String(r.raw[0] ?? "").trim(), v = String(r.raw[1] ?? "").trim();
  return v && t.toUpperCase().endsWith("_" + v.toUpperCase()) && t.length > v.length + 1 ? t.slice(0, -v.length - 1) : t;
}
function numeroColuna(letras) {
  const s = String(letras ?? "").trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) return 0;
  const n = [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
  return n <= 16384 ? n : 0;
}

// ---------- Leitura do Excel no navegador (XLSX/XLSM, inclusive "Open XML Strict") ----------
const ENTIDADES_XML = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const desescaparXml = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : ENTIDADES_XML[n] ?? m));
const atributoXml = (s, nome) => { const m = new RegExp(`(?:^|\\s)(?:\\w+:)?${nome}="([^"]*)"`).exec(s); return m ? desescaparXml(m[1]) : null; };
// Texto de uma célula/string compartilhada: junta os trechos <t>, sem a leitura fonética (<rPh>).
function textoRunsXml(xml) {
  let s = "";
  for (const m of xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) s += m[1];
  return desescaparXml(s).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
async function abrirZip(buf) {
  const u = new Uint8Array(buf), v = new DataView(buf), dec = new TextDecoder();
  let e = -1;
  for (let i = u.length - 22; i >= Math.max(0, u.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("o arquivo não é um Excel .xlsx/.xlsm válido (salve no Excel como \"Pasta de Trabalho do Excel\").");
  const itens = new Map();
  let p = v.getUint32(e + 16, true);
  for (let k = v.getUint16(e + 10, true); k > 0; k--) {
    if (p + 46 > u.length || v.getUint32(p, true) !== 0x02014b50) throw new Error("pacote do Excel danificado.");
    const ln = v.getUint16(p + 28, true);
    itens.set(dec.decode(u.subarray(p + 46, p + 46 + ln)).replace(/^\//, "").toLowerCase(),
      { metodo: v.getUint16(p + 10, true), tam: v.getUint32(p + 20, true), off: v.getUint32(p + 42, true) });
    p += 46 + ln + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (nome) => {
    const it = itens.get(nome.toLowerCase());
    if (!it) return null;
    const ini = it.off + 30 + v.getUint16(it.off + 26, true) + v.getUint16(it.off + 28, true), dados = u.subarray(ini, ini + it.tam);
    if (it.metodo === 0) return dec.decode(dados);
    if (it.metodo !== 8 || typeof DecompressionStream === "undefined") throw new Error("compressão do Excel não suportada neste navegador.");
    return new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  };
}
async function lerExcelLote(buf) {
  const parte = await abrirZip(buf);
  const wb = await parte("xl/workbook.xml");
  if (!wb) throw new Error("o arquivo não tem uma pasta de trabalho do Excel.");
  const rels = new Map();
  for (const m of ((await parte("xl/_rels/workbook.xml.rels")) || "").matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)) rels.set(atributoXml(m[1], "Id"), atributoXml(m[1], "Target") || "");
  const compartilhados = [];
  const ss = await parte("xl/sharedStrings.xml");
  if (ss) for (const m of ss.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)) compartilhados.push(m[1] ? textoRunsXml(m[1]) : "");
  const abas = [];
  for (const m of wb.matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/?>/g)) {
    const alvo = rels.get(atributoXml(m[1], "id")) || "";
    abas.push({ nome: atributoXml(m[1], "name") || `Aba ${abas.length + 1}`, oculta: (atributoXml(m[1], "state") || "visible") !== "visible",
      caminho: alvo.startsWith("/") ? alvo.slice(1) : "xl/" + alvo.replace(/^\.\//, ""), linhas: null });
  }
  if (!abas.length) throw new Error("nenhuma aba encontrada no arquivo.");
  return { abas, linhas: async (aba) => aba.linhas || (aba.linhas = lerAbaXml((await parte(aba.caminho)) || "", compartilhados)) };
}
// Linhas da aba: Map(número da linha → células por coluna), cada célula { v: texto, erro }. Como lote.read_input:
// número inteiro vira texto sem ",0"; erro do Excel, valor lógico e fórmula sem valor salvo ficam marcados.
function lerAbaXml(xml, ss) {
  const linhas = new Map();
  let n = 0;
  for (const m of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    n = Number(atributoXml(m[1], "r")) || n + 1;
    if (!m[2]) continue;
    const cel = [];
    let c = 0;
    for (const k of m[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = atributoXml(k[1], "r");
      c = ref ? numeroColuna(ref.replace(/\d+$/, "")) : c + 1;
      if (!c) continue;
      const t = atributoXml(k[1], "t") || "n", corpo = k[2] || "";
      const vm = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(corpo);
      let v = vm && vm[1] !== "" ? desescaparXml(vm[1]) : null, erro = "";   // <v></v> vazio = sem valor salvo
      if (t === "s") v = v === null ? null : ss[Number(v)] ?? "";
      else if (t === "inlineStr") v = textoRunsXml(corpo);
      else if (t === "e") erro = "Célula vazia ou erro Excel";
      else if (t === "b" && v !== null) { v = v === "1" ? "VERDADEIRO" : "FALSO"; erro = "Valor lógico inválido"; }
      else if (t === "n" && v !== null) { const x = Number(v); if (Number.isInteger(x)) v = String(x); }
      if (v === null && !erro && /<(?:\w+:)?f\b/.test(corpo)) erro = "Fórmula sem valor salvo: abra no Excel, recalcule e salve.";
      if (v === null && !erro) continue;
      cel[c - 1] = { v: v ?? "", erro };
    }
    if (cel.length) linhas.set(n, cel);
  }
  return linhas;
}
// Lista em texto (CSV/TXT ou colada do Excel): colunas separadas por tabulação, ";" ou uma coluna só.
function lerTextoLote(texto) {
  const ls = String(texto).replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
  const sep = ls.some((l) => l.includes("\t")) ? "\t" : ls.some((l) => l.includes(";")) ? ";" : null;
  const linhas = new Map();
  ls.forEach((l, i) => { if (l.trim()) linhas.set(i + 1, (sep ? l.split(sep) : [l]).map((v) => ({ v: v.trim(), erro: "" }))); });
  return linhas;
}
function decodificarTexto(buf) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { return new TextDecoder("windows-1252").decode(buf); }
}

// ---------- Pesquisa (lote.read_input / entry_key / record_key / run) ----------
function entradasLote(linhas, c, primeira, r) {
  const ns = [...linhas.keys()].filter((n) => n >= primeira).sort((a, b) => a - b), out = [];
  for (const n of ns) {
    const cel = linhas.get(n), a = cel[c - 1], b = r ? cel[r - 1] : null;
    if (!a && !b) continue;
    if (out.length >= LIMITE_LOTE) throw new Error("Limite de 100.000 linhas por consulta. Divida a lista.");
    const valor = String(a?.v ?? "").trim(), rev = String(b?.v ?? "").trim();
    out.push({ linha: n, valor, rev, erro: a?.erro || b?.erro || (valor ? "" : "Célula vazia ou erro Excel") });
  }
  if (!out.length) throw new Error("Nenhum valor encontrado. Confira aba, coluna e primeira linha.");
  return out;
}
function chaveEntradaLote(e, modo) {
  if (e.erro) return null;
  if (modo === "GRD exata") { const m = /^GRD[ -]*(\d+)(?:_\d{2})?$/i.exec(e.valor); return chaveGrd(m ? m[1] : e.valor) || null; }
  if (modo === "Taxonomia + REV") { const [b, v] = separarRevisao(e.valor, e.rev); return b && v ? b.toUpperCase() + "\u0001" + v : null; }
  return exatoLote(e.valor) || null;
}
function chavesRegistroLote(r, modo) {
  if (modo === "GRD exata") return String(r.raw[2] ?? "").split(",").map(chaveGrd);
  if (modo === "TAG exata") return [exatoLote(r.tag)];
  if (modo === "Taxonomia completa exata") return [exatoLote(r.raw[0])];
  if (modo === "Taxonomia + REV") return [chaveRevisao(r).join("\u0001")];
  return [exatoLote(semRevisaoLote(r))];
}
function executarLote(entradas, modo, f) {
  const recs = base.consulta.records;
  const sel = f.ultRev || f.ultEnvio ? selecoesDaBase(recs) : null;
  const elegivel = (r) => (!f.ultRev || sel.ultRev.has(r)) && (!f.ultEnvio || sel.ultEnvio.has(r)) && (f.conf || !r.conflict)
    && (f.disc === "Todas" || r.raw[7] === f.disc) && (f.status === "Todos" || r.per_grd === f.status) && (f.situacao === "Todos" || r.latest === f.situacao);
  const indice = new Map();
  recs.forEach((r, i) => {
    for (const k of new Set(chavesRegistroLote(r, modo))) {
      if (!k) continue;
      let l = indice.get(k);
      if (!l) indice.set(k, (l = []));
      l.push(i);
    }
  });
  const escolhidos = new Set(), vistos = new Set();
  const achados = entradas.map((e) => {
    const k = chaveEntradaLote(e, modo), todos = k === null ? [] : indice.get(k) || [], ok = todos.filter((i) => elegivel(recs[i]));
    const repetida = k !== null && vistos.has(k);
    if (k !== null) vistos.add(k);
    ok.forEach((i) => escolhidos.add(i));
    return { ...e, estado: k === null ? "INVÁLIDO" : ok.length ? "ENCONTRADO" : todos.length ? "EXCLUÍDO PELOS FILTROS" : "NÃO LOCALIZADO", noBanco: todos.length, nosFiltros: ok.length, repetida };
  });
  const registros = [...escolhidos].sort((a, b) => a - b).map((i) => recs[i]);
  // Situação atual: a última GRD de cada taxonomia + REV em toda a base, não só nos filtros (como no app).
  const chaves = new Set(registros.map((r) => chaveRevisao(r).join("\u0001"))), grupos = new Map();
  for (const r of recs) {
    const k = chaveRevisao(r).join("\u0001");
    if (!chaves.has(k)) continue;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r);
  }
  const atual = [...grupos.keys()].sort().map((k) => {
    const rs = grupos.get(k), grds = [...new Set(rs.map((r) => chaveGrd(r.raw[2])))];
    const ult = grds.length && grds.every((g) => /^\d+$/.test(g)) ? grds.reduce((a, b) => (Number(b) > Number(a) ? b : a)) : grds.length === 1 ? grds[0] : "";
    const [b, v] = k.split("\u0001");
    return { base: b, rev: v, tag: rs[0].tag, grd: /^\d+$/.test(ult) ? ult.padStart(5, "0") : ult, status: rs[0].latest,
      fonte: [...new Set(rs.filter((r) => chaveGrd(r.raw[2]) === ult).map(estadoFonte))].sort().join(" / ") || "REVISAR", n: rs.length };
  });
  return { modo, registros, atual, achados, quando: new Date() };
}

// ---------- Tela ----------
const abasConsulta = (aba) => `<div class="abas abas-consulta">${["Consulta individual", "Consulta em lote"].map((a) =>
  `<button class="aba-btn${a === aba ? " on" : ""}" data-consulta="${a}">${ico(a === "Consulta em lote" ? "layers" : "search")}${a}</button>`).join("")}</div>`;
function ligarAbasConsulta() {
  document.querySelectorAll("#conteudo [data-consulta]").forEach((b) => (b.onclick = () => {
    if (b.classList.contains("on")) return;
    if (b.dataset.consulta === "Consulta em lote") { desenharLote(); guardarOpcoes("Central de consulta", { lote: true }); }
    else desenharConsulta();
  }));
}
const assinaturaLote = (L = loteEstado) => JSON.stringify([L.colar, L.colar ? L.colado : L.arquivo?.nome ?? "", L.colar ? "" : L.aba, L.coluna.trim().toUpperCase(), L.primeira,
  L.modo, L.modo === "Taxonomia + REV" ? L.colRev.trim().toUpperCase() : "", L.filtros]);
function desenharLote() {
  const L = loteEstado, f = L.filtros, recs = base.consulta.records;
  const discs = ["Todas", ...new Set(recs.map((r) => r.raw[7]).filter(Boolean))];
  const sts = ["Todos", ...new Set(recs.map((r) => r.per_grd).filter(Boolean))];
  const atuais = ["Todos", ...new Set(recs.map((r) => r.latest).filter(Boolean))];
  const marcado = (v) => (v ? " checked" : "");
  const abasArq = L.arquivo?.abas || [];
  $("conteudo").innerHTML = `<div class="pagina" style="gap:7px">
    ${secao("Central de consulta", "Consulta em lote • lista pesquisada de uma vez na base publicada • o arquivo é lido só neste aparelho")}
    ${abasConsulta("Consulta em lote")}
    <div class="superficie filtros lote-filtros" data-tour="filtros" style="padding:8px">
      <label>Origem da lista<select id="l-origem">${opcoes(["Arquivo Excel", "Colar lista"], L.colar ? "Colar lista" : "Arquivo Excel")}</select></label>
      <div class="lote-arquivo"${L.colar ? " hidden" : ""}><input id="l-arquivo" type="file" accept=".xlsx,.xlsm,.csv,.txt" hidden>
        <button class="btn" id="l-importar">${ico("files")}Importar Excel</button><span class="mudo" id="l-nome" title="${esc(L.arquivo?.nome || "")}">${esc(L.arquivo?.nome || "Nenhuma lista selecionada")}</span></div>
      <label${L.colar ? " hidden" : ""}>Aba<select id="l-aba"${abasArq.length ? "" : " disabled"}>${abasArq.length ? abasArq.map((a) => `<option value="${esc(a.nome)}"${a.nome === L.aba ? " selected" : ""}>${esc(a.nome)}${a.oculta ? " (oculta)" : ""}</option>`).join("") : "<option>—</option>"}</select></label>
      <label>Coluna dos itens<input id="l-col" type="text" value="${esc(L.coluna)}" maxlength="3" style="width:78px;min-width:0" placeholder="Ex.: A"></label>
      <label>Primeira linha<input id="l-prim" type="number" min="1" max="1048576" value="${L.primeira}" style="width:96px"></label>
      <label>Modo de pesquisa<select id="l-modo">${opcoes(MODOS_LOTE, L.modo)}</select></label>
      <label title="Usada só no modo Taxonomia + REV">Coluna REV<input id="l-rev" type="text" value="${esc(L.colRev)}" maxlength="3" style="width:78px;min-width:0"${L.modo === "Taxonomia + REV" ? "" : " disabled"}></label>
      <span class="lote-quebra"></span>
      <label>Disciplina da pasta<select id="l-disc">${opcoes(discs, f.disc)}</select></label>
      <label>Status desta GRD<select id="l-status">${opcoes(sts, f.status)}</select></label>
      <label>Status atual<select id="l-atual">${opcoes(atuais, f.situacao)}</select></label>
      <label class="chk"><input id="l-conf" type="checkbox"${marcado(f.conf)}>Incluir conflitantes</label>
      <label class="chk" title="${esc(DICA_ULT_REV)}"><input id="l-ultrev" type="checkbox"${marcado(f.ultRev)}>Somente última revisão</label>
      <label class="chk" title="${esc(DICA_ULT_ENVIO)}"><input id="l-ultenvio" type="checkbox"${marcado(f.ultEnvio)}>Último envio</label>
      <span class="esp"></span>
      <button class="btn" id="l-limpar">Limpar filtros</button>
      <button class="btn primario" id="l-ir">${ico("search")}Pesquisar lote</button>
    </div>
    <textarea id="l-colado" class="lote-colado" rows="5" spellcheck="false"${L.colar ? "" : " hidden"}
      placeholder="Cole aqui a lista, um item por linha (pode copiar direto do Excel). Para Taxonomia + REV, cole as duas colunas: taxonomia e REV.">${esc(L.colado)}</textarea>
    <div class="mudo pequeno" id="l-previa"></div>
    <div class="linha" data-tour="contagem"><span class="mudo" id="contagem"></span><span class="esp"></span>
      <select id="l-visao" class="lote-visao" title="O que mostrar na tabela">${opcoes(VISOES_LOTE, L.visao)}</select>
      <div class="paginas" id="paginas"></div>${botoesCopiar}
      <button class="btn primario" id="l-exportar" hidden>${ico("export")}Exportar todas as abas</button></div>
    <div class="tabela-caixa" id="caixa"></div>
    <pre class="detalhe" id="detalhe"></pre></div>`;
  ligarAbasConsulta();
  const ler = () => {
    L.coluna = $("l-col").value; L.primeira = Math.max(1, Math.min(1048576, Number($("l-prim").value) || 1)); L.modo = $("l-modo").value;
    L.colRev = $("l-rev").value; L.colado = $("l-colado").value; if (!L.colar && L.arquivo) L.aba = $("l-aba").value;
    Object.assign(f, { disc: $("l-disc").value, status: $("l-status").value, situacao: $("l-atual").value, conf: $("l-conf").checked, ultRev: $("l-ultrev").checked, ultEnvio: $("l-ultenvio").checked });
  };
  const contar = () => {
    const R = L.resultado, ct = $("contagem"), exp = $("l-exportar"), mudou = R && L.assinatura !== assinaturaLote();
    if (!R) ct.textContent = L.colar || L.arquivo ? "Escolha a coluna e o modo e clique em Pesquisar lote." : "Importe a lista em Excel (ou cole a lista) e pesquise o lote.";
    else if (mudou) ct.textContent = "Filtros ou lista alterados: pesquise novamente antes de exportar.";
    else {
      const n = {};
      R.achados.forEach((a) => (n[a.estado] = (n[a.estado] || 0) + 1));
      ct.textContent = `${fmt(R.achados.length)} entradas  ·  ${fmt(R.registros.length)} ocorrências  ·  ${fmt(n["NÃO LOCALIZADO"] || 0)} não localizadas  ·  ${fmt(n["EXCLUÍDO PELOS FILTROS"] || 0)} filtradas  ·  ${fmt(n["INVÁLIDO"] || 0)} inválidas`;
    }
    exp.hidden = !podeExportar();
    exp.disabled = !R || mudou;
    exp.title = !R ? "Pesquise o lote primeiro" : mudou ? "Pesquise novamente: a exportação usa a pesquisa que está na tela" : "CONSOLIDADO, SITUAÇÃO ATUAL, NÃO LOCALIZADOS, RESUMO e ENTRADAS";
  };
  const mostrar = (pag = 0) => {
    const R = L.resultado, v = (L.visao = $("l-visao").value);
    contar();
    if (v === "Ocorrências") tabela(CAB_CONSULTA, R ? R.registros : [], celulasConsulta, pag, mostrar, (r) => ($("detalhe").textContent = detalheRegistro(r)));
    else if (v === "Situação atual") tabela(CAB_SITUACAO, R ? R.atual : [], (s) => [[s.base], [s.rev], [s.tag], [s.grd], [nfDaGrd(s.grd)], [s.status, 1], [s.fonte, 1], [String(s.n)]], pag, mostrar,
      (s) => ($("detalhe").textContent = s ? `${s.base}  |  REV ${s.rev}  |  TAG ${s.tag || "—"}\nÚltima GRD: ${s.grd || "—"}  •  Status: ${s.status || "—"}  •  Fonte: ${s.fonte}  •  ${s.n} ocorrência(s) na base\nA situação atual considera a última GRD em toda a base, não só nos filtros.` : "Selecione uma taxonomia."));
    else {
      const lista = R ? R.achados.filter((a) => v === "Todas as entradas" || a.estado !== "ENCONTRADO") : [];
      tabela(CAB_ENTRADAS, lista, (a) => [[String(a.linha)], [a.valor], [a.rev], [a.estado, 1], [String(a.noBanco)], [String(a.nosFiltros)], [a.repetida ? "SIM" : "NÃO"], [a.erro]], pag, mostrar,
        (a) => ($("detalhe").textContent = a ? `Linha ${a.linha}: ${a.valor}${a.rev ? "  •  REV " + a.rev : ""}\n${a.estado}  •  ${a.noBanco} na base  •  ${a.nosFiltros} nos filtros${a.repetida ? "  •  entrada repetida" : ""}${a.erro ? "\n" + a.erro : ""}`
          : "Selecione uma entrada. EXCLUÍDO PELOS FILTROS = existe na base, mas os filtros da pesquisa a deixaram de fora."));
    }
    contar();
  };
  const previa = async () => {
    const el = $("l-previa");
    try {
      let linhas = null;
      if (L.colar) linhas = L.colado.trim() ? lerTextoLote(L.colado) : null;
      else if (L.arquivo) linhas = await L.arquivo.linhas(L.arquivo.abas.find((a) => a.nome === L.aba) || L.arquivo.abas[0]);
      if (!linhas) { el.textContent = L.colar ? "" : "Selecione um arquivo .xlsx ou .xlsm (também aceita .csv)."; return; }
      const prim = [...linhas.keys()].sort((a, b) => a - b).slice(0, 5), cols = Math.min(6, Math.max(0, ...prim.map((n) => linhas.get(n).length)));
      const partes = [];
      for (let j = 0; j < cols; j++) { const c = prim.map((n) => linhas.get(n)[j]).find((x) => x && x.v !== ""); partes.push(`${colunaExcel(j)}: ${String(c?.v ?? "").slice(0, 65)}`); }
      el.textContent = `Prévia: ${partes.join("  |  ")}  •  ${fmt(linhas.size)} linha(s) com dados`;
    } catch (e) { el.textContent = "Não foi possível ler a aba: " + (e?.message || e); }
  };
  const pesquisar = async () => {
    ler();
    try {
      const c = numeroColuna(L.coluna), r = L.modo === "Taxonomia + REV" ? numeroColuna(L.colRev) : 0;
      if (!c) throw new Error("Coluna dos itens inválida (use a letra da coluna, ex.: A).");
      if (L.modo === "Taxonomia + REV" && !r) throw new Error("Informe a coluna REV.");
      if (r && r === c) throw new Error("A coluna REV deve ser diferente da coluna de taxonomia.");
      let linhas;
      if (L.colar) {
        if (!L.colado.trim()) throw new Error("Cole a lista (um item por linha).");
        linhas = lerTextoLote(L.colado);
      } else {
        if (!L.arquivo) throw new Error("Importe a lista em Excel primeiro.");
        carregando("Lendo a lista…");
        await new Promise((ok) => setTimeout(ok, 30));
        linhas = await L.arquivo.linhas(L.arquivo.abas.find((a) => a.nome === L.aba) || L.arquivo.abas[0]);
      }
      carregando("Pesquisando o lote…");
      await new Promise((ok) => setTimeout(ok, 30));
      L.resultado = executarLote(entradasLote(linhas, c, L.primeira, r), L.modo, { ...f });
      L.assinatura = assinaturaLote();
      aviso(`Consulta concluída: ${fmt(L.resultado.registros.length)} ocorrência(s), ${fmt(L.resultado.achados.length)} entrada(s).`);
    } catch (e) {
      aviso(e?.message || String(e), 6000);
    } finally {
      carregando("");
    }
    mostrar(0);
  };
  $("l-origem").onchange = () => {
    ler(); L.colar = $("l-origem").value === "Colar lista";
    if (L.colar && L.primeira === 2 && !L.colado.trim()) L.primeira = 1;
    else if (!L.colar && L.primeira === 1) L.primeira = 2;
    desenharLote();
  };
  $("l-importar").onclick = () => $("l-arquivo").click();
  $("l-arquivo").onchange = async () => {
    const arq = $("l-arquivo").files[0];
    if (!arq) return;
    ler();
    carregando("Lendo a lista…");
    try {
      const buf = await arq.arrayBuffer();
      if (/\.(xlsx|xlsm)$/i.test(arq.name)) {
        const x = await lerExcelLote(buf);
        L.arquivo = { nome: arq.name, ...x };
        L.aba = (x.abas.find((a) => !a.oculta) || x.abas[0]).nome;
      } else if (/\.(csv|txt)$/i.test(arq.name)) {
        const aba = { nome: "texto", oculta: false, linhas: lerTextoLote(decodificarTexto(buf)) };
        L.arquivo = { nome: arq.name, abas: [aba], linhas: async (a) => a.linhas };
        L.aba = "texto";
      } else throw new Error("use um arquivo .xlsx, .xlsm ou .csv (o .xls antigo precisa ser salvo de novo como .xlsx no Excel).");
      L.resultado = null;
    } catch (e) {
      aviso("Não foi possível ler a lista: " + (e?.message || e), 7000);
    } finally {
      carregando("");
    }
    desenharLote();
  };
  $("l-aba").onchange = () => { ler(); previa(); contar(); };
  $("l-modo").onchange = () => { ler(); $("l-rev").disabled = L.modo !== "Taxonomia + REV"; contar(); };
  ["l-col", "l-prim", "l-rev"].forEach((id) => $(id).addEventListener("input", () => { ler(); contar(); }));
  ["l-col", "l-rev"].forEach((id) => $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") pesquisar(); }));
  let atraso;
  $("l-colado").addEventListener("input", () => { ler(); contar(); clearTimeout(atraso); atraso = setTimeout(previa, 300); });
  ["l-disc", "l-status", "l-atual", "l-conf"].forEach((id) => $(id).addEventListener("change", () => { ler(); contar(); }));
  // Critérios alternativos, como na consulta individual: marcar um desmarca o outro.
  $("l-ultrev").addEventListener("change", () => { if ($("l-ultrev").checked) $("l-ultenvio").checked = false; ler(); contar(); });
  $("l-ultenvio").addEventListener("change", () => { if ($("l-ultenvio").checked) $("l-ultrev").checked = false; ler(); contar(); });
  $("l-visao").onchange = () => mostrar(0);
  $("l-ir").onclick = pesquisar;
  $("l-limpar").onclick = () => {
    L.filtros = { ...FILTROS_LOTE }; L.visao = VISOES_LOTE[0]; limparColunas(); desenharLote();
    if (L.resultado) $("l-ir").click();
  };
  $("l-exportar").onclick = exportarLote;
  previa();
  mostrar(0);
}
async function exportarLote() {
  const L = loteEstado, R = L.resultado;
  if (!R || L.assinatura !== assinaturaLote()) return;
  if (!podeExportar()) { aviso("Exportação não está habilitada no perfil Visualizador."); return; }
  if (R.registros.some((r) => r.conflict) && !confirm("Exportar registros conflitantes identificados para auditoria?")) return;
  // Aba CONSOLIDADO no formato escolhido (anexo do e-mail, tela ou modelo); as demais abas saem com as colunas delas.
  const comRegistro = R.registros.length > 0;
  const formato = await escolherFormato({ nome: "Consulta_Lote", cab: CAB_LOTE_EXCEL, comRegistro, n: R.registros.length,
    nota: "O formato vale para a aba CONSOLIDADO; as abas SITUAÇÃO ATUAL, NÃO LOCALIZADOS, RESUMO e ENTRADAS continuam com as colunas delas." });
  if (!formato) return;
  carregando("Gerando o arquivo do Excel…");
  await new Promise((ok) => setTimeout(ok, 30));
  try {
    const agora = new Date(), d = (n) => String(n).padStart(2, "0");
    const arquivo = `Consulta_Lote_${agora.getFullYear()}${d(agora.getMonth() + 1)}${d(agora.getDate())}_${d(agora.getHours())}${d(agora.getMinutes())}${d(agora.getSeconds())}.xlsx`;
    const entrada = (a) => [a.linha, a.valor, a.rev, a.estado, a.noBanco, a.nosFiltros, a.repetida ? "SIM" : "NÃO", a.erro];
    const n = (s) => R.achados.filter((a) => a.estado === s).length, f = L.filtros;
    const resumo = [
      ["Arquivo importado", L.colar ? "Lista colada na tela" : L.arquivo?.nome ?? ""], ["Aba", L.colar ? "—" : L.aba], ["Coluna", L.coluna.trim().toUpperCase()],
      ["Primeira linha", L.primeira], ["Coluna REV", R.modo === "Taxonomia + REV" ? L.colRev.trim().toUpperCase() : ""], ["Modo", R.modo],
      ["Exportado em", `${d(agora.getDate())}/${d(agora.getMonth() + 1)}/${agora.getFullYear()} ${d(agora.getHours())}:${d(agora.getMinutes())}:${d(agora.getSeconds())}`],
      ["Exportado por", sessao?.usuario ?? ""], ["Base publicada na nuvem em", pub?.criada_em ? quandoLocal(pub.criada_em) : "—"],
      ["Formato da aba CONSOLIDADO", formato.rotulo],
      ["Entradas", R.achados.length], ["Repetidas", R.achados.filter((a) => a.repetida).length], ["Ocorrências exportadas", R.registros.length], ["Taxonomias + REV atuais", R.atual.length],
      ...ESTADOS_LOTE.map((s) => [s, n(s)]),
      ["Filtro: Disciplina da pasta", f.disc], ["Filtro: Status desta GRD", f.status], ["Filtro: Status atual", f.situacao],
      ["Filtro: Incluir conflitantes", f.conf ? "Sim" : "Não"], ["Filtro: Somente última revisão", f.ultRev ? "Sim" : "Não"], ["Filtro: Último envio", f.ultEnvio ? "Sim" : "Não"],
      ["Nota", "Situação atual considera a última GRD de cada taxonomia + REV em todo o banco, não apenas nos filtros. Conflitos incluídos são dados de auditoria."],
      ["Consulta SIGEM", base?.consulta?.sigem_note ?? ""], ...(base?.consulta?.extra_notes || []).map((t) => ["Fonte complementar", t]),
    ];
    const cons = aplicarFormato(formato, CAB_LOTE_EXCEL, R.registros, valoresLoteExcel, comRegistro);
    if (cons.faltaram.length) resumo.push(["Colunas do modelo que esta exportação não tem", cons.faltaram.join(", ")]);
    const abas = [
      abaTabela("CONSOLIDADO", cons.cab, cons.matriz, { selecionada: true }),
      abaTabela("SITUAÇÃO ATUAL", CAB_SITUACAO, R.atual.map((s) => [s.base, s.rev, s.tag, s.grd, nfDaGrd(s.grd), s.status, s.fonte, s.n])),
      abaTabela("NÃO LOCALIZADOS", CAB_ENTRADAS, R.achados.filter((a) => a.estado !== "ENCONTRADO").map(entrada)),
      abaFiltro(resumo, "RESUMO"),
      abaTabela("ENTRADAS", CAB_ENTRADAS, R.achados.map(entrada)),
    ];
    baixarArquivo(await montarXlsx(abas), arquivo);
    aviso(`Exportado: ${arquivo} • cinco abas de resultados e auditoria`);
  } catch (e) {
    aviso("Não foi possível gerar o Excel: " + (e?.message || e));
  } finally {
    carregando("");
  }
}

const CATEGORIAS = ["Reprovação atual", "Recusa no SIGEM", "Adicionada manualmente", "Em análise atual", "Status atual a revisar", "Divergência de disciplina", "Disciplina não identificada",
  "Chave conflitante", "Erro de leitura", "Ausente pendente", "Validação da fonte", "Varredura incompleta"];
// Pendência operacional = o que AINDA está reprovado (última GRD do documento, entre todas as revisões)
// ou recusado no SIGEM. Em análise e status a revisar continuam consultáveis nas próprias categorias.
const OPERACIONAIS = ["Reprovação atual", "Recusa no SIGEM", "Adicionada manualmente"];
// Mesmo documento = disciplina + CÓDIGO DO RELATÓRIO + TAG (Tabela de Codificação dos Relatórios,
// ET-5290.00-22000-912-1LV-001): taxonomia C1N_RNEST_U12_<WBS>_<DISC>_<CÓDIGO>_<TAG>. Ignora a WBS e a
// pontuação, que às vezes são digitadas diferente (".3.1.1.1", "CN1", "213_SE" x "213-SE").
const soLetrasNumeros = (t) => String(t ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function chaveDocumento(t) {
  const s = String(t ?? "").toUpperCase().split("_").map((x) => x.trim());
  for (let i = 3; i + 2 < s.length; i++)
    if (/^[A-Z]{3}$/.test(s[i])) return `${s[i]}|${soLetrasNumeros(s[i + 1])}|${soLetrasNumeros(s.slice(i + 2).join("_"))}`;
  return "?" + soLetrasNumeros(t);
}
// Ordem das revisões (conferida na base): 0 → A → B → C → D. Sufixos como "_CORRIGIDOS" não mudam o nível.
function nivelRev(v) {
  const s = String(v ?? "").trim().toUpperCase().replace(/[_\s-]*COR+IGIDOS?$/, "");
  if (/^\d+$/.test(s)) return Number(s);
  if (/^[A-Z]{1,2}$/.test(s)) return 1000 + (s.length - 1) * 26 + s.charCodeAt(s.length - 1) - 64;
  return null;
}
const pendCache = new WeakMap();
function pendenciasSite() {
  if (pendCache.has(base)) return pendCache.get(base);
  // Ocorrências APROVADAS de cada documento (pela chave do código do relatório).
  const aprovadas = new Map();
  for (const r of base.consulta.records) {
    if (r.conflict || r.per_grd !== "APROVADO") continue;
    const g = chaveGrd(r.raw[2]);
    if (!/^\d+$/.test(g)) continue;
    const k = chaveDocumento(baseDe(r));
    if (!aprovadas.has(k)) aprovadas.set(k, []);
    aprovadas.get(k).push({ grd: Number(g), rev: String(r.raw[1] ?? ""), nivel: nivelRev(r.raw[1]), tax: r.raw[0] });
  }
  const retiradas = [], lista = [];
  for (const p of base.pending) {
    if (p.category === "Reprovação atual") {
      const ident = Array.isArray(p.identity) ? p.identity : [];
      const grdP = Math.max(...String(p.grd).split(",").map((g) => Number(chaveGrd(g))).filter(Number.isFinite));
      const nivelP = nivelRev(ident[1] ?? "");
      // Fora da lista quando o mesmo documento foi aprovado numa GRD posterior OU numa revisão superior.
      const ok = (aprovadas.get(chaveDocumento(ident[0] || p.tax)) || [])
        .filter((a) => a.grd > grdP || (a.nivel !== null && nivelP !== null && a.nivel > nivelP))
        .sort((a, b) => b.grd - a.grd)[0];
      if (ok) {
        const motivo = ok.grd > grdP ? "aprovado numa GRD posterior" : "aprovado em revisão superior";
        retiradas.push({ ...p, aprovadoEm: `${motivo}: GRD ${padGrd(ok.grd)} • REV ${ok.rev || "—"} • ${ok.tax}` });
        continue;
      }
    }
    lista.push(p);
  }
  for (const d of base.deliveries || []) {
    if (d.state !== "RECUSADO SIGEM" || !d.record) continue;
    const r = d.record;
    lista.push({ category: "Recusa no SIGEM", docBase: baseDe(r), discipline: r.raw[7], grd: padGrd(r.raw[2]), tax: r.raw[0], tag: r.tag,
      status: d.sigem_status || "RECUSADO SIGEM", comment: r.raw[5] || "", detail: `Aprovado na última GRD (REV ${r.raw[1] ?? "—"}), mas recusado no SIGEM. ${d.reason || ""}`.trim(), path: r.path });
  }
  const res = { lista, retiradas };
  pendCache.set(base, res);
  return res;
}

// ---------- Ajustes manuais (tabela pendencias_ajustes na nuvem, iguais para toda a equipe) ----------
// remover: esconde a pendência daquele documento (disciplina|código|TAG) naquela GRD; reprovação nova em
// outra GRD volta a aparecer. adicionar: põe um documento na lista. Desfazer = apagar o ajuste.
let ajustesPend = { estado: "nao-carregado", itens: [] };
const PODE_AJUSTAR_PEND = () => ["Administrador", "Supervisor"].includes(sessao?.papel);
const grdsChave = (g) => String(g ?? "").split(",").map((x) => chaveGrd(x)).filter(Boolean).sort().join(",");
const chavePend = (p) => chaveDocumento(p.docBase || (Array.isArray(p.identity) && p.identity[0]) || p.tax);
async function carregarAjustesPend() {
  try {
    const itens = await api("GET", "/rest/v1/pendencias_ajustes?select=id,acao,chave,grd,taxonomia,rev,disciplina,motivo,usuario,criado_em&order=criado_em.desc&limit=5000");
    ajustesPend = { estado: "ok", itens: Array.isArray(itens) ? itens : [] };
  } catch (e) {
    ajustesPend = { estado: e && e.status === 404 ? "sem-tabela" : "erro", itens: [] };
  }
}
const quandoAjuste = (a) => { const d = new Date(a.criado_em); return isNaN(d) ? "" : d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }); };
// Lista final da Central: regra automática + ajustes manuais.
function pendenciasFinais() {
  const { lista, retiradas } = pendenciasSite();
  const remov = new Map(ajustesPend.itens.filter((a) => a.acao === "remover").map((a) => [`${a.chave}#${grdsChave(a.grd)}`, a]));
  const removidas = [], final = [];
  for (const p of lista) {
    const a = OPERACIONAIS.includes(p.category) ? remov.get(`${chavePend(p)}#${grdsChave(p.grd)}`) : null;
    if (a) removidas.push({ ...p, ajuste: a }); else final.push(p);
  }
  for (const a of ajustesPend.itens.filter((x) => x.acao === "adicionar")) {
    const s = String(separarRevisao(a.taxonomia || "", a.rev || "")[0]).split("_");
    final.push({ category: "Adicionada manualmente", discipline: a.disciplina || "Não identificada", grd: a.grd ? padGrd(chaveGrd(a.grd)) : "",
      tax: a.taxonomia, tag: s.length > 6 ? s.slice(6).join("_") : "", status: "MANUAL", comment: a.motivo,
      detail: `Adicionada manualmente por ${a.usuario || "—"} em ${quandoAjuste(a)}${a.rev ? ` • REV ${a.rev}` : ""}. Motivo: ${a.motivo}`, ajuste: a });
  }
  return { lista: final, retiradas, removidas };
}
async function gravarAjustePend(corpo) {
  await api("POST", "/rest/v1/pendencias_ajustes", corpo, "return=minimal");
  await carregarAjustesPend();
}
async function desfazerAjustePend(id) {
  await api("DELETE", `/rest/v1/pendencias_ajustes?id=eq.${Number(id)}`);
  await carregarAjustesPend();
}
const erroAjuste = (e) => (e && e.status === 404 ? "A tabela de ajustes ainda não existe na nuvem (falta executar o fase8_pendencias_e_grds.sql)."
  : e && (e.status === 401 || e.status === 403) ? "Seu perfil não pode ajustar pendências (só Administrador e Supervisor), ou a área está em manutenção."
  : e && e.status === 409 ? "Esse ajuste já existe." : "Não foi possível gravar na nuvem: " + (e?.message || "erro desconhecido"));

function desenharPendencias({ categoria = "Operacionais" } = {}) {
  $("conteudo").innerHTML = `<div class="pagina" style="gap:9px">
    ${secao("Central de pendências", "Pendência = reprovado na última GRD do documento (todas as revisões) ou recusado no SIGEM • demais alertas nas categorias", recarregarBtn)}
    <div class="superficie filtros" data-tour="filtros" style="padding:10px;max-width:1080px">
      <label>Categoria<select id="p-cat" style="min-width:234px">${opcoes(["Operacionais", "Todas", ...CATEGORIAS], categoria)}</select></label>
      <label>Disciplina<select id="p-disc" style="min-width:170px">${opcoes(["Todas", "ELÉTRICA", "INSTRUMENTAÇÃO", "Múltiplas", "Não identificada"])}</select></label>
      <label style="flex:1">Pesquisar<input id="p-termo" type="search" placeholder="Taxonomia, TAG, GRD ou texto"></label>
      <button class="btn primario" id="p-ir">${ico("search")}Filtrar</button>
      <button class="btn" id="p-limpar">Limpar filtros</button>
    </div>
    <div class="linha pend-ajustes" id="p-ajustes"></div>
    <div class="superficie pend-painel" id="p-painel" hidden></div>
    <div class="linha" data-tour="contagem"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div>${botoesCopiar}${botaoExportar("Pendencias")}</div>
    <div class="tabela-caixa" id="caixa"></div>
    <pre class="detalhe" id="detalhe"></pre></div>`;
  const pode = PODE_AJUSTAR_PEND();
  let selecionada = null;
  const painel = $("p-painel");
  const fecharPainel = () => { painel.hidden = true; painel.innerHTML = ""; };
  // Barra dos ajustes manuais: remover a selecionada, adicionar, ver/desfazer os ajustes.
  const barra = () => {
    const n = ajustesPend.itens.length, est = ajustesPend.estado;
    const removivel = selecionada && OPERACIONAIS.includes(selecionada.category) && selecionada.category !== "Adicionada manualmente";
    $("p-ajustes").innerHTML = (pode ? `<button class="btn" id="p-remover" ${removivel && est === "ok" ? "" : "disabled"} title="Selecione uma pendência na tabela">${ico("cross")}Remover da lista</button>
      <button class="btn" id="p-adicionar" ${est === "ok" ? "" : "disabled"}>${ico("plus")}Adicionar pendência</button>` : "")
      + `<button class="btn" id="p-ver-ajustes" ${est === "ok" ? "" : "disabled"}>Ajustes manuais (${fmt(n)})</button>`
      + `<span class="mudo">${est === "carregando" || est === "nao-carregado" ? "Carregando ajustes manuais…" : est === "sem-tabela" ? "Ajustes manuais ainda não ativados na nuvem." : est === "erro" ? "Ajustes manuais indisponíveis (sem conexão com a nuvem)." : pode ? "Remover e adicionar valem para toda a equipe e exigem um motivo." : ""}</span>`;
    const rem = $("p-remover"), add = $("p-adicionar"), ver = $("p-ver-ajustes");
    if (rem) rem.onclick = formRemover;
    if (add) add.onclick = formAdicionar;
    if (ver) ver.onclick = verAjustes;
  };
  const executar = async (botao, acao) => {
    botao.disabled = true;
    try { await acao(); fecharPainel(); aplicar(0); }
    catch (e) { aviso(erroAjuste(e), 7000); botao.disabled = false; }
  };
  function formRemover() {
    const p = selecionada; if (!p) return;
    painel.hidden = false;
    painel.innerHTML = `<h3 class="sec">Remover da lista de pendências</h3>
      <div class="mudo">${esc(p.tax)} • ${esc(p.category)} • GRD ${esc(p.grd)}<br>Some da lista para toda a equipe. Se o documento for reprovado de novo em outra GRD, volta a aparecer. Dá para desfazer em "Ajustes manuais".</div>
      <label>Motivo (obrigatório)<textarea id="pa-motivo" rows="2" maxlength="500" placeholder="Ex.: aprovado no SIGEM em 10/12; reprovação já tratada com a fiscalização"></textarea></label>
      <div class="linha"><button class="btn primario" id="pa-ok">Remover</button><button class="btn" id="pa-cancelar">Cancelar</button></div>`;
    $("pa-cancelar").onclick = fecharPainel;
    $("pa-ok").onclick = () => {
      const motivo = $("pa-motivo").value.trim();
      if (motivo.length < 3) { aviso("Escreva o motivo da remoção."); return; }
      executar($("pa-ok"), () => gravarAjustePend({ acao: "remover", chave: chavePend(p), grd: grdsChave(p.grd), taxonomia: String(p.tax || "").slice(0, 300),
        rev: String((Array.isArray(p.identity) && p.identity[1]) || "").slice(0, 20), disciplina: String(p.discipline || "").slice(0, 40), motivo }));
    };
    $("pa-motivo").focus();
  }
  function formAdicionar() {
    painel.hidden = false;
    painel.innerHTML = `<h3 class="sec">Adicionar pendência manualmente</h3>
      <div class="filtros pend-form">
        <label style="flex:2">Taxonomia (obrigatória)<input id="pa-tax" list="pa-sug" maxlength="300" placeholder="C1N_RNEST_U12_…"></label>
        <label>REV<input id="pa-rev" maxlength="20" style="max-width:80px"></label>
        <label>GRD<input id="pa-grd" maxlength="40" style="max-width:110px" placeholder="00123"></label>
        <label>Disciplina<select id="pa-disc">${opcoes(["ELÉTRICA", "INSTRUMENTAÇÃO", "Não identificada"])}</select></label>
      </div>
      <datalist id="pa-sug"></datalist>
      <div class="mudo" id="pa-info">Digite a taxonomia: se ela existir na base, REV, GRD e disciplina são preenchidas com a última GRD.</div>
      <label>Motivo (obrigatório)<textarea id="pa-motivo" rows="2" maxlength="500" placeholder="Ex.: fiscalização pediu nova emissão; aguardando correção"></textarea></label>
      <div class="linha"><button class="btn primario" id="pa-ok">Adicionar</button><button class="btn" id="pa-cancelar">Cancelar</button></div>`;
    $("pa-cancelar").onclick = fecharPainel;
    const recs = base.consulta.records;
    let atrasoSug;
    $("pa-tax").addEventListener("input", () => {
      clearTimeout(atrasoSug);
      atrasoSug = setTimeout(() => {
        const t = $("pa-tax").value.trim().toUpperCase();
        if (t.length < 4) return;
        const achados = recs.filter((r) => String(r.raw[0]).toUpperCase().includes(t)).slice(0, 400);
        $("pa-sug").innerHTML = [...new Set(achados.map((r) => r.raw[0]))].slice(0, 30).map((x) => `<option value="${esc(x)}">`).join("");
        const exatos = recs.filter((r) => String(r.raw[0]).toUpperCase() === t);
        if (!exatos.length) { $("pa-info").textContent = "Taxonomia não encontrada na base: confira a digitação (pode adicionar mesmo assim)."; return; }
        const ult = exatos.reduce((a, r) => (Number(chaveGrd(r.raw[2])) || 0) > (Number(chaveGrd(a.raw[2])) || 0) ? r : a);
        $("pa-rev").value = String(ult.raw[1] ?? ""); $("pa-grd").value = padGrd(chaveGrd(ult.raw[2]));
        if (["ELÉTRICA", "INSTRUMENTAÇÃO"].includes(ult.raw[7])) $("pa-disc").value = ult.raw[7];
        $("pa-info").textContent = `Na base: última GRD ${padGrd(chaveGrd(ult.raw[2]))} • REV ${ult.raw[1] ?? "—"} • ${ult.per_grd}.`;
      }, 250);
    });
    $("pa-ok").onclick = () => {
      const tax = $("pa-tax").value.trim(), rev = $("pa-rev").value.trim(), motivo = $("pa-motivo").value.trim();
      if (tax.length < 5) { aviso("Informe a taxonomia."); return; }
      if (motivo.length < 3) { aviso("Escreva o motivo."); return; }
      executar($("pa-ok"), () => gravarAjustePend({ acao: "adicionar", chave: chaveDocumento(separarRevisao(tax, rev)[0]), grd: grdsChave($("pa-grd").value),
        taxonomia: tax, rev, disciplina: $("pa-disc").value, motivo }));
    };
    $("pa-tax").focus();
  }
  function verAjustes() {
    painel.hidden = false;
    const itens = ajustesPend.itens;
    painel.innerHTML = `<div class="linha"><h3 class="sec">Ajustes manuais (${fmt(itens.length)})</h3><span class="esp"></span><button class="btn" id="pa-cancelar">Fechar</button></div>
      ${itens.length ? `<div class="pend-ajustes-lista">${itens.map((a) => `<div class="pend-ajuste">
        <div><b>${a.acao === "remover" ? "Removida" : "Adicionada"}</b> • ${esc(a.taxonomia || a.chave)}${a.grd ? ` • GRD ${esc(a.grd.split(",").map(padGrd).join(", "))}` : ""}${a.rev ? ` • REV ${esc(a.rev)}` : ""}
        <div class="mudo">${esc(a.usuario || "—")} em ${esc(quandoAjuste(a))} • Motivo: ${esc(a.motivo)}</div></div>
        ${pode ? `<button class="btn" data-desfazer="${Number(a.id)}">Desfazer</button>` : ""}</div>`).join("")}</div>` : `<div class="mudo">Nenhum ajuste manual.</div>`}`;
    $("pa-cancelar").onclick = fecharPainel;
    painel.querySelectorAll("[data-desfazer]").forEach((b) => (b.onclick = () => {
      if (confirm("Desfazer este ajuste? Vale para toda a equipe.")) executar(b, () => desfazerAjustePend(b.dataset.desfazer)).then(verAjustes);
    }));
  }
  const aplicar = (pag = 0) => {
    const c = $("p-cat").value, d = $("p-disc").value, tm = dobrar($("p-termo").value.trim());
    const { lista: todas, retiradas, removidas } = pendenciasFinais();
    const passa = (p) => (d === "Todas" || p.discipline === d)
      && (!tm || [p.category, p.discipline, p.grd, p.tax, p.tag, p.status, p.comment, p.detail, nfPendencia(p)].some((v) => dobrar(v).includes(tm)));
    const lista = todas.filter((p) => (c === "Todas" || (c === "Operacionais" && OPERACIONAIS.includes(p.category)) || c === p.category) && passa(p));
    const ret = ["Todas", "Operacionais", "Reprovação atual"].includes(c) ? retiradas.filter(passa) : [];
    $("contagem").innerHTML = `${fmt(lista.length)} ${c === "Operacionais" ? "pendência(s): reprovadas na última GRD ou recusadas no SIGEM" : "alerta(s) no filtro"}`
      + (ret.length ? ` • <a href="#" id="p-retiradas">${fmt(ret.length)} reprovação(ões) fora da lista: documento já aprovado</a>` : "")
      + (removidas.filter(passa).length && c !== "Adicionada manualmente" ? ` • <a href="#" id="p-removidas">${fmt(removidas.filter(passa).length)} removida(s) manualmente</a>` : "");
    const verRem = $("p-removidas");
    if (verRem) verRem.onclick = (e) => { e.preventDefault(); verAjustes(); painel.scrollIntoView({ behavior: "smooth", block: "nearest" }); };
    const verRet = $("p-retiradas");
    if (verRet) verRet.onclick = (e) => {
      e.preventDefault();
      $("detalhe").textContent = "Reprovações fora da lista porque o MESMO documento (disciplina + código do relatório + TAG) "
        + "foi aprovado numa GRD posterior ou numa revisão superior (0 → A → B → C), mesmo com a taxonomia digitada diferente:\n\n"
        + ret.map((p) => `${p.tax} | REV ${Array.isArray(p.identity) ? p.identity[1] ?? "—" : "—"} | reprovado na GRD ${p.grd}\n   → ${p.aprovadoEm}`).join("\n");
      $("detalhe").scrollIntoView({ behavior: "smooth", block: "nearest" });
    };
    tabela(["Categoria", "Disciplina", "GRD", "Nota fiscal", "Taxonomia completa", "TAG", "Status", "Comentário"], lista,
      (p) => [[p.category], [p.discipline], [p.grd], [nfPendencia(p)], [p.tax], [p.tag || String(p.path || "").split(/[\\/]/).pop()], [p.status, 1], [p.comment]],
      pag, aplicar,
      (p) => {
        selecionada = p; barra();
        $("detalhe").textContent = p ? `${p.tax || p.tag || p.category} | ${p.status} | GRD ${p.grd}${nfPendencia(p) ? ` | NF ${nfPendencia(p)}` : ""}\n${p.detail || ""}\nComentário: ${p.comment || "—"}` : "Selecione uma pendência.";
      });
  };
  let atraso;
  $("p-termo").addEventListener("input", () => { clearTimeout(atraso); atraso = setTimeout(() => aplicar(0), 250); });
  ["p-cat", "p-disc"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  $("p-ir").onclick = () => aplicar(0);
  $("p-limpar").onclick = () => { limparColunas(); desenharPendencias(); };
  if (ajustesPend.estado === "nao-carregado") ajustesPend.estado = "carregando";
  aplicar(0);
  carregarAjustesPend().then(() => { if ($("p-ajustes")) aplicar(0); });
}

// ---------------- Demais áreas (somente leitura, com os dados publicados) ----------------
const discOpcoes = ["Todas", "ELÉTRICA", "INSTRUMENTAÇÃO"];
const contagemLinha = (nomeExp) => `<div class="linha" data-tour="contagem"><span class="mudo" id="contagem"></span><span class="esp"></span><div class="paginas" id="paginas"></div>${botoesCopiar}${nomeExp ? botaoExportar(nomeExp) : ""}</div>`;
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
      && (!tm || [x.record.raw[0], x.record.tag, x.record.raw[2], x.sigem_status, x.reason, nfDe(x.record)].some((v) => dobrar(v).includes(tm))));
    $("contagem").textContent = `${fmt(lista.length)} item(ns) no filtro • ${fmt(ds.length)} aprovados no último envio`;
    // Mesmas colunas do app (operacional.DELIVERY_HEAD); recusa só quando o SIGEM recusou esta REV.
    const stRecusa = statusRecusaEnvio;
    tabela(["Taxonomia", "REV", "GRD", "Nota fiscal", "TAG", "Disciplina", "Classificação SIGEM", "Status SIGEM desta REV", "Última REV postada", "Critério", "Arquivo original", "Controle de envio", "Linha SIGEM", "Status SGP", ...CAB_COMPLEMENTOS], lista,
      (x) => [[x.record.raw[0]], [x.record.raw[1]], [padGrd(x.record.raw[2])], [nfDe(x.record)], [x.record.tag], [x.record.raw[7]], [x.state, 1], [x.sigem_status], [revPostada(x.record)], [x.reason], [fonteExibida(x.record)], [liberacao(x)], [x.evidence_line ?? ""], [x.record.extra?.sgp?.text ?? ""], ...celulasComplemento(x.record, stRecusa(x))],
      pag, aplicar,
      (x) => ($("detalhe").textContent = x ? `${liberacao(x)} | ${x.reason || "—"}\n${x.record.raw[0]} | REV ${x.record.raw[1]} | GRD ${padGrd(x.record.raw[2])}${nfDe(x.record) ? ` | NF ${nfDe(x.record)}` : ""}\nSIGEM: ${x.sigem_status || "—"}  •  Linha: ${x.evidence_line ?? "—"}  •  SGP: ${x.record.extra?.sgp?.text || "—"}\n${textoRevPostada(x.record)}\nArquivo original: ${fonteExibida(x.record)}\n${detalheComplementos(x.record, stRecusa(x))}` : "Selecione um item. A situação reflete a Consulta Geral importada, não acesso ao SIGEM ao vivo."),
      // Fila do SIGEM não tem "Status atual": o Comentário vem depois do status desta tela.
      { cab: ["Comentário"], valores: (x) => [x.record.raw[5] ?? ""], depois: "Status SIGEM desta REV" });
  };
  ["s-estado", "s-disc"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  comAtraso($("s-termo"), () => aplicar(0));
  $("s-limpar").onclick = () => { limparColunas(); desenharSigem(); };
  $("conteudo").querySelectorAll("[data-filtro]").forEach((el) => (el.onclick = () => {
    const v = el.dataset.filtro.split("|")[1];
    $("s-estado").value = $("s-estado").value === v ? "Todos" : v; aplicar(0);
  }));
  aplicar(0);
}

// Rastreabilidade: tudo o que a base conhece de uma TAG, em ordem de GRD.
const ABAS_RASTRO = ["Linha do tempo por TAG", "Mudanças de status"];
function ligarAbasRastro() {
  $("conteudo").querySelectorAll(".abas .aba-btn").forEach((b) => (b.onclick = () => desenharRastreabilidade({ aba: b.dataset.aba })));
}
function desenharMudancas() {
  const ESTADOS = ["Todos", "APROVADO", "REPROVADO", "EM ANÁLISE", "REVISAR"];
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Rastreabilidade", "Mudanças de status dos documentos entre a base atual e uma publicação anterior")}
    ${abas(ABAS_RASTRO, "Mudanças de status")}
    <div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label>Comparar com<select id="m-contra" style="min-width:230px"><option>Carregando publicações…</option></select></label>
      <label>Tipo<select id="m-tipo">${opcoes(["Todos", ...TIPOS_MUDANCA], "Mudou de status")}</select></label>
      <label>Status agora<select id="m-para">${opcoes(ESTADOS)}</select></label>
      <label>Disciplina<select id="m-disc">${opcoes(discOpcoes)}</select></label>
      <label style="flex:1">Pesquisar<input id="m-termo" type="search" placeholder="TAG, taxonomia, GRD ou comentário"></label>
      <button class="btn" id="m-tempo" disabled>Ver linha do tempo</button>
    </div>
    <div class="mudo" id="m-nota"></div>
    ${contagemLinha("Mudancas_status")}${corpoTabela}</div>`;
  ligarAbasRastro();
  let itens = [], contra = null, sel = null, pubs = [];
  const balde = (e) => (["APROVADO", "REPROVADO", "EM ANÁLISE"].includes(e) ? e : e ? "REVISAR" : "");
  const aplicar = (pag = 0) => {
    const t = $("m-tipo").value, p = $("m-para").value, d = $("m-disc").value, tm = dobrar($("m-termo").value.trim());
    const lista = itens.filter((x) => (t === "Todos" || x.tipo === t) && (p === "Todos" || balde(x.para) === p)
      && (d === "Todas" || x.pasta === d) && (!tm || dobrar([x.tag, x.tax, x.grdDe, x.grdPara, x.comentario, x.de, x.para, nfDaGrd(x.grdPara || x.grdDe)].join(" ")).includes(tm)));
    const cont = {}; itens.forEach((x) => (cont[x.tipo] = (cont[x.tipo] || 0) + 1));
    $("contagem").textContent = contra ? `${fmt(lista.length)} no filtro • desde ${quandoLocal(contra.criada_em)}: ${TIPOS_MUDANCA.map((k) => `${k.toLowerCase()} ${fmt(cont[k] || 0)}`).join(" • ")}` : "";
    tabela(["Tipo", "TAG", "Taxonomia", "REV", "Disciplina", "Antes", "Agora", "Comentário", "GRD antes", "GRD agora", "Nota fiscal"], lista,
      (x) => [[x.tipo], [x.tag], [x.tax], [x.rev], [x.disc], [x.de || "—", 1], [x.para || "—", 1], [x.comentario], [x.grdDe], [x.grdPara], [nfDaGrd(x.grdPara || x.grdDe)]],
      pag, aplicar, (x) => {
        sel = x; $("m-tempo").disabled = !x || !x.tag;
        $("detalhe").textContent = x ? `${x.tax} | ${x.tipo}\nAntes: ${x.de || "—"} (GRD ${x.grdDe || "—"}${x.revDe ? `, REV ${x.revDe}` : ""})  →  Agora: ${x.para || "—"} (GRD ${x.grdPara || "—"}, REV ${x.rev || "—"})\nComentário: ${x.comentario || "—"}` : "Selecione uma mudança.";
      });
  };
  const calcular = async () => {
    const pasta = $("m-contra").value;
    contra = pubs.find((p) => p.pasta === pasta) || null;
    if (!contra) { itens = []; aplicar(0); return; }
    $("contagem").textContent = "Comparando as bases… (alguns segundos na primeira vez)";
    $("caixa").innerHTML = "";
    try {
      itens = mudStatus.contra?.pasta === pasta && mudStatus.itens.length ? mudStatus.itens : await calcularMudancas(contra);
    } catch (e) { itens = []; aviso("Não foi possível baixar a publicação anterior: " + (e.message || "erro"), 7000); }
    if ($("m-contra")) aplicar(0);
  };
  ["m-tipo", "m-para", "m-disc"].forEach((id) => $(id).addEventListener("change", () => aplicar(0)));
  comAtraso($("m-termo"), () => aplicar(0));
  $("m-tempo").onclick = () => sel && desenharRastreabilidade({ termo: sel.tag });
  $("m-contra").addEventListener("change", calcular);
  (async () => {
    try { pubs = await listarPublicacoes(); } catch { pubs = []; }
    if (!$("m-contra")) return;
    const anteriores = pubs.filter((p) => p.pasta !== pub.pasta);
    if (!anteriores.length) { $("m-contra").innerHTML = "<option>Nenhuma publicação anterior na nuvem</option>"; $("m-contra").disabled = true; $("contagem").textContent = ""; return; }
    const padrao = (mudStatus.contra && anteriores.find((p) => p.pasta === mudStatus.contra.pasta)) || anteriores[0];
    $("m-contra").innerHTML = anteriores.map((p, i) => `<option value="${esc(p.pasta)}" ${p === padrao ? "selected" : ""}>${esc(quandoLocal(p.criada_em))}${i === 0 ? " (anterior)" : ""}${mudStatus.contra?.pasta === p.pasta ? " (sua última visita)" : ""}</option>`).join("");
    $("m-nota").textContent = `Base atual: publicada em ${quandoLocal(pub.criada_em)}. A nuvem guarda as 10 últimas publicações.${mudStatus.nota ? " " + mudStatus.nota : ""}`;
    await calcular();
    gravarVistoStatus(pub.pasta);   // visto: o próximo aviso conta a partir desta base
  })();
}
function desenharRastreabilidade({ termo = "", aba = "Linha do tempo por TAG" } = {}) {
  if (aba === "Mudanças de status") { desenharMudancas(); return; }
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
    ${abas(ABAS_RASTRO, "Linha do tempo por TAG")}
    <div class="superficie filtros" data-tour="filtros" style="padding:8px">
      <label style="flex:1">TAG / documento<input id="r-termo" type="search" placeholder="Digite a TAG (ex.: MCE-19-0002)" value="${esc(termo)}"></label>
      <label>Disciplina<select id="r-disc">${opcoes(discOpcoes)}</select></label>
      <button class="btn" id="r-voltar" hidden>${ico("back")}Voltar à lista</button>
      <button class="btn" id="r-volt" hidden title="O Volt resume esta TAG em uma frase: situação, GRD, REV, SIGEM, SGP e o último comentário">${ico("bot")}Perguntar ao Volt</button>
      <button class="btn" id="r-imprimir" hidden title="Dossiê desta TAG numa página limpa: imprima ou escolha &quot;Salvar como PDF&quot;">${ico("imprimir")}Imprimir / PDF</button>
    </div>
    <div class="mudo" id="r-titulo"></div>
    ${contagemLinha("Rastreabilidade")}${corpoTabela}</div>`;
  const lista = (pag = 0) => {
    escolhida = null; $("r-voltar").hidden = true; $("r-volt").hidden = true; $("r-imprimir").hidden = true; $("r-titulo").textContent = "Clique numa TAG para ver a linha do tempo completa.";
    guardarOpcoes("Rastreabilidade", { termo: $("r-termo").value.trim() });
    const tm = dobrar($("r-termo").value.trim()), d = $("r-disc").value;
    const tags = [...porTag.entries()].filter(([k, rs]) => (!tm || dobrar(k).includes(tm)) && (d === "Todas" || rs.some((r) => r.raw[7] === d)));
    $("contagem").textContent = `${fmt(tags.length)} TAG(s) no filtro • ${fmt(porTag.size)} na base`;
    tabela(["TAG / documento", "Disciplina", "Taxonomias", "GRDs", "Notas fiscais", "Ocorrências", "Maior GRD conhecida", "Situação atual"], tags,
      ([k, rs]) => {
        const grds = [...new Set(rs.map((r) => chaveGrd(r.raw[2])))].filter((g) => /^\d+$/.test(g)).map(Number);
        const sit = situacaoAtual().get(baseDe(rs[0]))?.balde || "";
        return [[k], [rotuloDisc(rs.map((r) => r.raw[7]))], [new Set(rs.map(baseDe)).size], [new Set(rs.map((r) => chaveGrd(r.raw[2]))).size], [nfsDe(rs)], [rs.length], [grds.length ? padGrd(Math.max(...grds)) : "—"], [sit, 1]];
      }, pag, lista, (x) => { if (x) linhaTempo(x[0]); });
  };
  const linhaTempo = (k, pag = 0) => {
    escolhida = k; $("r-voltar").hidden = false; $("r-volt").hidden = !disponivel("Assistente Inteligente"); $("r-imprimir").hidden = false;
    guardarOpcoes("Rastreabilidade", { termo: k });
    const rs = [...porTag.get(k)].sort((a, b) => (Number(chaveGrd(a.raw[2])) || 0) - (Number(chaveGrd(b.raw[2])) || 0));
    $("r-titulo").innerHTML = `<b style="color:var(--amber2)">${esc(k)}</b> • linha do tempo por GRD`;
    $("contagem").textContent = `${fmt(rs.length)} ocorrência(s)`;
    // Linha do tempo com as evidências complementares, como em qt_rastreabilidade.
    tabela(["GRD", "Nota fiscal", "Taxonomia completa", "REV", "Disciplina", "Status da GRD", "Status atual", "Comentário", "Status SIGEM", "Última REV postada", "Fonte", "Tipo", "Status SGP", ...CAB_COMPLEMENTOS], rs,
      (r) => [[padGrd(r.raw[2])], [nfDe(r)], [r.raw[0]], [r.raw[1]], [r.raw[7]], [r.per_grd, 1], [r.latest, 1], [r.raw[5]], [r.sigem ?? ""], [revPostada(r)], [estadoFonte(r), 1], [r.conflict ? "CONFLITO" : "CONSOLIDADO", 1], [r.extra?.sgp?.text ?? ""], ...celulasComplemento(r, r.sigem)],
      pag, (p) => linhaTempo(k, p),
      (r) => ($("detalhe").textContent = detalheRegistro(r)));
  };
  comAtraso($("r-termo"), () => lista(0));
  $("r-disc").addEventListener("change", () => lista(0));
  $("r-voltar").onclick = () => lista(0);
  $("r-volt").onclick = () => escolhida && perguntarAoVolt(`TAG ${escolhida}`);
  $("r-imprimir").onclick = () => escolhida && imprimirDossieTag(escolhida, porTag.get(escolhida));
  ligarAbasRastro();
  const exato = String(termo).trim().toUpperCase();
  if (exato && porTag.has(exato)) linhaTempo(exato); else lista(0);
}

// ---------------- Impressão / PDF (18/12/2026) ----------------
// O conteúdo vai para #impressao e só ele sai no papel (CSS @media print com body.imprimindo); o nome do
// arquivo sugerido no "Salvar como PDF" é o título do documento. Ctrl+P nas outras telas também sai limpo
// (sem menu, topo, rodapé e Volt; tabelas sem rolagem).
function imprimirHtml(titulo, html) {
  let el = $("impressao");
  if (!el) { el = document.createElement("div"); el.id = "impressao"; document.body.appendChild(el); }
  el.innerHTML = html;
  document.body.classList.add("imprimindo");
  const tituloAntes = document.title;
  const fim = () => { document.body.classList.remove("imprimindo"); el.innerHTML = ""; document.title = tituloAntes; removeEventListener("afterprint", fim); };
  addEventListener("afterprint", fim);
  document.title = titulo;
  setTimeout(() => { try { window.print(); } catch { fim(); } }, 60);
}
function imprimirDossieTag(k, registros) {
  if (!registros?.length) return;
  const rs = [...registros].sort((a, b) => (Number(chaveGrd(a.raw[2])) || 0) - (Number(chaveGrd(b.raw[2])) || 0));
  const grds = [...new Set(rs.map((r) => chaveGrd(r.raw[2])))], num = grds.filter((g) => /^\d+$/.test(g)).map(Number);
  const sit = situacaoAtual().get(baseDe(rs[0]))?.balde || "—", ult = rs[rs.length - 1];
  const dado = (rot, val) => `<div class="imp-dado"><span>${esc(rot)}</span><b>${esc(val || "—")}</b></div>`;
  const agora = new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  imprimirHtml(`Dossie TAG ${k}`, `<div class="imp-cab"><div><div class="imp-kicker">GRD | CENTRO DE CONTROLE · CONTROLE DA QUALIDADE · ELÉTRICA E INSTRUMENTAÇÃO</div>
      <h1>Dossiê da TAG ${esc(k)}</h1><div class="imp-sub">Linha do tempo por GRD, com o que a base publicada sabe deste documento.</div></div><div class="imp-chip">GRD</div></div>
    <div class="imp-resumo">${dado("Situação atual", sit)}${dado("Disciplina", rotuloDisc(rs.map((r) => r.raw[7])))}${dado("Ocorrências", fmt(rs.length))}${dado("GRDs", fmt(grds.length))}
      ${dado("Maior GRD", num.length ? padGrd(Math.max(...num)) : "—")}${dado("Notas fiscais", nfsDe(rs))}${dado("Última REV postada", revPostada(ult))}${dado("Status SGP", ult.extra?.sgp?.text ?? "")}</div>
    <h2>Linha do tempo</h2>
    <table class="imp-tab"><thead><tr><th>GRD</th><th>NF</th><th>Taxonomia completa</th><th>REV</th><th>Status da GRD</th><th>Status atual</th><th>Status SIGEM</th><th>Comentário</th></tr></thead><tbody>
      ${rs.map((r) => `<tr><td>${esc(padGrd(r.raw[2]))}</td><td>${esc(nfDe(r))}</td><td class="imp-tax">${esc(r.raw[0])}</td><td>${esc(r.raw[1])}</td><td${classeStatus(r.per_grd)}>${esc(r.per_grd)}</td><td${classeStatus(r.latest)}>${esc(r.latest)}</td><td>${esc(r.sigem ?? "")}</td><td>${esc(r.raw[5] ?? "")}</td></tr>`).join("")}</tbody></table>
    <div class="imp-rodape">Base publicada em ${esc(quandoLocal(pub?.criada_em))} · gerado em ${esc(agora)} por ${esc(sessao?.usuario || "")} · documento de consulta: confira sempre a base mais recente no GRD.</div>`);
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
  carregandoArea(area, "Carregando " + titulo.toLowerCase() + "…");
  let dados;
  try { dados = await baixarSecao(nome); } catch (e) { aviso(e.message); dados = null; } finally { carregando(""); }
  if (atual !== area) return;  // o usuário já foi para outra área
  if (!dados) {
    $("conteudo").innerHTML = `<div class="pagina">${secao(titulo, sub, recarregarBtn)}<div class="superficie">${estadoVazio("alerta", "Dados indisponíveis", "Esta publicação não traz esta parte, o seu perfil não tem permissão ou a internet caiu. Clique em Recarregar para tentar de novo.", recarregarBtn, "erro")}</div></div>`;
    ligarConteudo(); return;
  }
  desenhar(dados);
}

// Emissões (qt_operacional.EmissionsPage), consulta.
// ---------- Registro de GRDs (tabela grd_registro na nuvem, preenchida à mão pela equipe) ----------
let grdReg = { estado: "nao-carregado", itens: [] };
const SITUACOES_GRD = ["Emitida", "Utilizada", "Cancelada"];
const DISC_GRD = ["ELÉTRICA", "INSTRUMENTAÇÃO", "TELECOM", "OUTRA"];
const podeRegistrarGrd = () => ["Administrador", "Supervisor", "Operador"].includes(sessao?.papel);
const podeExcluirGrd = () => ["Administrador", "Supervisor"].includes(sessao?.papel);
async function carregarGrdReg() {
  try {
    const itens = await api("GET", "/rest/v1/grd_registro?select=*&order=numero.desc&limit=20000");
    const lista = Array.isArray(itens) ? itens : [];
    // A justificativa do cancelamento chega com o fase13_grd_cancelada.sql; sem registros, tenta e o banco responde.
    grdReg = { estado: "ok", itens: lista, comMotivo: !lista.length || "motivo_cancelamento" in lista[0] };
  } catch (e) {
    grdReg = { estado: e && e.status === 404 ? "sem-tabela" : "erro", itens: [] };
  }
}
const SEM_FASE13 = "A justificativa do cancelamento ainda não está ativada na nuvem (falta executar o fase13_grd_cancelada.sql).";
const erroGrdReg = (e) => (e && e.status === 404 ? "O registro de GRDs ainda não existe na nuvem (falta executar o fase8_pendencias_e_grds.sql)."
  : e && e.status === 400 && /justificativa/i.test(e.detalhe || "") ? e.detalhe
  : e && e.status === 400 && /motivo_cancelamento/i.test(e.detalhe || "") ? SEM_FASE13
  : e && (e.status === 401 || e.status === 403) ? "Seu perfil não pode alterar o registro de GRDs, ou a área Emissões está em manutenção."
  : e && e.status === 409 ? "Já existe registro para esse número de GRD." : "Não foi possível gravar na nuvem: " + (e?.message || "erro desconhecido"));
const grdsNaBase = () => new Set(base.consulta.records.map((r) => chaveGrd(r.raw[2])).filter((g) => /^\d+$/.test(g)).map(Number));
const dataBr = (d) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10).split("-").reverse().join("/") : "");
const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function formGrd(painel, item, proximo, aoSalvar) {
  const novo = !item, x = item || { numero: proximo, disciplina: "ELÉTRICA", data_emissao: hojeIso(), descricao: "", caminho: "", situacao: "Emitida", observacao: "" };
  painel.hidden = false;
  painel.innerHTML = `<h3 class="sec">${novo ? "Registrar GRD emitida" : "Editar GRD " + padGrd(x.numero)}</h3>
    <div class="filtros pend-form">
      <label>GRD nº<input id="gr-num" type="number" min="1" max="999999" value="${esc(x.numero ?? "")}" ${novo ? "" : "disabled"} style="max-width:120px"></label>
      ${novo ? `<label title="Para registrar uma faixa de números de uma vez">Até o nº (opcional)<input id="gr-ate" type="number" min="1" max="999999" style="max-width:120px"></label>` : ""}
      <label>Disciplina<select id="gr-disc">${opcoes(DISC_GRD, x.disciplina || "ELÉTRICA")}</select></label>
      <label>Data de emissão<input id="gr-data" type="date" value="${esc(x.data_emissao || "")}"></label>
      <label>Situação<select id="gr-sit">${opcoes(SITUACOES_GRD, x.situacao)}</select></label>
    </div>
    <label>Descrição<input id="gr-desc" maxlength="300" value="${esc(x.descricao)}" placeholder="Ex.: RIR painéis SE-1200 • 12 documentos"></label>
    <label>Caminho (pasta ou arquivo)<input id="gr-cam" maxlength="500" value="${esc(x.caminho)}" placeholder="Ex.: ...\\2. GRD's ONE DRIVE\\2. Elétrica\\GRD 00480-2026 - RIR"></label>
    <label>Observação<textarea id="gr-obs" rows="2" maxlength="1000">${esc(x.observacao)}</textarea></label>
    <label id="gr-motivo-rot" hidden>Justificativa do cancelamento (obrigatória)<textarea id="gr-motivo" rows="2" maxlength="500" placeholder="Ex.: GRD emitida em duplicidade com a 00481; documentos reenviados nela.">${esc(x.motivo_cancelamento || "")}</textarea></label>
    <div class="linha"><button class="btn primario" id="gr-ok">${novo ? "Registrar" : "Salvar"}</button><button class="btn" id="gr-cancelar">Cancelar</button></div>`;
  const verMotivo = () => { $("gr-motivo-rot").hidden = $("gr-sit").value !== "Cancelada"; };
  $("gr-sit").onchange = () => { verMotivo(); if (!$("gr-motivo-rot").hidden) $("gr-motivo").focus(); };
  verMotivo();
  $("gr-cancelar").onclick = () => { painel.hidden = true; painel.innerHTML = ""; };
  $("gr-ok").onclick = async () => {
    const corpo = { disciplina: $("gr-disc").value, data_emissao: $("gr-data").value || null, situacao: $("gr-sit").value,
      descricao: $("gr-desc").value.trim(), caminho: $("gr-cam").value.trim(), observacao: $("gr-obs").value.trim() };
    if (corpo.situacao === "Cancelada") {
      if (!grdReg.comMotivo) { aviso(SEM_FASE13, 7000); return; }
      const motivo = $("gr-motivo").value.trim();
      if (motivo.length < 5) { aviso("Informe a justificativa do cancelamento (mínimo 5 caracteres)."); $("gr-motivo").focus(); return; }
      corpo.motivo_cancelamento = motivo;
    }
    const b = $("gr-ok");
    try {
      if (novo) {
        const ini = Number($("gr-num").value), fim = Number($("gr-ate").value || ini);
        if (!Number.isInteger(ini) || ini < 1 || ini > 999999) { aviso("Informe o número da GRD."); return; }
        if (!Number.isInteger(fim) || fim < ini || fim - ini >= 200) { aviso("Faixa inválida: o 'até' deve ser maior ou igual ao número, com no máximo 200 GRDs."); return; }
        const ja = new Set(grdReg.itens.map((g) => g.numero)), nums = [];
        for (let k = ini; k <= fim; k++) if (!ja.has(k)) nums.push(k);
        if (!nums.length) { aviso("Esse(s) número(s) já estão registrados."); return; }
        if (nums.length > 1 && !confirm(`Registrar ${nums.length} GRDs (${padGrd(nums[0])} a ${padGrd(nums[nums.length - 1])}) com os mesmos dados?`)) return;
        b.disabled = true;
        await api("POST", "/rest/v1/grd_registro", nums.map((numero) => ({ numero, ...corpo })), "return=minimal");
      } else {
        b.disabled = true;
        await api("PATCH", `/rest/v1/grd_registro?numero=eq.${Number(x.numero)}`, corpo, "return=minimal");
      }
      await carregarGrdReg();
      painel.hidden = true; painel.innerHTML = "";
      aviso(novo ? "GRD registrada." : "Registro atualizado.");
      aoSalvar();
    } catch (e) { aviso(erroGrdReg(e), 7000); b.disabled = false; }
  };
  (novo ? $("gr-num") : $("gr-desc")).focus();
}

// Clique numa linha de GRD (Numerações, Histórico ou Registro): logo abaixo da tabela aparece a opção de
// cancelar, com a justificativa obrigatória (o banco também exige, fase 13). GRD que ainda não está no
// Registro de GRDs entra nele já como Cancelada. info = { disciplina, data, descricao } da linha clicada.
function acoesGrdLinha(el, numero, info, aoMudar) {
  if (!el) return;
  const n = Number(numero);
  if (!Number.isInteger(n) || n < 1 || n > 999999) { el.hidden = true; el.innerHTML = ""; return; }
  const r = grdReg.itens.find((x) => x.numero === n), canc = r?.situacao === "Cancelada";
  const pode = podeRegistrarGrd(), ok = grdReg.estado === "ok";
  el.hidden = false;
  el.innerHTML = `<div class="linha" style="align-items:center;gap:10px;flex-wrap:wrap"><b>GRD ${padGrd(n)}</b>
      ${canc ? `<span style="color:${COR.red}"><b>Cancelada</b>${r.motivo_cancelamento ? " — " + esc(r.motivo_cancelamento) : " (sem justificativa registrada)"}</span>`
        : r ? `<span class="mudo">Registro: ${esc(r.situacao)}</span>` : ""}
      ${!pode ? "" : !ok ? `<span class="mudo">${grdReg.estado === "carregando" || grdReg.estado === "nao-carregado" ? "Carregando o registro de GRDs…" : grdReg.estado === "sem-tabela" ? "Registro de GRDs ainda não ativado na nuvem." : "Registro de GRDs indisponível (sem conexão com a nuvem)."}</span>`
        : canc ? `<button class="btn" id="ea-desfazer">Desfazer cancelamento</button>` : `<button class="btn" id="ea-cancelar">${ico("cross")}Cancelar esta GRD</button>`}
    </div><div id="ea-form"></div>`;
  const desfazer = el.querySelector("#ea-desfazer"), cancelar = el.querySelector("#ea-cancelar");
  if (desfazer) desfazer.onclick = async () => {
    const volta = grdsNaBase().has(n) ? "Utilizada" : "Emitida";
    if (!confirm(`Desfazer o cancelamento da GRD ${padGrd(n)}? Ela volta para "${volta}" e a justificativa é apagada.${r.motivo_cancelamento ? `\n\nJustificativa atual: ${r.motivo_cancelamento}` : ""}`)) return;
    desfazer.disabled = true;
    try {
      await api("PATCH", `/rest/v1/grd_registro?numero=eq.${n}`, { situacao: volta }, "return=minimal");
      await carregarGrdReg(); aviso(`GRD ${padGrd(n)}: cancelamento desfeito (${volta}).`); aoMudar(n);
    } catch (e) { aviso(erroGrdReg(e), 7000); desfazer.disabled = false; }
  };
  if (cancelar) cancelar.onclick = () => {
    if (!grdReg.comMotivo) { aviso(SEM_FASE13, 7000); return; }
    cancelar.disabled = true;
    const f = el.querySelector("#ea-form");
    f.innerHTML = `<div style="margin-top:8px;display:flex;flex-direction:column;gap:4px">
        <label for="ea-motivo">Justificativa do cancelamento da GRD ${padGrd(n)} (obrigatória)</label>
        <textarea id="ea-motivo" rows="3" maxlength="500" style="width:100%;box-sizing:border-box" placeholder="Ex.: GRD emitida em duplicidade com a 00481; documentos reenviados nela."></textarea></div>
      <div class="linha" style="align-items:center;gap:10px;margin-top:6px"><button class="btn primario" id="ea-ok" disabled>${ico("cross")}Confirmar cancelamento</button>
        <button class="btn" id="ea-voltar">Voltar</button><span class="mudo" id="ea-conta">0/500 • mínimo 5 caracteres</span></div>`;
    const campo = f.querySelector("#ea-motivo"), b = f.querySelector("#ea-ok");
    campo.oninput = () => { const k = campo.value.trim().length; f.querySelector("#ea-conta").textContent = `${k}/500${k < 5 ? " • mínimo 5 caracteres" : ""}`; b.disabled = k < 5; };
    f.querySelector("#ea-voltar").onclick = () => { f.innerHTML = ""; cancelar.disabled = false; };
    b.onclick = async () => {
      const motivo = campo.value.trim();
      if (motivo.length < 5) { aviso("Informe a justificativa do cancelamento (mínimo 5 caracteres)."); campo.focus(); return; }
      b.disabled = true;
      try {
        if (r) await api("PATCH", `/rest/v1/grd_registro?numero=eq.${n}`, { situacao: "Cancelada", motivo_cancelamento: motivo }, "return=minimal");
        else {
          const d = String(info?.disciplina || "").toUpperCase(), dt = String(info?.data || "").slice(0, 10);
          await api("POST", "/rest/v1/grd_registro", [{ numero: n, disciplina: DISC_GRD.includes(d) ? d : "", data_emissao: /^\d{4}-\d{2}-\d{2}$/.test(dt) ? dt : null,
            descricao: String(info?.descricao || "").slice(0, 300), situacao: "Cancelada", motivo_cancelamento: motivo }], "return=minimal");
        }
        await carregarGrdReg(); aviso(`GRD ${padGrd(n)} marcada como cancelada.`); aoMudar(n);
      } catch (e) { aviso(erroGrdReg(e), 7000); b.disabled = false; }
    };
    campo.focus(); f.scrollIntoView({ block: "nearest" });
  };
}

function desenharEmissoes() {
  comSecao("Emissões", "emissoes", "Controle de emissões", "Numeração única • Elétrica e Instrumentação • sequência contínua, sem reinício anual", (m) => {
    const n = (v) => (Array.isArray(v) ? v.length : v);
    let aba = "Numerações", grdSel = null, pagAtual = 0;
    grdReg.estado = "carregando";   // a cada abertura da área, relê o registro da nuvem (todas as abas mostram as canceladas)
    $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
      ${secao("Controle de emissões", "Numeração única • Elétrica e Instrumentação • sequência contínua, sem reinício anual", recarregarBtn)}
      <div class="mudo">${esc(m.note || "")}</div>
      <div class="grade-cartoes">
        ${cartao("Utilizadas", "files", COR.green, fmt(n(m.used)))}
        ${cartao("Lacunas até a maior GRD", "files", COR.gold, fmt(n(m.gaps)))}
        ${cartao("Primeira livre na base consultada", "files", COR.amber, m.next_number ? padGrd(m.next_number) : "—")}
      </div>
      ${abas(["Numerações", "Histórico de emissões", "Registro de GRDs"], aba)}
      <div class="superficie filtros" data-tour="filtros" style="padding:8px">
        <label id="e-sit-rot">Situação<select id="e-sit">${opcoes(["Todas", ...new Set((m.entries || []).map((x) => x.state))])}</select></label>
        <label id="e-rsit-rot" hidden>Situação<select id="e-rsit">${opcoes(["Todas", ...SITUACOES_GRD, "Emitida e já na base"])}</select></label>
        <label style="flex:1">Pesquisar<input id="e-termo" type="search" placeholder="Pesquisar GRD, disciplina ou origem"></label>
      </div>
      <div class="linha pend-ajustes" id="e-reg-barra" hidden></div>
      <div class="superficie pend-painel" id="e-reg-painel" hidden></div>
      ${contagemLinha("Emissoes")}<div class="tabela-caixa" id="caixa"></div>
      <div class="superficie" id="e-acoes" hidden style="padding:8px 12px"></div><pre class="detalhe" id="detalhe"></pre></div>`;
    const painelReg = $("e-reg-painel"), acoesEl = $("e-acoes");
    // Depois de cancelar ou desfazer: redesenha a mesma página da tabela e mantém a GRD à vista.
    const depoisDeMudar = (num) => {
      grdSel = null; aplicar(pagAtual);
      if (aba === "Registro de GRDs") barraReg();
      acoesGrdLinha(acoesEl, num, null, depoisDeMudar);
    };
    const acoes = (num, info) => acoesGrdLinha(acoesEl, num, info, depoisDeMudar);
    carregarGrdReg().then(() => { if (acoesEl.isConnected) aplicar(pagAtual); });
    // Barra do registro: registrar, editar, marcar utilizada, copiar caminho, excluir, marcar as que já estão na base.
    const barraReg = () => {
      const est = grdReg.estado, ok = est === "ok", g = grdSel, pode = podeRegistrarGrd();
      const naBase = grdsNaBase(), marcaveis = grdReg.itens.filter((x) => x.situacao === "Emitida" && naBase.has(x.numero));
      $("e-reg-barra").innerHTML = (pode ? `<button class="btn primario" id="gr-novo" ${ok ? "" : "disabled"}>${ico("plus")}Registrar GRD</button>
        <button class="btn" id="gr-editar" ${ok && g ? "" : "disabled"}>Editar</button>
        <button class="btn" id="gr-usar" ${ok && g && g.situacao !== "Cancelada" ? "" : "disabled"}>${g && g.situacao === "Utilizada" ? "Voltar para emitida" : "Marcar como utilizada"}</button>` : "")
        + `<button class="btn" id="gr-copiar" ${g && g.caminho ? "" : "disabled"}>Copiar caminho</button>`
        + (podeExcluirGrd() ? `<button class="btn" id="gr-excluir" ${ok && g ? "" : "disabled"}>${ico("cross")}Excluir</button>` : "")
        + (pode && marcaveis.length ? `<button class="btn" id="gr-auto" title="GRDs registradas como Emitida que já aparecem na base consolidada">Marcar ${fmt(marcaveis.length)} já na base como utilizadas</button>` : "")
        + `<span class="mudo">${est === "ok" ? "" : est === "sem-tabela" ? "Registro de GRDs ainda não ativado na nuvem." : est === "erro" ? "Registro indisponível (sem conexão com a nuvem)." : "Carregando o registro…"}</span>`;
      const ligar = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
      const recarregar = () => { grdSel = null; aplicar(0); };
      const proximo = () => Math.max(0, ...grdReg.itens.map((x) => x.numero), Number(m.max_used) || 0) + 1;
      ligar("gr-novo", () => formGrd(painelReg, null, proximo(), recarregar));
      ligar("gr-editar", () => g && formGrd(painelReg, g, 0, recarregar));
      ligar("gr-copiar", async () => { try { await navigator.clipboard.writeText(g.caminho); aviso("Caminho copiado. Cole no Explorador de Arquivos."); } catch { prompt("Copie o caminho:", g.caminho); } });
      const mudar = async (b, fn, msg) => { b.disabled = true; try { await fn(); await carregarGrdReg(); aviso(msg); recarregar(); } catch (e) { aviso(erroGrdReg(e), 7000); b.disabled = false; } };
      ligar("gr-usar", () => { const nova = g.situacao === "Utilizada" ? "Emitida" : "Utilizada";
        mudar($("gr-usar"), () => api("PATCH", `/rest/v1/grd_registro?numero=eq.${Number(g.numero)}`, { situacao: nova }, "return=minimal"), `GRD ${padGrd(g.numero)}: ${nova}.`); });
      ligar("gr-excluir", () => { if (confirm(`Excluir o registro da GRD ${padGrd(g.numero)}? Vale para toda a equipe e não dá para desfazer.`))
        mudar($("gr-excluir"), () => api("DELETE", `/rest/v1/grd_registro?numero=eq.${Number(g.numero)}`), `Registro da GRD ${padGrd(g.numero)} excluído.`); });
      ligar("gr-auto", () => { if (confirm(`Marcar como utilizadas ${marcaveis.length} GRD(s) registradas como Emitida que já aparecem na base?\n\n${marcaveis.slice(0, 30).map((x) => padGrd(x.numero)).join(", ")}${marcaveis.length > 30 ? " …" : ""}`))
        mudar($("gr-auto"), () => api("PATCH", `/rest/v1/grd_registro?numero=in.(${marcaveis.map((x) => Number(x.numero)).join(",")})`, { situacao: "Utilizada" }, "return=minimal"), `${marcaveis.length} GRD(s) marcadas como utilizadas.`); });
    };
    const aplicarRegistro = (pag = 0) => {
      const tm = dobrar($("e-termo").value.trim()), s = $("e-rsit").value, naBase = grdsNaBase();
      const lista = grdReg.itens.filter((x) => (s === "Todas" || x.situacao === s || (s === "Emitida e já na base" && x.situacao === "Emitida" && naBase.has(x.numero)))
        && (!tm || dobrar([padGrd(x.numero), x.situacao, x.disciplina, x.descricao, x.caminho, x.observacao, x.motivo_cancelamento || "", x.criado_por, nfRegistro(x)].join(" ")).includes(tm)));
      const c = {}; grdReg.itens.forEach((x) => (c[x.situacao] = (c[x.situacao] || 0) + 1));
      $("contagem").textContent = grdReg.estado === "ok" ? `${fmt(lista.length)} GRD(s) no filtro • registradas: ${fmt(grdReg.itens.length)} (${SITUACOES_GRD.map((k) => `${k.toLowerCase()}s ${fmt(c[k] || 0)}`).join(", ")})` : "";
      tabela(["GRD", "Nota fiscal", "Situação", "Disciplina", "Emissão", "Descrição", "Caminho", "Na base", "Atualizado por", "Justificativa do cancelamento"], lista,
        (x) => [[padGrd(x.numero)], [nfRegistro(x)], [x.situacao.toUpperCase(), 1], [x.disciplina], [dataBr(x.data_emissao)], [x.descricao], [x.caminho], [naBase.has(x.numero) ? "Sim" : "Não"], [`${x.atualizado_por || "—"} • ${quandoLocal(x.atualizado_em)}`],
          [x.situacao === "Cancelada" ? x.motivo_cancelamento || "—" : ""]],
        pag, aplicarRegistro, (x) => {
          grdSel = x; barraReg();
          acoes(x?.numero, x && { disciplina: x.disciplina, data: x.data_emissao, descricao: x.descricao });
          $("detalhe").textContent = x ? `GRD ${padGrd(x.numero)} | ${x.situacao} | ${x.disciplina || "—"} | Emissão: ${dataBr(x.data_emissao) || "—"}${nfRegistro(x) ? ` | NF ${nfRegistro(x)}` : ""}\n`
            + `Descrição: ${x.descricao || "—"}\nCaminho: ${x.caminho || "—"}\nObservação: ${x.observacao || "—"}\n`
            + (x.situacao === "Cancelada" ? `Justificativa do cancelamento: ${x.motivo_cancelamento || "— (cancelada antes da justificativa obrigatória)"} • cancelada por ${x.situacao_por || "—"} em ${quandoLocal(x.situacao_em)}\n` : "")
            + `Registrada por ${x.criado_por || "—"} em ${quandoLocal(x.criado_em)} • situação "${x.situacao}" por ${x.situacao_por || "—"} em ${quandoLocal(x.situacao_em)}`
            + `\nNa base consolidada: ${naBase.has(x.numero) ? "sim" : "não"}` : "Selecione uma GRD.";
        });
    };
    const cancelada = (num) => grdReg.itens.find((x) => x.numero === Number(num) && x.situacao === "Cancelada");
    const linhaCancelada = (num) => { const c = cancelada(num); return c ? `\nCANCELADA — ${c.motivo_cancelamento || "sem justificativa registrada"} (por ${c.situacao_por || "—"} em ${quandoLocal(c.situacao_em)})` : ""; };
    const aplicar = (pag = 0) => {
      const tm = dobrar($("e-termo").value.trim());
      pagAtual = pag; acoesEl.hidden = true; acoesEl.innerHTML = "";
      $("e-sit-rot").hidden = aba !== "Numerações";
      $("e-rsit-rot").hidden = $("e-reg-barra").hidden = aba !== "Registro de GRDs";
      if (aba !== "Registro de GRDs") { painelReg.hidden = true; painelReg.innerHTML = ""; }
      if (aba === "Registro de GRDs") {
        $("e-termo").placeholder = "Pesquisar GRD, descrição, caminho ou observação";
        if (grdReg.estado === "nao-carregado") { grdReg.estado = "carregando"; carregarGrdReg().then(() => { if (aba === "Registro de GRDs" && $("e-reg-barra")) aplicar(0); }); }
        aplicarRegistro(pag);
        return;
      }
      $("e-termo").placeholder = "Pesquisar GRD, disciplina ou origem";
      if (aba === "Numerações") {
        const s = $("e-sit").value;
        const lista = (m.entries || []).filter((x) => (s === "Todas" || x.state === s) && (!tm || dobrar([padGrd(x.number), x.state, x.discipline, x.origin, x.emission_date, x.reference].join(" ")).includes(tm)));
        $("contagem").textContent = `${fmt(lista.length)} números | Maior numeração utilizada: ${padGrd(m.max_used)}`;
        tabela(["GRD", "Nota fiscal", "Situação", "Disciplina", "Origem", "Data emissão", "Registrada em", "Referência"], lista,
          (x) => [[padGrd(x.number)], [nfDaGrd(x.number)], [cancelada(x.number) ? "CANCELADA" : x.state, 1], [x.discipline], [x.origin], [x.emission_date ?? ""], [quando(x.observed_at)], [x.reference ?? ""]],
          pag, aplicar, (x) => {
            acoes(x?.number, x && { disciplina: x.discipline, data: x.emission_date, descricao: x.reference });
            $("detalhe").textContent = x ? `GRD ${padGrd(x.number)} | ${x.state} | ${x.discipline || "—"}\nOrigem: ${x.origin || "—"}  •  Emissão: ${x.emission_date || "—"}\nReferência: ${x.reference || "—"}${linhaCancelada(x.number)}` : "Selecione um número.";
          });
      } else {
        const lista = (m.history || []).filter((r) => !tm || dobrar([padGrd(r[0]), ...r.slice(1)].join(" ")).includes(tm));
        $("contagem").textContent = `${fmt(lista.length)} evento(s) de emissão`;
        tabela(["GRD", "Nota fiscal", "Evento", "Disciplina", "Registrada em", "Data emissão", "Referência"], lista,
          (r) => [[padGrd(r[0])], [nfDaGrd(r[0])], [r[1]], [r[2]], [quando(r[3])], [r[4] ?? ""], [r[5] ?? ""]],
          pag, aplicar, (r) => {
            acoes(r?.[0], r && { disciplina: r[2], data: r[4], descricao: r[5] });
            $("detalhe").textContent = r ? `GRD ${padGrd(r[0])} | ${r[1]}\n${r[5] || ""}${linhaCancelada(r[0])}` : "Selecione um evento.";
          });
      }
    };
    $("conteudo").querySelectorAll(".aba-btn").forEach((b) => (b.onclick = () => {
      aba = b.dataset.aba; $("conteudo").querySelectorAll(".aba-btn").forEach((x) => x.classList.toggle("on", x === b)); aplicar(0);
    }));
    $("e-sit").addEventListener("change", () => aplicar(0));
    $("e-rsit").addEventListener("change", () => aplicar(0));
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
          && (!tm || [f.grd, f.tax, f.tag, f.detail, f.category, nfDaGrd(f.grd)].some((v) => dobrar(v).includes(tm))));
        $("contagem").textContent = `${fmt(lista.length)} achado(s) no filtro • ${fmt(fs.length)} no total`;
        tabela(["Criticidade", "Categoria", "Disciplina", "GRD", "Nota fiscal", "Taxonomia / TAG", "REV", "Evidência"], lista,
          (f) => [[f.severity, 1], [f.category], [f.discipline], [f.grd], [nfDaGrd(f.grd)], [f.tax || f.tag], [f.rev ?? ""], [f.detail]],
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
    $("a-limpar").onclick = () => { limparColunas(); ["a-sev", "a-cat", "a-disc"].forEach((id) => ($(id).value = "Todas")); $("a-termo").value = ""; aplicar(0); };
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
  let s = [0, .5, 1].map((f) => { const v = Math.round(lo + (hi - lo) * f); return `<line x1="${l}" x2="${r}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--line)" stroke-dasharray="4 4"/><text x="${l - 6}" y="${y(v) + 4}" style="fill:var(--muted)" font-size="10" text-anchor="end">${fmt(v)}</text>`; }).join("");
  for (const [nome, cor, pts] of series) {
    let seg = [];
    const flush = () => { if (seg.length > 1) s += `<polyline points="${seg.join(" ")}" fill="none" style="stroke:${cor}" stroke-width="2"/>`; seg = []; };
    // 3º item do ponto (opcional) = motivo de atenção: o ponto fica vazado e o motivo aparece ao passar o mouse.
    for (const [d, v, alerta] of pts) {
      if (v === null || v === undefined) { flush(); continue; }
      seg.push(`${x(d).toFixed(1)},${y(v).toFixed(1)}`);
      s += `<circle cx="${x(d)}" cy="${y(v)}" r="3" style="${alerta ? `fill:var(--panel);stroke:${cor};stroke-width:1.5` : `fill:${cor}`}"><title>${esc(`${nome} • ${d}: ${fmt(v)}${alerta ? " • atenção: " + alerta : ""}`)}</title></circle>`;
    }
    flush();
  }
  s += `<text x="${l}" y="${H - 8}" style="fill:var(--muted)" font-size="10">${dias[0]}</text><text x="${r}" y="${H - 8}" style="fill:var(--muted)" font-size="10" text-anchor="end">${dias[dias.length - 1]}</text>`;
  const comAlerta = series.some(([, , pts]) => pts.some((p) => p[2] && p[1] !== null && p[1] !== undefined));
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${s}</svg><div class="leg2">${series.map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("")}${comAlerta ? `<span class="mudo">○ dia com atenção (passe o mouse no ponto para ver o motivo)</span>` : ""}</div>`;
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
    $("i-graficos").innerHTML = `<div class="superficie bloco" style="min-height:0"><h3 class="sec">Situação documental</h3><div class="mudo">Estado último por taxonomia, entre revisões</div>${graficoDatas(IND_STATUS.map(([k, n, c]) => [n, c, obs.map((r) => [r.day, r.scopes[esc_]?.[k] ?? null, r.reliable ? "" : r.note || "observação com alerta"])]))}</div>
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
  $("i-limpar").onclick = () => { limparColunas(); $("i-esc").value = "Geral"; $("i-per").value = "Últimos 30 dias"; aplicar(0); };
  ligarConteudo();
  aplicar(0);
}

// Exportações: arquivos para Excel com os dados publicados, conforme as áreas do perfil.
// Exportações › Elétrica / Instrumentação: o mesmo arquivo do app (publicacao.export_discipline) —
// aba CONSOLIDADO com os registros consolidados da disciplina da pasta (sem conflitos), em ordem de
// GRD e taxonomia; colunas do app (com o comentário da conferência) mais as duas colunas novas do site.
// A coluna Arquivo fica oculta, como no app.
// Comentário logo depois do status atual ("Status última conferência"), padrão de todas as exportações
// do site desde 17/12/2026 (no app/notebook ele vinha depois de RP).
const CAB_DISCIPLINA = ["RIR", "REV", "GRD", "Nota fiscal", "AP", "RP", "Taxonomia sem revisão", "Status última conferência", "Comentário", "Status SIGEM",
  "Última REV postada", "Disciplina", "Arquivo", "Disciplina da taxonomia", "Validação da disciplina", "Situação da fonte", ...CAB_COMPLEMENTOS];
// Desde 21/12/2026 a coluna Arquivo fica visível, como no anexo dos e-mails (o formato vem da janela de escolha).
const nomeDisciplina = (disc) => (disc === "ELÉTRICA" ? "Consolidado_Eletrica" : "Consolidado_Instrumentacao");
const registrosDisciplina = (disc) => base.consulta.records.filter((r) => !r.conflict && r.raw[7] === disc);
function baixarDisciplina(disc, formato = null) {
  const ordem = (r) => { const g = chaveGrd(r.raw[2]); return /^\d+$/.test(g) ? [0, Number(g), ""] : [1, 0, g]; };
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const lista = registrosDisciplina(disc)
    .map((r) => [ordem(r), String(r.raw[0] ?? "").trim().toUpperCase(), r])
    .sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1] || cmp(a[0][2], b[0][2]) || cmp(a[1], b[1]))
    .map((x) => x[2]);
  return exportarExcel(nomeDisciplina(disc), CAB_DISCIPLINA, lista,
    (r) => [r.raw[0], r.raw[1], grdTxt(r.raw[2]), nfDe(r), r.raw[3], r.raw[4], separarRevisao(r.raw[0], r.raw[1])[0], r.latest, r.raw[5], r.sigem ?? "", revPostada(r),
      r.raw[7], fonteExibida(r), r.raw[10], r.raw[11], r.raw[12], ...complementos(r, r.sigem)],
    [["Filtros", `Disciplina da pasta: ${disc} • registros consolidados (conflitos ficam de fora, como no app)`]],
    { aba: "CONSOLIDADO", altura: 32, formato });
}
// Exportações › Elétrica / Instrumentação na pasta de controle do OneDrive, como o app fazia
// (<pasta de controle>\Exportacoes\<Disciplina>\<AAAA-MM-DD>): o notebook gera o arquivo com a mesma
// função do app e grava na pasta do dia. Só para a conta habilitada no notebook: a ponte publica o
// espelho "exportar:<usuario>", que só a própria conta lê, e confere a conta de novo no pedido.
// As demais contas baixam o arquivo no navegador, como antes.
const NOME_DISC = { "ELÉTRICA": "Elétrica", "INSTRUMENTAÇÃO": "Instrumentação" };
let exportaPasta;   // undefined = ainda não lido nesta sessão • null = baixa no navegador • {pasta} = salva pelo notebook
async function lerExportaPasta() {
  try { const e = await lerEspelho("exportar:" + sessao.usuario); exportaPasta = e?.ativo ? e : null; }
  catch { if (exportaPasta === undefined) exportaPasta = null; }   // sem rede: fica o download no navegador
  return exportaPasta;
}
const pastaDoDia = () => { const a = new Date(), d = (n) => String(n).padStart(2, "0"); return `${a.getFullYear()}-${d(a.getMonth() + 1)}-${d(a.getDate())}`; };
async function exportarDisciplina(disc) {
  if (!podeExportar()) { aviso("Exportação não está habilitada no perfil Visualizador."); return; }
  if (exportaPasta === undefined) await lerExportaPasta();
  const n = registrosDisciplina(disc).length;
  if (!n) { aviso(`Nenhum registro consolidado de ${NOME_DISC[disc]} na base publicada.`); return; }
  const formato = await escolherFormato({ nome: nomeDisciplina(disc), cab: CAB_DISCIPLINA, comRegistro: true, n,
    nota: exportaPasta ? `Salvo pelo notebook na pasta do OneDrive. Colunas que só o site calcula (${SO_NO_SITE.join(", ")}) não saem nesse arquivo; para tê-las, baixe pelo navegador.` : "" });
  if (!formato) return;
  if (!exportaPasta) return baixarDisciplina(disc, formato);
  const nome = NOME_DISC[disc];
  await lerNotebook();   // o sinal lido na entrada pode ter mais de 3 minutos
  if (!notebookOnline()) {
    if (confirm(`Exportar ${nome}\n\nO notebook está sem sinal, então o arquivo não pode ser salvo agora na pasta do OneDrive.\n\nBaixar no navegador?`)) baixarDisciplina(disc, formato);
    return;
  }
  // O notebook regrava o arquivo pronto (colunas do app) como tabela, só com estas colunas, nesta ordem.
  const colunas = colunasDoFormato(formato, CAB_DISCIPLINA, true).cols.map((c) => c.nome);
  const fim = await pedir("exportar_disciplina", { disciplina: disc, colunas, ocultas: [], formato: formato.rotulo }, `Exportar ${nome} para a pasta do OneDrive`, null, 9000);
  if (!fim || ["RECUSADO", "FALHA", "EXPIRADO"].includes(fim.estado)) {
    if (confirm(`${nome}: o arquivo não foi salvo na pasta do OneDrive.${fim?.mensagem ? "\n\n" + fim.mensagem : ""}\n\nBaixar no navegador?`)) baixarDisciplina(disc, formato);
  }
}
function desenharExportacoes() {
  const recs = base.consulta.records;
  const completa = [["Filtros", "Nenhum: todos os registros da base publicada"]];
  const pasta = exportaPasta;
  const destino = (disc) => `<div class="mudo pequeno">Salvo no OneDrive pelo notebook: ${esc((pasta.pasta || "pasta de controle").replace(/\\/g, " › "))} › ${NOME_DISC[disc]} › <span style="white-space:nowrap">${pastaDoDia()}</span></div>`;
  const itens = [
    ["Exportações", "Elétrica", "Todas as ocorrências da pasta Elétrica, incluindo Telecom de origem elétrica.", "Consolidado_Eletrica", () => exportarDisciplina("ELÉTRICA"), "ELÉTRICA"],
    ["Exportações", "Instrumentação", "Todas as ocorrências da pasta Instrumentação, incluindo Telecom de origem instrumentação.", "Consolidado_Instrumentacao", () => exportarDisciplina("INSTRUMENTAÇÃO"), "INSTRUMENTAÇÃO"],
    ["Central de consulta", "Consulta completa", "Todos os registros da base publicada, com as colunas da Central de consulta.", "Consulta_completa", () => exportarExcel("Consulta_completa",
      CAB_LOTE_EXCEL, recs, valoresLoteExcel, completa)],
    ["Pendências", "Pendências", "Todas as categorias de pendências e alertas.", "Pendencias", () => exportarExcel("Pendencias",
      ["Categoria", "Disciplina", "GRD", "Nota fiscal", "Taxonomia completa", "TAG", "Status", "Comentário", "Detalhe"], pendenciasFinais().lista, (p) => [p.category, p.discipline, p.grd, nfPendencia(p), p.tax, p.tag, p.status, p.comment, p.detail], completa)],
    ["Envio SIGEM", "Fila do SIGEM", "Aprovados no último envio com a classificação SIGEM.", "Envio_SIGEM", () => exportarExcel("Envio_SIGEM",
      ["Taxonomia", "REV", "GRD", "Nota fiscal", "TAG", "Disciplina", "Classificação SIGEM", "Status SIGEM desta REV", "Comentário", "Última REV postada", "Critério", "Arquivo original", "Controle de envio", "Linha SIGEM", "Status SGP", ...CAB_COMPLEMENTOS], base.deliveries || [],
      (d) => [d.record.raw[0], d.record.raw[1], padGrd(d.record.raw[2]), nfDe(d.record), d.record.tag, d.record.raw[7], d.state, d.sigem_status, d.record.raw[5] ?? "", revPostada(d.record), d.reason, fonteExibida(d.record), liberacao(d), d.evidence_line ?? "",
        d.record.extra?.sgp?.text ?? "", ...complementos(d.record, statusRecusaEnvio(d))], completa)],
    ["Emissões", "Numerações de GRD", "Controle de emissões: números utilizados, lacunas e livres.", "Emissoes", async () => {
      const m = await baixarSecao("emissoes"); if (!m) return aviso("Emissões indisponíveis para o seu perfil.");
      exportarExcel("Emissoes", ["GRD", "Nota fiscal", "Situação", "Disciplina", "Origem", "Data emissão", "Registrada em", "Referência"], m.entries || [], (x) => [padGrd(x.number), nfDaGrd(x.number), x.state, x.discipline, x.origin, x.emission_date ?? "", quando(x.observed_at), x.reference ?? ""], completa);
    }],
    ["Auditoria", "Achados da auditoria", "Achados da auditoria automática com evidência e ação.", "Auditoria", async () => {
      const a = await baixarSecao("auditoria"); if (!a) return aviso("Auditoria indisponível para o seu perfil.");
      exportarExcel("Auditoria", ["Criticidade", "Categoria", "Disciplina", "GRD", "Nota fiscal", "Taxonomia / TAG", "REV", "Evidência", "Ação"], a.findings || [], (f) => [f.severity, f.category, f.discipline, f.grd, nfDaGrd(f.grd), f.tax || f.tag, f.rev ?? "", f.detail, f.action ?? ""], completa);
    }],
    ["Indicadores", "Indicadores diários", "Histórico diário de situação documental e SIGEM (Geral).", "Indicadores", () => {
      const obs = extras.indicadores?.observations || []; if (!obs.length) return aviso("Indicadores indisponíveis nesta publicação.");
      exportarExcel("Indicadores", ["Data", "Escopo", "Total", "Aprovadas", "Reprovadas", "Em análise", "Revisar", "Postadas", "Aguardando envio", "Recusadas", "Verificar SIGEM"],
        obs.flatMap((r) => ESCOPOS.filter((e) => r.scopes[e]).map((e) => [r, e])), ([r, e]) => { const s = r.scopes[e]; return [r.day, e, s.total, s.approved, s.denied, s.analysis, s.review, s.sent ?? "", s.wait ?? "", s.refused ?? "", s.verify ?? ""]; }, completa);
    }],
  ].filter(([area]) => permitido(area));
  $("conteudo").innerHTML = `<div class="pagina">
    ${secao("Exportações", "Arquivos do Excel (.xlsx) em tabela, no estilo do anexo dos e-mails • ao exportar, você escolhe as colunas: igual ao anexo, como na tela ou um modelo seu • conforme as áreas do seu perfil")}
    <div class="grade-3" data-tour="filtros">${itens.map(([area, titulo, desc, , , disc], i) => `<div class="superficie bloco" style="min-height:0;gap:8px">
      <h3 class="sec">${titulo}</h3><div class="mudo">${desc}</div>${disc && pasta ? destino(disc) : ""}<div class="mudo pequeno">Área: ${area}</div>
      <div><button class="btn primario" data-exp="${i}">${ico("export")}${disc && pasta ? "Salvar no OneDrive" : "Exportar"}</button></div></div>`).join("")}</div>
    <div class="mudo">Também é possível exportar só o resultado filtrado pelo botão <b>Exportar filtro</b> em cada área. O arquivo abre direto no Excel.</div></div>`;
  $("conteudo").querySelectorAll("[data-exp]").forEach((b) => (b.onclick = () => itens[Number(b.dataset.exp)][4]()));
  // A cada visita confere (uma leitura pequena) se a conta salva no OneDrive e redesenha se mudou.
  const antes = JSON.stringify(exportaPasta ?? null);
  lerExportaPasta().then(() => { if (atual === "Exportações" && JSON.stringify(exportaPasta ?? null) !== antes) desenharExportacoes(); });
}

// =====================================================================================
// Ponte com o notebook: espelho (leitura) e pedidos (ações executadas pelo servidor)
// =====================================================================================
let notebook = null;   // {visto_em}
async function lerNotebook() {
  try { const r = await api("GET", "/rest/v1/espelho?select=dados&chave=eq.servidor"); notebook = r[0]?.dados || null; }
  catch { notebook = null; }
  desenharStatus();
}
// A ponte dá sinal a cada 30 s; 3 min sem sinal = notebook desligado, sem internet ou fora da rede.
const notebookOnline = () => !!notebook && Date.now() - Date.parse(notebook.visto_em) < 3 * 60000;
function seloNotebook() {
  if (!notebook) return `<span class="selo-nb off" title="A ponte do notebook ainda não enviou sinal.">● Notebook: sem sinal</span>`;
  const seg = Math.max(0, Math.round((Date.now() - Date.parse(notebook.visto_em)) / 1000));
  return notebookOnline() ? `<span class="selo-nb on" title="Pedidos começam a ser executados em poucos segundos.">● Notebook ligado • visto há ${seg < 60 ? seg + " s" : Math.round(seg / 60) + " min"}${notebook.ocupado ? ` • ocupado: ${esc(notebook.ocupado)} (outros pedidos esperam terminar)` : notebook.consolidando ? " • consolidando agora (pedidos de consolidação aguardam terminar)" : ""}</span>`
    : `<span class="selo-nb off" title="Desligado, suspenso, sem internet ou com a ponte parada. Pedidos ficam na fila por até 2 horas e são executados quando o sinal voltar.">● Notebook sem sinal • visto ${quandoLocal(notebook.visto_em)}</span>`;
}
async function lerEspelho(chave) {
  const r = await api("GET", `/rest/v1/espelho?select=dados,atualizado_em&chave=eq.${encodeURIComponent(chave)}`);
  return r[0] ? { ...r[0].dados, _em: r[0].atualizado_em } : null;
}
const reqId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const ESTADO_PEDIDO = { PENDENTE: COR.gold, EXECUTANDO: COR.blue, "CONCLUÍDO": COR.green, RECUSADO: COR.red, FALHA: COR.red, EXPIRADO: COR.muted };
const NOME_PEDIDO = { consolidar: "Consolidação", backup_criar: "Backup", backup_verificar: "Verificação de backup",
  plan_salvar: "Atividade do planejamento", plan_comentar: "Comentário no planejamento", plan_lido: "Avisos do planejamento",
  auto_plano: "Agendamento de automação", auto_executar: "Execução de automação", auto_cancelar: "Cancelamento de automação",
  auto_email: "Envio por e-mail", auto_teste: "E-mail de teste", conferencia: "Visualizar conferência",
  exportar_disciplina: "Exportação por disciplina", ausente_decidir: "Planilha ausente" };
const nomePedido = (t) => NOME_PEDIDO[t] || t;

// Envia o pedido e acompanha, mostrando a etapa informada pelo notebook. Consolidação pode levar
// alguns minutos (até 15 min de acompanhamento); os demais, até 3 min. Depois segue em "Meus pedidos".
// duracao: tempo do aviso final (mensagens longas, como o caminho do arquivo salvo, pedem mais tempo).
async function pedir(tipo, dados, rotulo, aoConcluir, duracao = 4500) {
  const limite = tipo === "consolidar" ? 15 * 60000 : 180000;
  if (!notebookOnline() && !confirm(`${rotulo}\n\nO notebook parece desligado. O pedido fica na fila por até 2 horas e só é executado quando ele ligar. Enviar mesmo assim?`)) return null;
  let p;
  try { p = (await api("POST", "/rest/v1/pedidos", { usuario: sessao.usuario, tipo, dados }, "return=representation"))[0]; }
  catch (e) { aviso(e.status === 403 || e.status === 401 ? "Pedido recusado pela nuvem: sem permissão, área em manutenção ou 10 pedidos já aguardando." : "Não foi possível enviar o pedido: " + (e.detalhe || e.message)); return null; }
  const painel = document.createElement("div");
  painel.className = "aviso pedido-vivo";
  // O efeito de carregamento fica fixo; só o texto é trocado a cada consulta (senão a animação recomeçaria).
  painel.innerHTML = QUANTUM + "<div></div>";
  const texto = painel.lastElementChild;
  $("avisos").appendChild(painel);
  const t0 = Date.now();
  let fim = null;
  while (Date.now() - t0 < limite) {
    const seg = Math.round((Date.now() - t0) / 1000);
    const etapa = p.estado === "PENDENTE" ? (p.mensagem || "aguardando o notebook…") : p.estado === "EXECUTANDO" ? (p.mensagem || "executando no notebook…") : p.estado;
    texto.innerHTML = `<b>${esc(rotulo)}</b><br>Pedido nº ${p.id}: <span style="color:${ESTADO_PEDIDO[p.estado]}">${esc(etapa)}</span><span class="mudo"> • ${seg < 60 ? seg + " s" : Math.floor(seg / 60) + " min " + (seg % 60) + " s"}</span>`;
    if (!["PENDENTE", "EXECUTANDO"].includes(p.estado)) { fim = p; break; }
    await new Promise((r) => setTimeout(r, 3000));
    try { p = (await api("GET", `/rest/v1/pedidos?select=*&id=eq.${p.id}`))[0] || p; } catch { /* tenta de novo */ }
  }
  painel.remove();
  if (!fim) { aviso(`Pedido nº ${p.id} continua na fila. Acompanhe em Configurações › Meus pedidos.`); return p; }
  aviso(`${fim.estado === "CONCLUÍDO" ? "✓" : "✗"} ${fim.mensagem || fim.estado}`, duracao);
  if (fim.estado === "CONCLUÍDO" && aoConcluir) await aoConcluir(fim);
  return fim;
}

// ---------------- Visualizar conferência (qt_consulta_real.ConferenceDialog) ----------------
// O navegador não alcança as planilhas: o site pede ao notebook (pedido "conferencia"), que lê o
// arquivo em modo somente leitura com a mesma função do servidor e devolve 80 linhas × 24 colunas.
const CONF_LINHAS = 80, CONF_COLUNAS = 24;
const letraColuna = (n) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
async function pedirConferencia(dados) {
  let p;
  try { p = (await api("POST", "/rest/v1/pedidos", { usuario: sessao.usuario, tipo: "conferencia", dados }, "return=representation"))[0]; }
  catch (e) {
    if ([400, 401, 403].includes(e.status)) throw new Error("A nuvem recusou o pedido. Se for a primeira vez, a visualização de conferência ainda não foi ativada no banco (atualização fase 6, feita pelo administrador). Senão: conta sem a Central de consulta, área em manutenção ou 10 pedidos aguardando.");
    throw new Error("Não foi possível pedir a conferência: " + (e.detalhe || e.message));
  }
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    await new Promise((r) => setTimeout(r, 1200));
    try { p = (await api("GET", `/rest/v1/pedidos?select=id,estado,mensagem,resultado&id=eq.${p.id}`))[0] || p; } catch { /* tenta de novo */ }
    if (p.estado === "CONCLUÍDO" && p.resultado) return p.resultado;
    if (["RECUSADO", "FALHA", "EXPIRADO"].includes(p.estado)) throw new Error(p.mensagem || "Pedido " + p.estado.toLowerCase() + ".");
  }
  throw new Error("O notebook não respondeu a tempo (pode estar ocupado consolidando). Tente de novo em instantes.");
}
let conferenciaVez = 0;   // descarta respostas de uma janela já fechada
function fecharConferencia() { conferenciaVez++; document.getElementById("dlg-conferencia")?.remove(); }
async function abrirConferencia(caminho) {
  if (!caminho) return;
  await lerNotebook();   // o sinal lido na entrada pode ter mais de 3 minutos
  if (!notebookOnline()) { aviso("O notebook está sem sinal. A conferência é lida direto na planilha, no notebook: tente quando ele estiver ligado.", 7000); return; }
  fecharConferencia();
  const vez = conferenciaVez;
  const d = document.createElement("div");
  d.id = "dlg-conferencia"; d.className = "modal-fundo";
  d.innerHTML = `<div class="modal conferencia" role="dialog" aria-modal="true" aria-labelledby="cf-tit">
    <div class="linha"><h3 class="sec" id="cf-tit" title="${esc(caminho)}">${ico("files")} ${esc(nomeArquivo(caminho))}</h3><span class="esp"></span><button class="btn" id="cf-fechar">Fechar</button></div>
    <div class="mudo">Prévia de valores registrados no Excel, lida agora no notebook. Fórmulas não são recalculadas; imagens, formatação e macros não são executadas. Nenhum arquivo original é alterado.</div>
    <div class="linha cf-barra"><label class="cf-aba">Aba<select id="cf-aba" disabled></select></label><span class="esp"></span>
      <button class="btn" id="cf-lin-ant" disabled>Linhas anteriores</button><button class="btn" id="cf-lin-prox" disabled>Próximas linhas</button>
      <button class="btn" id="cf-col-ant" disabled>Colunas anteriores</button><button class="btn" id="cf-col-prox" disabled>Próximas colunas</button></div>
    <div class="mudo" id="cf-pos"></div>
    <div class="tabela-caixa cf-grade" id="cf-grade"></div></div>`;
  document.body.appendChild(d);
  d.onclick = (e) => { if (e.target === d) fecharConferencia(); };
  $("cf-fechar").onclick = fecharConferencia;
  let pagina = null;
  const controles = ["cf-aba", "cf-lin-ant", "cf-lin-prox", "cf-col-ant", "cf-col-prox"];
  const desenhar = (r) => {
    pagina = r;
    const vals = Array.isArray(r.values) ? r.values : [], ncol = Math.max(0, ...vals.map((l) => l.length));
    $("cf-aba").innerHTML = opcoes(r.sheets || [], r.sheet);
    $("cf-pos").textContent = `Aba ${r.sheet} • Linhas ${r.row}–${r.row + vals.length - 1} de ${r.nrows} • Colunas ${r.col}–${r.col + ncol - 1} de ${r.ncols}`
      + (r.cortado ? " • textos longos cortados em 200 caracteres" : "");
    $("cf-grade").innerHTML = `<table><thead><tr><th class="cf-num"></th>${Array.from({ length: ncol }, (_, j) => `<th>${letraColuna(r.col + j)}</th>`).join("")}</tr></thead>
      <tbody>${vals.map((l, i) => `<tr><th class="cf-num">${r.row + i}</th>${Array.from({ length: ncol }, (_, j) => `<td title="${esc(l[j] ?? "")}">${esc(l[j] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    $("cf-aba").disabled = (r.sheets || []).length < 2;
    $("cf-lin-ant").disabled = r.row <= 1; $("cf-lin-prox").disabled = r.row + CONF_LINHAS > r.nrows;
    $("cf-col-ant").disabled = r.col <= 1; $("cf-col-prox").disabled = r.col + CONF_COLUNAS > r.ncols;
  };
  const buscar = async (sheet, row, col) => {
    controles.forEach((id) => ($(id).disabled = true));
    $("cf-pos").textContent = "Pedindo a página ao notebook… (alguns segundos)";
    if (!pagina) $("cf-grade").innerHTML = '<div class="cf-espera">' + QUANTUM + '<span>O notebook está abrindo a planilha em modo somente leitura…</span></div>';
    try {
      const r = await pedirConferencia({ path: caminho, sheet, row, col });
      if (vez === conferenciaVez) desenhar(r);
    } catch (e) {
      if (vez !== conferenciaVez) return;
      if (pagina) { desenhar(pagina); aviso(e.message, 8000); }
      else { $("cf-pos").textContent = ""; $("cf-grade").innerHTML = `<div class="cf-espera erro">${esc(e.message)}</div>`; }
    }
  };
  $("cf-aba").onchange = () => buscar($("cf-aba").value, 1, 1);
  $("cf-lin-ant").onclick = () => pagina && buscar(pagina.sheet, Math.max(1, pagina.row - CONF_LINHAS), pagina.col);
  $("cf-lin-prox").onclick = () => pagina && buscar(pagina.sheet, pagina.row + CONF_LINHAS, pagina.col);
  $("cf-col-ant").onclick = () => pagina && buscar(pagina.sheet, pagina.row, Math.max(1, pagina.col - CONF_COLUNAS));
  $("cf-col-prox").onclick = () => pagina && buscar(pagina.sheet, pagina.row, pagina.col + CONF_COLUNAS);
  buscar("", 1, 1);
}
// ---------------- Alertas (somente Administrador) ----------------
// O notebook envia o que ele detecta (publicação, rede das planilhas, automações, pedidos com falha);
// "notebook sem sinal" é calculado aqui, porque um notebook desligado não consegue avisar.
let alertasAtuais = [], alertasEm = "", alertasChecados = 0, alertasConhecidos = null;
// "Marcar como lido": guardado neste aparelho, por usuário. A chave é o título + o texto do alerta, então
// ele volta como novo se a situação mudar, ou se for resolvido e acontecer de novo (a marca é apagada).
const chaveLidos = () => "grd-web-alertas-lidos:" + (sessao?.usuario || "");
const chaveAlerta = (a) => `${a.titulo}\u0001${a.detalhe || ""}`;
function alertasLidos() {
  try { const x = JSON.parse(localStorage.getItem(chaveLidos()) || "{}"); return x && typeof x === "object" && !Array.isArray(x) ? x : {}; } catch { return {}; }
}
function gravarLidos(x) { try { localStorage.setItem(chaveLidos(), JSON.stringify(x)); } catch { /* aparelho sem armazenamento: o alerta só fica aberto */ } }
const alertaLido = (a, lidos = alertasLidos()) => Object.prototype.hasOwnProperty.call(lidos, chaveAlerta(a));
const alertasNaoLidos = () => { const l = alertasLidos(); return alertasAtuais.filter((a) => !alertaLido(a, l)); };
function marcarAlertas(lista, lido) {
  const l = alertasLidos();
  for (const a of lista) { if (lido) l[chaveAlerta(a)] = new Date().toISOString(); else delete l[chaveAlerta(a)]; }
  gravarLidos(l);
  desenharSino();
}
async function verificarAlertas(forcar = false) {
  if (!sessao || !souAdmin() || $("tela-app").hidden) return;
  if (!forcar && (document.hidden || Date.now() - alertasChecados < 60000)) return;
  alertasChecados = Date.now();
  let esp = null;
  try { await lerNotebook(); esp = await lerEspelho("alertas"); } catch { return; /* sem rede: mantém o que já estava */ }
  const lista = [];
  if (!notebookOnline()) lista.push({ nivel: "erro", titulo: "Notebook sem sinal",
    detalhe: "A ponte do notebook não responde há mais de 3 minutos (desligado, sem internet ou fora da rede). Pedidos ficam na fila e a consolidação/publicação automática não roda." + (esp ? " Os demais alertas abaixo são de quando ele foi visto." : ""),
    desde: notebook ? quandoLocal(notebook.visto_em) : "" });
  lista.push(...(esp?.lista || []));
  alertasAtuais = lista; alertasEm = esp?._em || "";
  const lidos = alertasLidos(), atuais = new Set(lista.map(chaveAlerta));
  if (Object.keys(lidos).some((k) => !atuais.has(k))) gravarLidos(Object.fromEntries(Object.entries(lidos).filter(([k]) => atuais.has(k))));
  // Avisa só o que é novo desde a última conferência (não repete a cada 2 minutos) e não foi marcado como lido.
  const chaves = new Set(lista.map((a) => a.titulo));
  if (alertasConhecidos) lista.filter((a) => !alertasConhecidos.has(a.titulo) && !alertaLido(a, lidos)).forEach((a) => aviso(`${a.nivel === "erro" ? "✖" : "⚠"} Alerta: ${a.titulo}. Veja em Configurações › Alertas.`));
  alertasConhecidos = chaves;
  desenharSino();
}
function desenharSino() {
  const b = $("btn-alertas");
  if (!b) return;
  b.hidden = !souAdmin();
  const novos = alertasNaoLidos(), n = novos.length, lidos = alertasAtuais.length - n, erro = novos.some((a) => a.nivel === "erro");
  b.classList.toggle("tem", n > 0); b.classList.toggle("erro", erro);
  b.innerHTML = ico("sino") + (n ? `<span class="alerta-num">${n}</span>` : "");   // sino: o triângulo é o ícone de Pendências
  b.title = (n ? `${n} alerta(s): ${novos.map((a) => a.titulo).join(" • ")}` : "Sem alertas novos") + (lidos ? ` • ${lidos} marcado(s) como lido` : "");
}
let alertasIniciados = false;
function iniciarAlertas() {
  desenharSino();
  if (!souAdmin()) return;
  verificarAlertas(true);
  if (alertasIniciados) return;
  alertasIniciados = true;
  $("btn-alertas").onclick = () => irPara("Configurações", { aba: "Alertas" });
  setInterval(() => verificarAlertas(), 2 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) verificarAlertas(); });
}

// ---------------- Notificações no app (Web Push) ----------------
// O aparelho se inscreve no serviço de push do próprio navegador; quem envia é a ponte do notebook,
// com o conteúdo cifrado para este aparelho. Cada aparelho escolhe o que recebe.
const TIPOS_NOTIF = [
  ["pedidos", "Meus pedidos ao notebook", "Consolidação e backups concluídos; qualquer pedido recusado, com falha ou expirado.", () => true],
  ["planejamento", "Planejamento", "Atividade para você, atualizações, comentários e menções.", () => disponivel("Planejamento")],
  ["automacoes", "Automações", "Execução que você pediu terminou; agendadas, só quando não terminam bem ou o horário é perdido.", () => disponivel("Automações")],
  ["base", "Base nova publicada", "A cada publicação de dados novos (pode ser várias vezes por dia).", () => true],
  ["resumo", "Resumo do dia", "Às 17h dos dias úteis: aprovados, reprovados, em análise e aguardando SIGEM, com a variação desde o dia anterior.", () => true],
  ["alertas", "Alertas do sistema", "Problema novo na central de alertas.", () => souAdmin()],
];
const PADRAO_NOTIF = ["pedidos", "planejamento", "automacoes", "alertas"];
const chaveNotif = () => "grd-notif:" + sessao.usuario;
const tiposPermitidos = (lista) => lista.filter((t) => TIPOS_NOTIF.some(([k, , , pode]) => k === t && pode()));
const pushSuportado = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!CONFIG.vapidPublica;
const ehIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const b64uParaBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const bytesParaB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function nomeAparelho() {
  const ua = navigator.userAgent;
  const so = ehIOS() ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : "Outro sistema";
  const nav = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "navegador";
  return `${so} • ${nav}${appInstalado() ? " • app instalado" : ""}`;
}
// "ready" nunca resolve se o navegador não instalou o sw.js: limite de 10 s para ativar; consulta usa getRegistration.
const swPronto = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, falhar) => setTimeout(() =>
  falhar(new Error("O app ainda não terminou de se instalar neste navegador. Recarregue a página e tente de novo.")), 10000))]);
async function inscricaoPush(criar) {
  const reg = criar ? await swPronto() : await navigator.serviceWorker.getRegistration();
  if (!reg) return null;
  let sub = await reg.pushManager.getSubscription();
  const chave = b64uParaBytes(CONFIG.vapidPublica);
  const atualK = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  if (sub && atualK && (atualK.length !== chave.length || atualK.some((v, i) => v !== chave[i]))) { await sub.unsubscribe(); sub = null; }
  if (!sub && criar) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave });
  return sub;
}
async function registrarPush(sub, tipos) {
  await api("POST", "/rest/v1/rpc/push_registrar", { p_endpoint: sub.endpoint, p_p256dh: bytesParaB64u(sub.getKey("p256dh")),
    p_auth: bytesParaB64u(sub.getKey("auth")), p_aparelho: nomeAparelho(), p_tipos: tiposPermitidos(tipos) });
  localStorage.setItem(chaveNotif(), JSON.stringify(tiposPermitidos(tipos)));
}
function tiposGuardados() {
  try { const t = JSON.parse(localStorage.getItem(chaveNotif()) || "null"); return Array.isArray(t) ? t : null; } catch { return null; }
}
async function ativarNotificacoes() {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "As notificações estão bloqueadas para este site no navegador." : "Permissão não concedida.");
  await registrarPush(await inscricaoPush(true), tiposGuardados() || PADRAO_NOTIF);
}
async function desativarNotificacoes() {
  localStorage.removeItem(chaveNotif());
  const sub = await inscricaoPush(false);
  if (sub) { await api("DELETE", `/rest/v1/push_inscricoes?endpoint=eq.${encodeURIComponent(sub.endpoint)}`); await sub.unsubscribe(); }
}
// Ao entrar: quem ativou neste aparelho continua recebendo (o navegador pode renovar a inscrição;
// ao sair da conta o registro na nuvem é apagado e volta aqui no próximo login).
async function conferirNotificacoes() {
  const tipos = tiposGuardados();
  if (!tipos || !pushSuportado() || Notification.permission !== "granted") return;
  try {
    const sub = await inscricaoPush(true);
    const lin = await api("GET", `/rest/v1/push_inscricoes?select=id&endpoint=eq.${encodeURIComponent(sub.endpoint)}`);
    if (!lin.length) await registrarPush(sub, tipos);
  } catch { /* sem a tabela na nuvem ou sem internet: confere de novo na próxima entrada */ }
}
async function esquecerPushDoAparelho(token) {
  try {
    if (!pushSuportado()) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await http("DELETE", `/rest/v1/push_inscricoes?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { token });
  } catch { /* sem efeito */ }
}
// Destino de uma notificação clicada (app fechado: vem na URL; app aberto: mensagem do sw.js).
let destinoNotif = null;
try {
  const q = new URLSearchParams(location.search).get("abrir");
  if (q) { const d = JSON.parse(q); if (d && typeof d.area === "string") destinoNotif = { area: d.area, opcoes: d.opcoes && typeof d.opcoes === "object" ? d.opcoes : {} }; }
  if (q !== null) history.replaceState(null, "", location.pathname);
} catch { /* endereço inválido: abre normalmente */ }
function abrirDestinoNotif() {
  if (!destinoNotif || !sessao || $("tela-app").hidden) return;
  const d = destinoNotif;
  destinoNotif = null;
  if (d.area) irPara(d.area, d.opcoes);
}
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    const d = e.data || {};
    if (d.tipo === "abrir" && typeof d.area === "string") { destinoNotif = { area: d.area, opcoes: d.opcoes || {} }; abrirDestinoNotif(); }
  });
  navigator.serviceWorker.startMessages?.();
}

async function desenharCartaoNotif(caixa) {
  const tit = `<h3 class="sec">Notificações neste aparelho</h3>`;
  const pintar = (html) => { if (caixa.isConnected) caixa.innerHTML = tit + html; };
  if (!pushSuportado()) {
    pintar(`<div class="mudo">${ehIOS() && !appInstalado()
      ? "No iPhone e no iPad as notificações só funcionam com o app instalado: no Safari, toque em Compartilhar › Adicionar à Tela de Início e abra o GRD pelo ícone."
      : "Este navegador não recebe notificações de sites. Use o Edge ou o Chrome (computador ou Android)."}</div>`);
    return;
  }
  if (Notification.permission === "denied") {
    pintar(`<div class="mudo">As notificações estão <b>bloqueadas</b> para este site. Para liberar: clique no cadeado ao lado do endereço (no app instalado, no menu ⋯ › Permissões do app) › Notificações › Permitir. Depois volte aqui.</div>`);
    return;
  }
  pintar(`<div class="mudo">Conferindo…</div>`);
  let linhas, sub = null;
  try {
    [linhas, sub] = await Promise.all([api("GET", "/rest/v1/push_inscricoes?select=id,endpoint,aparelho,tipos,criado_em,confirmado_em&order=id"), inscricaoPush(false)]);
  } catch (e) {
    pintar(`<div class="mudo">${e.status === 404 ? "As notificações ainda não foram ligadas na nuvem" + (souAdmin() ? " (falta rodar o SQL da fase 5 no Supabase)." : ". Avise o administrador.") : esc(e.detalhe || e.message)}</div>`);
    return;
  }
  const este = sub && linhas.find((l) => l.endpoint === sub.endpoint);
  const outros = linhas.filter((l) => l !== este);
  const listaOutros = outros.length ? `<div class="mudo" style="margin-top:4px">Outros aparelhos com as suas notificações:</div>
    ${outros.map((l) => `<div class="notif-aparelho"><span>${esc(l.aparelho || "Aparelho")} <span class="mudo">• desde ${quandoLocal(l.criado_em)}</span></span><button class="btn" data-nt-rem="${l.id}">Remover</button></div>`).join("")}` : "";
  if (!este) {
    pintar(`<div class="mudo">Receba aqui, mesmo com o app fechado: pedido terminado, avisos do planejamento, automações${souAdmin() ? ", alertas do sistema" : ""} e base nova. Quem envia é o notebook; o conteúdo vai cifrado para este aparelho.</div>
      <div><button class="btn primario" id="nt-ativar">${ico("check")}Ativar neste aparelho</button></div>${listaOutros}`);
  } else {
    const disp = TIPOS_NOTIF.filter(([, , , pode]) => pode());
    pintar(`<div style="color:${este.confirmado_em ? COR.green : COR.gold}">${este.confirmado_em
        ? `✓ Ativas neste aparelho (confirmado pelo notebook ${quandoLocal(este.confirmado_em)}).`
        : "⏳ Aguardando o notebook confirmar: chega uma notificação de teste em até 1 minuto (o notebook precisa estar ligado)."}</div>
      ${disp.map(([k, nome, desc]) => `<label class="chk" title="${esc(desc)}"><input type="checkbox" data-nt-tipo="${k}" ${este.tipos.includes(k) ? "checked" : ""}><span>${nome}<span class="mudo"> — ${desc}</span></span></label>`).join("")}
      <div><button class="btn" id="nt-desativar">Desativar neste aparelho</button></div>${listaOutros}`);
    if (!este.confirmado_em) setTimeout(() => { if (caixa.isConnected) desenharCartaoNotif(caixa); }, 30000);
  }
  if (!caixa.isConnected) return;
  const ocupado = (b, fn) => async () => { b.disabled = true; try { await fn(); } catch (e) { aviso(e.detalhe || e.message); } finally { desenharCartaoNotif(caixa); } };
  const bA = caixa.querySelector("#nt-ativar"), bD = caixa.querySelector("#nt-desativar");
  if (bA) bA.onclick = ocupado(bA, async () => { await ativarNotificacoes(); aviso("✓ Notificações ativadas. O notebook manda uma notificação de teste em até 1 minuto."); });
  if (bD) bD.onclick = ocupado(bD, async () => { await desativarNotificacoes(); aviso("Notificações desativadas neste aparelho."); });
  caixa.querySelectorAll("[data-nt-rem]").forEach((b) => (b.onclick = ocupado(b, async () => {
    await api("DELETE", `/rest/v1/push_inscricoes?id=eq.${Number(b.dataset.ntRem)}`);
    aviso("Aparelho removido das notificações.");
  })));
  caixa.querySelectorAll("[data-nt-tipo]").forEach((c) => (c.onchange = async () => {
    const tipos = [...caixa.querySelectorAll("[data-nt-tipo]:checked")].map((x) => x.dataset.ntTipo);
    try {
      await api("PATCH", `/rest/v1/push_inscricoes?id=eq.${Number(este.id)}`, { tipos }, "return=minimal");
      localStorage.setItem(chaveNotif(), JSON.stringify(tipos));
      este.tipos = tipos;
    } catch (e) { aviso(e.detalhe || e.message); c.checked = !c.checked; }
  }));
}

const semEspelho = (titulo, sub, oque) => `<div class="pagina">${secao(titulo, sub, recarregarBtn)}<div class="superficie">
  ${estadoVazio("refresh", oque + " ainda não chegou do notebook", `Chega assim que a ponte roda (tarefa "GRD Pedidos Nuvem", sempre de plantão com o notebook ligado). Se demorar, confira o sinal do notebook e clique em Recarregar.`, seloNotebook() + recarregarBtn)}</div></div>`;

// ---------------- Consolidação ----------------
async function desenharConsolidacao() {
  carregandoArea("Consolidação", "Consultando o notebook…");
  let c = null;
  try { await lerNotebook(); c = await lerEspelho("consolidacao"); } catch (e) { aviso(e.message); } finally { carregando(""); }
  if (atual !== "Consolidação") return;
  const pode = sessao.papel === "Administrador" || sessao.papel === "Supervisor";
  const res = c?.resumo || {};
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Consolidação", "Leitura das conferências na rede e publicação na nuvem • executada pelo notebook", recarregarBtn)}
    <div class="superficie linha" style="flex-wrap:wrap;gap:12px">${seloNotebook()}<span class="esp"></span>
      <span class="mudo">Base publicada em ${quandoLocal(pub.criada_em)} • consolidada em ${quando(base.last_run)}</span></div>
    <div class="grade-cartoes">
      ${cartao("Última consolidação", "refresh", c?.falha ? COR.red : COR.green, c?.ultima ? quando(c.ultima).slice(0, 16) : "—", "", "", true)}
      ${cartao("Arquivos lidos", "files", COR.amber, fmt(res["Arquivos lidos"]), "", "", true)}
      ${cartao("Arquivos com erro", "alert", res["Arquivos com erro"] ? COR.red : COR.green, fmt(res["Arquivos com erro"]), "", "", true)}
      ${cartao("Registros consolidados", "database", COR.amber, fmt(base.totals?.consolidated), "", "", true)}
    </div>
    <div class="superficie bloco" style="min-height:0;gap:10px">
      <h3 class="sec">Consolidar agora</h3>
      <div class="mudo">Confere se alguma conferência mudou. Se nada mudou, responde em segundos. Se mudou, consolida (modo incremental, igual ao botão do app, de 3 a 5 minutos) e publica a base nova na nuvem (cerca de 2 minutos). A publicação automática já roda a cada 30 minutos em dias úteis; use este botão quando precisar antes.</div>
      <div class="linha" style="flex-wrap:wrap;gap:8px"><button class="btn primario" id="consolidar" ${pode ? "" : "disabled"}>${ico("refresh")}Consolidar e publicar agora</button>
      <button class="btn" id="pasta-controle" ${pode ? "" : "disabled"} title="Regrava a BASE_ATUAL.xlsx e a cópia na pasta de controle, que a planilha de controle (Power Query) lê, mesmo sem conferência nova">${ico("export")}Publicar na pasta de controle</button>
      ${pode ? "" : '<span class="mudo">Somente Supervisor ou Administrador com a área Consolidação.</span>'}</div>
      <div class="mudo pequeno">“Publicar na pasta de controle” regrava a BASE_ATUAL.xlsx mesmo quando nada mudou (ex.: coluna nova na base). Feche a planilha de controle no Excel antes; depois, atualize-a em Dados › Atualizar tudo.</div>
    </div>
    <div class="superficie bloco" style="min-height:0;gap:8px" id="ausentes"></div>
    <div class="superficie bloco" style="min-height:0"><h3 class="sec">Execuções recentes no notebook</h3>
      ${c ? `<div class="tabela-caixa"><table><thead><tr><th>Início</th><th>Modo</th><th>Situação</th></tr></thead><tbody>${(c.execucoes || []).map((e) => `<tr><td>${quando(e[0])}</td><td>${esc(e[1])}</td><td>${esc(e[2] || "—")}</td></tr>`).join("")}</tbody></table></div>` : '<div class="mudo">Ainda sem cópia enviada pelo notebook.</div>'}
    </div>
    <div class="superficie bloco" style="min-height:0"><h3 class="sec">Resumo da última consolidação</h3>
      <pre class="detalhe" style="display:block">${esc(Object.entries(res).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("\n") || "—")}</pre></div></div>`;
  ligarConteudo();
  const consolidarAgora = async () => {
    const b = $("consolidar");
    if (b) b.disabled = true;
    await pedir("consolidar", {}, "Consolidar e publicar agora", async (f) => { if (f.resultado?.publicou) await carregar(); else desenharConsolidacao(); });
    if ($("consolidar")) $("consolidar").disabled = false;
  };
  const b = $("consolidar");
  if (b) b.onclick = () => confirm("Consolidar as conferências agora e publicar a base nova na nuvem?") && consolidarAgora();
  const bp = $("pasta-controle");
  if (bp) bp.onclick = async () => {
    if (!confirm("Publicar a BASE_ATUAL na pasta de controle agora?\n\nO notebook consolida (3 a 5 minutos) e regrava a BASE_ATUAL.xlsx que a planilha de controle lê, mesmo sem conferência nova. Feche a planilha de controle no Excel antes.")) return;
    bp.disabled = true;
    await pedir("consolidar", { pasta_controle: true }, "Publicar na pasta de controle", async (f) => { if (f.resultado?.publicou) await carregar(); else desenharConsolidacao(); }, 9000);
    if ($("pasta-controle")) $("pasta-controle").disabled = false;
  };
  desenharAusentes(c, pode, consolidarAgora);
}

// Planilhas que sumiram da pasta (AUSENTE PENDENTE): o programa nunca exclui sozinho do banco.
// Supervisor/Administrador decide uma a uma: confirmar a exclusão (sai na próxima consolidação) ou manter.
function desenharAusentes(c, pode, consolidarAgora) {
  const caixa = $("ausentes");
  if (!caixa) return;
  const lista = c?.ausentes;
  const cab = `<div class="linha"><h3 class="sec">Planilhas ausentes</h3><span class="esp"></span><span class="mudo">Nenhum arquivo é apagado: a decisão vale só para os registros guardados no banco.</span></div>`;
  if (lista === undefined) { caixa.innerHTML = cab + `<div class="mudo">A lista ainda não foi enviada pelo notebook (chega em até 1 minuto depois da atualização da ponte).</div>`; return; }
  if (lista === null) { caixa.innerHTML = cab + `<div class="mudo">O banco estava ocupado na última leitura do notebook. Recarregue em instantes.</div>`; return; }
  if (!lista.length) { caixa.innerHTML = cab + `<div class="mudo">✓ Nenhuma conferência ausente: todas as planilhas do banco estão na pasta.</div>`; return; }
  const pend = lista.filter((a) => !a.decisao).length;
  const verif = lista.filter((a) => a.decisao?.acao === "verificar").length;
  const situacao = (a) => !a.decisao ? `<span style="color:${COR.gold}">Aguardando decisão</span>`
    : a.decisao.acao === "excluir" ? `<span style="color:${COR.red}" title="Sai do banco na próxima consolidação">Excluir (${esc(a.decisao.por)})</span>`
    : a.decisao.acao === "verificar" ? `<span style="color:${COR.blue}" title="Registros continuam no banco até a decisão final">Pasta renomeada, verificar (${esc(a.decisao.por)})</span>`
    : `<span style="color:${COR.green}">Mantida (${esc(a.decisao.por)})</span>`;
  const botoes = (a, i) => {
    const excluir = `<button class="btn" data-aus="${i}" data-acao="excluir" style="border-color:${COR.red}">Confirmar exclusão</button>`;
    const manter = `<button class="btn" data-aus="${i}" data-acao="manter">Manter registros</button>`;
    const desfazer = `<button class="btn" data-aus="${i}" data-acao="desfazer">Desfazer</button>`;
    if (!a.decisao) return `${excluir} ${manter} <button class="btn" data-aus="${i}" data-acao="verificar">Pasta renomeada, verificar</button>`;
    return a.decisao.acao === "verificar" ? `${excluir} ${manter} ${desfazer}` : desfazer;
  };
  caixa.innerHTML = cab + `<div class="mudo">${fmt(lista.length)} conferência(s) não encontrada(s) na pasta${pend ? ` • <b style="color:${COR.gold}">${fmt(pend)} aguardando decisão</b>` : ""}${verif ? ` • <b>${fmt(verif)} para verificar</b>` : ""}. Antes de confirmar, veja se a planilha não foi só renomeada, movida ou apagada sem querer (lixeira do OneDrive na web). Pasta renomeada ou movida é limpa sozinha. "Excluir" sai do banco na próxima consolidação; "Mantida" continua na base com a última leitura; "Pasta renomeada, verificar" só marca para conferir depois (nada sai do banco).</div>
    <div class="tabela-caixa"><table><thead><tr><th>Pasta da GRD</th>${pode ? "<th>Decisão</th>" : ""}<th>Situação</th><th>Registros</th><th>Pasta na origem</th></tr></thead><tbody>
    ${lista.map((a, i) => `<tr title="${esc(a.relative)}"><td>${esc(a.grd)}</td>
      ${pode ? `<td style="white-space:nowrap">${botoes(a, i)}</td>` : ""}
      <td>${situacao(a)}</td><td>${fmt(a.registros)}</td><td>${a.pasta_existe ? "Existe (só a planilha sumiu)" : "Não existe mais"}</td></tr>`).join("")}
    </tbody></table></div>
    ${pode ? "" : '<div class="mudo">Somente Supervisor ou Administrador decide sobre planilhas ausentes.</div>'}`;
  caixa.querySelectorAll("[data-aus]").forEach((bt) => (bt.onclick = async () => {
    const a = lista[Number(bt.dataset.aus)], acao = bt.dataset.acao;
    const pergunta = acao === "excluir"
      ? `Confirmar que a conferência foi EXCLUÍDA de propósito?\n\n${a.grd}\n${a.arquivo}\n\nOs ${a.registros} registro(s) dela saem do banco e da base na próxima consolidação (com backup do banco antes). Nenhum arquivo é apagado.`
      : acao === "manter"
      ? `Manter os registros de ${a.grd}?\n\nOs ${a.registros} registro(s) continuam na base com a última leitura (documentos ficam como "fonte pendente") e a planilha deixa de aparecer como aguardando decisão.`
      : acao === "verificar"
      ? `Marcar ${a.grd} como "Pasta renomeada, verificar"?\n\nNada sai do banco: os ${a.registros} registro(s) continuam na base e a planilha segue no alerta até alguém conferir e confirmar a exclusão ou manter.`
      : `Desfazer a decisão sobre ${a.grd}? Ela volta a aguardar confirmação.`;
    if (!confirm(pergunta)) return;
    caixa.querySelectorAll("[data-aus]").forEach((x) => (x.disabled = true));
    const fim = await pedir("ausente_decidir", { relative: a.relative, acao }, `Planilha ausente: ${a.grd}`, null, 8000);
    if (fim?.estado === "CONCLUÍDO") {
      a.decisao = acao === "desfazer" ? null : { acao, por: sessao.usuario, em: new Date().toISOString() };
      desenharAusentes(c, pode, consolidarAgora);
      if (acao === "excluir" && confirm("Exclusão confirmada. Consolidar e publicar agora para tirar os registros já? (Senão, sai na próxima consolidação automática, em até 30 minutos nos dias úteis.)")) consolidarAgora();
    } else caixa.querySelectorAll("[data-aus]").forEach((x) => (x.disabled = false));
  }));
}

// ---------------- Planejamento (mesmas regras de planejamento.Board) ----------------
let planFiltro = { resp: "Todos", disc: "Todas", termo: "", minhas: false };
async function desenharPlanejamento({ abrir } = {}) {
  carregandoArea("Planejamento", "Carregando o planejamento…");
  let q = null, av = null;
  try { await lerNotebook(); [q, av] = await Promise.all([lerEspelho("planejamento"), lerEspelho("avisos:" + sessao.usuario)]); } catch (e) { aviso(e.message); } finally { carregando(""); }
  if (atual !== "Planejamento") return;
  if (!q) { $("conteudo").innerHTML = semEspelho("Planejamento", "Quadro da equipe", "O quadro de planejamento"); ligarConteudo(); return; }
  const gerente = q.managers.includes(sessao.papel), editor = q.editors.includes(sessao.papel);
  const hoje = q.today, mt = q.metrics || {};
  const COR_ST = { "A fazer": COR.muted, "Em andamento": COR.blue, "Em revisão": COR.gold, "Concluída": COR.green };
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Planejamento", "Quadro de atividades, inspeções, não conformidades e metas • alterações executadas pelo notebook", `<div class="linha">${gerente ? `<button class="btn primario" id="p-nova">${ico("kanban")}Nova atividade</button>` : ""}${recarregarBtn}</div>`)}
    <div class="superficie linha" style="flex-wrap:wrap;gap:12px">${seloNotebook()}<span class="esp"></span><span class="mudo">Cópia do quadro de ${quandoLocal(q._em)}</span></div>
    <div class="grade-cartoes">
      ${cartao("Em aberto", "kanban", COR.amber, fmt(mt.open), "", "", true)}
      ${cartao("Vencidas", "alert", mt.late ? COR.red : COR.green, fmt(mt.late), "", "", true)}
      ${cartao("Minhas em aberto", "check", COR.blue, fmt(q.items.filter((i) => i.owner === sessao.usuario && i.status !== "Concluída").length), "", "", true)}
      ${cartao("Avisos não lidos", "history", av?.unread ? COR.gold : COR.green, fmt(av?.unread || 0), "", "", true)}
    </div>
    <div class="superficie filtros" style="padding:8px">
      <label>Responsável<select id="p-resp">${opcoes(["Todos", ...q.users], planFiltro.resp)}</select></label>
      <label>Disciplina<select id="p-disc">${opcoes(["Todas", ...q.disciplines], planFiltro.disc)}</select></label>
      <label style="flex:1;min-width:200px">Pesquisa<input id="p-termo" type="search" placeholder="Título, TAG ou ID" value="${esc(planFiltro.termo)}"></label>
      <label class="chk"><input type="checkbox" id="p-minhas" ${planFiltro.minhas ? "checked" : ""}> Só as minhas</label>
      <button class="btn" id="p-avisos">${ico("history")}Avisos${av?.unread ? ` (${av.unread})` : ""}</button>
    </div>
    <div class="quadro" id="p-quadro"></div>
    <div id="p-detalhe"></div></div>`;
  ligarConteudo();
  const desenharQuadro = () => {
    const tm = dobrar(planFiltro.termo);
    const it = q.items.filter((i) => (planFiltro.resp === "Todos" || i.owner === planFiltro.resp) && (planFiltro.disc === "Todas" || i.discipline === planFiltro.disc)
      && (!planFiltro.minhas || i.owner === sessao.usuario) && (!tm || dobrar(`${i.id} ${i.title} ${i.tag}`).includes(tm)));
    $("p-quadro").innerHTML = q.states.map((st) => {
      const col = it.filter((i) => i.status === st);
      return `<div class="coluna"><div class="col-tit" style="border-color:${COR_ST[st]}">${st}<span class="mudo">${col.length}</span></div>${col.map((i) => {
        const vencida = i.status !== "Concluída" && i.due < hoje;
        return `<button class="tarefa" data-id="${i.id}"><div class="t-top"><span class="mudo">#${i.id} • ${esc(i.kind)}</span><span class="prio p-${esc(i.priority)}">${esc(i.priority)}</span></div>
          <b>${esc(i.title)}</b><div class="mudo">${esc(i.tag || "")}</div>
          <div class="t-pe"><span>${esc(i.owner)}</span><span style="color:${vencida ? COR.red : "inherit"}">${vencida ? "Vencida " : "Prazo "}${esc(i.due)}</span></div>
          ${i.kind === "Meta" ? `<div class="trilho" style="margin-top:6px"><div style="width:${Math.min(100, 100 * i.progress / Math.max(1, i.target))}%;background:${COR.green}"></div></div>` : ""}</button>`;
      }).join("") || '<div class="mudo" style="padding:8px">—</div>'}</div>`;
    }).join("");
    $("p-quadro").querySelectorAll(".tarefa").forEach((b) => (b.onclick = () => abrirTarefa(Number(b.dataset.id))));
  };
  const VAZIO = { kind: "Atividade", title: "", tag: "", discipline: "Geral", owner: sessao.usuario, priority: "Normal", due: hoje, status: "A fazer", description: "", checklist: [], evidence: "", action: "", target: 0, progress: 0 };
  const abrirTarefa = (id) => {
    const d = id ? q.details[String(id)] : { item: { ...VAZIO, id: 0, revision: 0, author: sessao.usuario, created: "", updated: "" }, events: [] };
    if (!d) { aviso("Atividade não encontrada na cópia do quadro."); return; }
    const i = d.item;
    const dono = i.owner === sessao.usuario;
    const podeEditar = editor && (gerente || (dono && i.status !== "Concluída"));
    const escopo = gerente;   // título, tipo, TAG, disciplina, responsável, prioridade, prazo, descrição e meta
    const dis = (campoEscopo) => (!podeEditar || (campoEscopo && !escopo) ? "disabled" : "");
    const estados = q.states;   // as regras de conclusão/reabertura são conferidas no servidor
    $("p-detalhe").innerHTML = `<div class="superficie bloco" style="min-height:0;gap:10px">
      <div class="linha"><h3 class="sec">${id ? `#${i.id} • ${esc(i.title)}` : "Nova atividade"}</h3><span class="esp"></span><button class="btn" id="t-fechar">Fechar</button></div>
      ${id ? `<div class="mudo">Criada por ${esc(i.author)} em ${quando(i.created)} • atualizada em ${quando(i.updated)} • revisão ${i.revision}</div>` : ""}
      <div class="form-grade">
        <label>Tipo<select id="t-kind" ${dis(true)}>${opcoes(q.kinds, i.kind)}</select></label>
        <label style="grid-column:span 2">Título<input id="t-title" maxlength="180" value="${esc(i.title)}" ${dis(true)}></label>
        <label>TAG / documento<input id="t-tag" maxlength="250" value="${esc(i.tag)}" ${dis(true)}></label>
        <label>Disciplina<select id="t-disc" ${dis(true)}>${opcoes(q.disciplines, i.discipline)}</select></label>
        <label>Responsável<select id="t-owner" ${dis(true)}>${opcoes([...new Set([...q.users, i.owner])], i.owner)}</select></label>
        <label>Prioridade<select id="t-prio" ${dis(true)}>${opcoes(q.priorities, i.priority)}</select></label>
        <label>Prazo<input id="t-due" type="date" value="${esc(i.due)}" ${dis(true)}></label>
        <label>Status<select id="t-status" ${dis(false)}>${opcoes(estados, i.status)}</select></label>
        <label>Meta<input id="t-target" type="number" min="0" max="1000000" value="${i.target || 0}" ${dis(true)}></label>
        <label>Progresso<input id="t-progress" type="number" min="0" max="1000000" value="${i.progress || 0}" ${dis(false)}></label>
      </div>
      <label>Descrição<textarea id="t-desc" rows="3" maxlength="4000" ${dis(true)}>${esc(i.description)}</textarea></label>
      <div><b>Checklist</b> <span class="mudo">(Inspeção: todos marcados e evidência para concluir)</span>
        <div id="t-check">${(i.checklist || []).map((c, k) => `<label class="chk"><input type="checkbox" data-k="${k}" ${c.done ? "checked" : ""} ${dis(false)}> <span class="ck-txt">${esc(c.text)}</span></label>`).join("") || '<div class="mudo">Sem itens.</div>'}</div>
        ${podeEditar && escopo ? `<div class="linha" style="margin-top:6px"><input id="t-novo-item" maxlength="240" placeholder="Novo item do checklist" style="flex:1"><button class="btn" id="t-add">Adicionar</button></div>` : ""}</div>
      <label>Evidência<textarea id="t-evid" rows="2" maxlength="4000" ${dis(false)}>${esc(i.evidence)}</textarea></label>
      <label>Ação corretiva<textarea id="t-acao" rows="2" maxlength="4000" ${dis(false)}>${esc(i.action)}</textarea></label>
      <div class="linha">${podeEditar ? `<button class="btn primario" id="t-salvar">${ico("check")}Salvar</button>` : `<span class="mudo">${editor ? "Somente o responsável e a supervisão editam esta atividade." : "Seu perfil é somente leitura no planejamento."}</span>`}</div>
      ${id ? `<h3 class="sec" style="margin-top:6px">Comentários e histórico</h3>
        ${editor && (gerente || dono) ? `<div class="linha"><input id="t-coment" maxlength="2000" placeholder="Comentário (use @usuario para avisar)" style="flex:1"><button class="btn" id="t-comentar">Comentar</button></div>` : ""}
        <div class="eventos">${d.events.map((e) => `<div class="evento"><span class="mudo">${quando(e.stamp)} • ${esc(e.actor)} • ${esc(e.kind)}</span><div>${esc(String(e.detail).split("\n")[0])}</div></div>`).join("") || '<div class="mudo">Sem eventos.</div>'}</div>` : ""}
    </div>`;
    $("p-detalhe").scrollIntoView({ behavior: "smooth", block: "start" });
    let checklist = (i.checklist || []).map((c) => ({ ...c }));
    $("t-fechar").onclick = () => ($("p-detalhe").innerHTML = "");
    $("t-check").querySelectorAll("input[data-k]").forEach((c) => (c.onchange = () => (checklist[Number(c.dataset.k)].done = c.checked)));
    if ($("t-add")) $("t-add").onclick = () => {
      const t = $("t-novo-item").value.trim(); if (!t) return;
      checklist.push({ text: t, done: false });
      $("t-check").insertAdjacentHTML("beforeend", `<label class="chk"><input type="checkbox" data-k="${checklist.length - 1}"> <span class="ck-txt">${esc(t)}</span></label>`);
      const novo = $("t-check").querySelector(`input[data-k="${checklist.length - 1}"]`); novo.onchange = () => (checklist[Number(novo.dataset.k)].done = novo.checked);
      $("t-novo-item").value = "";
    };
    if ($("t-salvar")) $("t-salvar").onclick = async () => {
      const data = { kind: $("t-kind").value, title: $("t-title").value, tag: $("t-tag").value, discipline: $("t-disc").value, owner: $("t-owner").value,
        priority: $("t-prio").value, due: $("t-due").value, status: $("t-status").value, description: $("t-desc").value, checklist,
        evidence: $("t-evid").value, action: $("t-acao").value, target: parseInt($("t-target").value || "0", 10), progress: parseInt($("t-progress").value || "0", 10) };
      if (!data.title.trim() || !data.due) { aviso("Informe o título e o prazo."); return; }
      $("t-salvar").disabled = true;
      await pedir("plan_salvar", { id: i.id || 0, revision: i.revision || 0, data }, id ? `Salvar atividade #${id}` : "Criar atividade", () => desenharPlanejamento({}));
      if ($("t-salvar")) $("t-salvar").disabled = false;
    };
    if ($("t-comentar")) $("t-comentar").onclick = async () => {
      const m = $("t-coment").value.trim(); if (!m) return;
      $("t-comentar").disabled = true;
      await pedir("plan_comentar", { id: i.id, message: m }, `Comentar na atividade #${i.id}`, () => desenharPlanejamento({ abrir: i.id }));
      if ($("t-comentar")) $("t-comentar").disabled = false;
    };
  };
  const ligar = (id, campo, ev = "change") => $(id).addEventListener(ev, () => { planFiltro[campo] = id === "p-minhas" ? $(id).checked : $(id).value; desenharQuadro(); });
  ligar("p-resp", "resp"); ligar("p-disc", "disc"); ligar("p-minhas", "minhas"); comAtraso($("p-termo"), () => { planFiltro.termo = $("p-termo").value; desenharQuadro(); });
  if ($("p-nova")) $("p-nova").onclick = () => abrirTarefa(0);
  $("p-avisos").onclick = () => {
    const lista = av?.notifications || [];
    $("p-detalhe").innerHTML = `<div class="superficie bloco" style="min-height:0;gap:8px"><div class="linha"><h3 class="sec">Avisos</h3><span class="esp"></span>
      ${av?.unread ? `<button class="btn" id="av-lidos">Marcar todos como lidos</button>` : ""}<button class="btn" id="av-fechar">Fechar</button></div>
      ${lista.map((a) => `<button class="evento aviso-item${a.seen ? "" : " novo"}" data-item="${a.item}"><span class="mudo">${quando(a.stamp)}</span><div>${esc(a.detail)}</div></button>`).join("") || '<div class="mudo">Sem avisos.</div>'}</div>`;
    $("av-fechar").onclick = () => ($("p-detalhe").innerHTML = "");
    $("p-detalhe").querySelectorAll(".aviso-item").forEach((b) => (b.onclick = () => abrirTarefa(Number(b.dataset.item))));
    if ($("av-lidos")) $("av-lidos").onclick = () => pedir("plan_lido", {}, "Marcar avisos como lidos", () => desenharPlanejamento({}));
  };
  desenharQuadro();
  if (abrir) abrirTarefa(abrir);
}

// ---------------- Assistente Inteligente (motor no navegador, igual ao do app) ----------------
// Conversas na nuvem (as mesmas no celular e no computador), com cópia neste aparelho para abrir sem
// internet. Como no app, guarda perguntas e resumos, nunca as linhas de documentos: a tabela de uma
// pergunta antiga é recalculada com a base publicada quando alguém clica em "Ver tabela".
const CONV_MAX = 30, TURNOS_MAX = 40;
const CHAVE_CONVERSAS = () => "grd-web-assistente:" + sessao.usuario;
const CHAVE_CONV_PEND = () => "grd-web-assistente-pendentes:" + sessao.usuario;
const CHAVE_CONV_MIGR = () => "grd-web-assistente-nuvem:" + sessao.usuario;
const idConversa = (id) => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);
let conversa = null;
let nuvemConversas = null;   // true = nuvem ok • false = sem conexão agora • "sem-tabela" = SQL da fase 6 não rodado • null = não consultada
const lerLocal = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? padrao; } catch { return padrao; } };
function conversas() { const l = lerLocal(CHAVE_CONVERSAS(), []); return Array.isArray(l) ? l.filter((c) => c && idConversa(c.id) && Array.isArray(c.turns)) : []; }
function gravarLocais(lista) {
  try { localStorage.setItem(CHAVE_CONVERSAS(), JSON.stringify(lista.slice(0, CONV_MAX))); } catch { /* aparelho sem espaço: a nuvem continua valendo */ }
}
const pendentes = () => new Set(lerLocal(CHAVE_CONV_PEND(), []));
function marcarPendente(id, sim) {
  const p = pendentes();
  if (sim) p.add(id); else p.delete(id);
  localStorage.setItem(CHAVE_CONV_PEND(), JSON.stringify([...p]));
}
const falhaNuvemConv = (e) => (nuvemConversas = e && e.status === 404 ? "sem-tabela" : false);
const semLinhas = (a) => { if (!a) return a; const { rows, recalculada, ...resto } = a; return { ...resto, count: Array.isArray(rows) ? rows.length : a.count || 0 }; };
const resumoConversa = (c) => ({ id: c.id, title: String(c.title || "Nova conversa").slice(0, 120) || "Nova conversa",
  turns: c.turns.slice(-TURNOS_MAX).map((t) => ({ ...t, answer: semLinhas(t.answer) })) });
const enviarConversa = (r) => api("POST", "/rest/v1/assistente_conversas?on_conflict=usuario_id,id",
  { id: r.id, titulo: r.title, perguntas: r.turns.length, dados: r.turns }, "resolution=merge-duplicates,return=minimal");
async function guardarConversa(c) {
  const r = resumoConversa(c);
  gravarLocais([{ ...r, updated: Date.now() }, ...conversas().filter((x) => x.id !== r.id)]);
  try { await enviarConversa(r); marcarPendente(r.id, false); nuvemConversas = true; }
  catch (e) { marcarPendente(r.id, true); falhaNuvemConv(e); }
}
const listarNuvemConv = () => api("GET", `/rest/v1/assistente_conversas?select=id,titulo,perguntas,atualizado_em&order=atualizado_em.desc&limit=${CONV_MAX + 20}`);
// Sobe o que ficou só neste aparelho (sem internet na hora, ou conversas de antes da nuvem), tira daqui
// as que foram apagadas em outro aparelho e mantém 30 na nuvem. Devolve a lista da nuvem, ou null.
async function sincronizarConversas() {
  let nuvem;
  try { nuvem = await listarNuvemConv(); } catch (e) { falhaNuvemConv(e); return null; }
  nuvemConversas = true;
  const naNuvem = new Set(nuvem.map((x) => x.id)), primeira = !localStorage.getItem(CHAVE_CONV_MIGR()), pend = pendentes();
  const locais = conversas();
  const subir = locais.filter((c) => pend.has(c.id) || (primeira && !naNuvem.has(c.id)));
  for (const c of [...subir].reverse()) {   // mais antigas primeiro: a ordem fica a mesma na nuvem
    try { await enviarConversa(resumoConversa(c)); marcarPendente(c.id, false); } catch (e) { falhaNuvemConv(e); return nuvem; }
  }
  localStorage.setItem(CHAVE_CONV_MIGR(), "1");
  if (subir.length) { try { nuvem = await listarNuvemConv(); } catch (e) { falhaNuvemConv(e); return null; } }
  const sobra = nuvem.slice(CONV_MAX).map((x) => x.id).filter(idConversa);
  if (sobra.length) { try { await api("DELETE", `/rest/v1/assistente_conversas?id=in.(${sobra.join(",")})`); nuvem = nuvem.slice(0, CONV_MAX); } catch { /* fica para a próxima */ } }
  const ids = new Set(nuvem.map((x) => x.id)), pend2 = pendentes();
  gravarLocais(locais.filter((c) => ids.has(c.id) || pend2.has(c.id)).map((c) => ({ ...resumoConversa(c), updated: c.updated })));
  return nuvem;
}
async function abrirConversa(id) {
  if (!idConversa(id)) return null;
  const local = conversas().find((c) => c.id === id) || null;
  if (local && pendentes().has(id)) return local;   // a versão deste aparelho ainda não subiu: é a mais nova
  if (nuvemConversas !== "sem-tabela") {
    try {
      const l = await api("GET", `/rest/v1/assistente_conversas?select=id,titulo,dados,atualizado_em&id=eq.${id}`);
      if (l.length) {
        const c = { id: l[0].id, title: l[0].titulo, turns: Array.isArray(l[0].dados) ? l[0].dados : [] };
        gravarLocais([{ ...c, updated: Date.parse(l[0].atualizado_em) || Date.now() }, ...conversas().filter((x) => x.id !== id)]);
        return c;
      }
    } catch (e) { falhaNuvemConv(e); }
  }
  return local;
}
// Apaga uma conversa (ou todas). Com a nuvem ligada, só apaga daqui depois de apagar lá:
// senão ela voltaria na próxima sincronização.
async function apagarConversas(id = null) {
  if (id && !idConversa(id)) return;
  if (nuvemConversas !== "sem-tabela") {
    try { await api("DELETE", `/rest/v1/assistente_conversas?${id ? "id=eq." + id : "id=not.is.null"}`); }
    catch (e) { if (e.status !== 404) throw new Error("Sem conexão com a nuvem; nada foi apagado. Tente de novo."); nuvemConversas = "sem-tabela"; }
  }
  gravarLocais(id ? conversas().filter((c) => c.id !== id) : []);
  if (id) marcarPendente(id, false); else localStorage.removeItem(CHAVE_CONV_PEND());
  if (!id || conversa?.id === id) conversa = novaConversa();
}
// Linhas de uma resposta guardada sem elas: refaz a mesma pergunta, no mesmo contexto, com a base atual.
// Contexto de uma pergunta = a última consulta válida antes dela. Respostas prontas ("obrigado", "o que é GRD?")
// não contam: depois delas, "e de Elétrica?" continua valendo para a consulta anterior.
function contextoAntes(turns, k) {
  for (let i = k - 1; i >= 0; i--) {
    const a = turns[i].answer;
    if (a?.auto) continue;
    return a && a.request && !a.unavailable ? a.request : null;
  }
  return null;
}
async function linhasDoTurno(k) {
  const t = conversa.turns[k], a = t.answer;
  if (Array.isArray(a.rows)) return a;
  const prev = contextoAntes(conversa.turns, k);
  carregando("Recalculando a tabela com a base publicada…");
  try {
    const md = await modeloAssistente(t.question, prev);
    const novo = Assist.responder(md, t.question, prev);
    Object.assign(a, { rows: novo.rows, headers: novo.headers, recalculada: true });
  } finally { carregando(""); }
  return a;
}
async function modeloAssistente(pergunta, anterior) {
  await carregarAssist();
  let alvo = null;
  try { alvo = Assist.parse(pergunta, anterior); } catch { alvo = null; }
  const ext = { user: sessao.usuario, history: permitido("Indicadores") ? extras.indicadores : null, planilhas: planilhasDaBase() };
  if (alvo?.topic === "audit") ext.audit = permitido("Auditoria") ? await baixarSecao("auditoria") : null;
  if (alvo && ["my_work", "team_work"].includes(alvo.topic) && permitido("Planejamento")) { try { ext.work = await lerEspelho("planejamento"); } catch { ext.work = null; } }
  if (alvo?.topic === "novidades") { try { ext.mudancas = await mudancasDoPeriodo(alvo.term); } catch { ext.mudancas = null; } }
  return Assist.preparar(base, ext);
}
// "O que mudou hoje/ontem/nos últimos N dias" para o Volt: a base não tem a data de cada relatório, então compara a
// publicação anterior ao período com a base aberta (ou, para "ontem", com a última publicação de antes de hoje).
// A nuvem guarda as 10 últimas publicações: se o período começa antes delas, compara desde a mais antiga e avisa.
async function mudancasDoPeriodo(periodo) {
  if (!pub || !permitido("Rastreabilidade")) return null;
  const pubs = await listarPublicacoes();   // mais nova primeiro
  if (!pubs.length) return null;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dia = 864e5, h0 = hoje.getTime();
  const inicio = periodo === "hoje" ? h0 : periodo === "ontem" || periodo === "desde ontem" ? h0 - dia : h0 - (Number(periodo) - 1) * dia;
  const antesDe = (t) => pubs.find((p) => Date.parse(p.criada_em) < t);
  let ate = pub, nova = situacaoAtual();
  if (periodo === "ontem") {
    const p = antesDe(h0);
    if (!p) return { itens: [], desde: pub.criada_em, ate: pub.criada_em, nota: "A nuvem não tem publicação de antes de hoje para comparar." };
    if (p.pasta !== pub.pasta) { ate = p; nova = await situacaoDaPublicacao(p.pasta); }
  }
  let contra = antesDe(inicio), nota = "";
  if (!contra) { contra = pubs[pubs.length - 1]; nota = `A nuvem guarda só as 10 últimas publicações: comparei desde a mais antiga (${quandoLocal(contra?.criada_em)})`; }
  if (!contra || contra.pasta === ate.pasta || Date.parse(contra.criada_em) >= Date.parse(ate.criada_em)) return { itens: [], desde: contra?.criada_em || ate.criada_em, ate: ate.criada_em, nota };
  const antiga = await situacaoDaPublicacao(contra.pasta);
  return { itens: compararSituacoes(antiga, nova), desde: contra.criada_em, ate: ate.criada_em, nota };
}
// Cada análise rápida com o seu ícone (as análises e os textos vêm do motor, em assistente.js).
const ICONE_ANALISE = { "Painel executivo": "painel", "Mapa documental": "mapa", "Fila de tratamento": "fila", "Dossiê por TAG": "tag",
  "Reprovações repetidas": "repetir", "Evolução histórica": "tendencia", "Minhas atividades": "tarefa", "Carga da equipe": "equipe" };
// Poucas perguntas diretas de exemplo, diferentes das análises dos cartões. Aparecem com a conversa vazia;
// depois, cada resposta já traz as próximas perguntas sugeridas.
const PERGUNTAS_EXEMPLO = ["Resumo geral", "O que falta aprovar?", "Aguardando envio SIGEM", "Qual a última GRD?", "O que é AP/RP?"];
const podeAbrir = (area) => area === "Minha conta" || disponivel(area);
// Texto de exemplo da caixa de pergunta (no celular e no balão do Volt, curto, para caber).
const phPergunta = (tag, curto = innerWidth <= 520) => (curto ? (tag ? "Digite a TAG…" : "Pergunte ao Volt…")
  : tag ? "Digite a TAG e tecle Enter para consultar" : "Pergunte ao Volt do seu jeito, ex.: quantos reprovados tem na instrumentação?");
const dataBase = (iso) => quandoLocal(iso).replace(",", "");
// Selo da base que o Assistente consulta. Com base nova publicada, vira um botão para carregá-la.
function seloBaseAs() {
  if (baseNova) return `<button class="selo alerta" id="as-base" title="Publicada em ${dataBase(baseNova.criada_em)}; as respostas ainda usam a de ${dataBase(pub.criada_em)}. Clique para carregar a nova.">${ico("refresh")}Base nova disponível: carregar</button>`;
  return `<span class="selo" id="as-base" title="As respostas usam a base publicada em ${dataBase(pub.criada_em)}${base.last_run ? " (consolidada em " + quando(base.last_run) + ")" : ""}.">${ico("database")}Base: ${dataBase(pub.criada_em)}</span>`;
}
function ligarSeloBaseAs() { const b = $("as-base"); if (b && b.tagName === "BUTTON") b.onclick = atualizarBase; }
// ---------------- Volt: o nome e a cara do Assistente Inteligente ----------------
// O mesmo motor (assistente.js), a mesma conversa e as mesmas conversas salvas em dois lugares: a área Assistente
// Inteligente (tela cheia) e o balão flutuante, aberto de qualquer outra tela pelo botão redondo no canto. No
// celular o botão leva à tela cheia (lá o balão ocuparia a tela toda de qualquer jeito).
const VOLT_RAIO = '<svg class="raio" viewBox="0 0 24 24" aria-hidden="true"><path d="M13.4 2.4 5.4 13.2h5.6l-1.4 8.4 8.4-11.2h-5.7z"/></svg>';
const voltAv = (tipo = "") => `<span class="volt-av${tipo ? " " + tipo : ""}" aria-hidden="true">${VOLT_RAIO}</span>`;
const voltSaudacao = () => { const h = new Date().getHours(); return h >= 5 && h < 12 ? "Bom dia" : h >= 12 && h < 18 ? "Boa tarde" : "Boa noite"; };
// "maria.souza" → "Maria": o Volt chama pelo primeiro nome do usuário.
const voltNome = () => { const p = String(sessao?.usuario || "").split(/[._\-\s]/)[0]; return p ? p[0].toUpperCase() + p.slice(1) : ""; };
const novaConversa = () => ({ id: reqId(), title: "Nova conversa", turns: [] });
const botoesVoto = (t, idx) => `<span class="volt-voto" role="group" aria-label="A resposta ajudou?">` +
  [["bom", "👍", "Ajudou"], ["ruim", "👎", "Não ajudou"]].map(([v, e, d]) =>
    `<button type="button" class="${t.voto === v ? "on" : ""}" data-voto="${idx}|${v}" title="${d}" aria-pressed="${t.voto === v}">${e}</button>`).join("") + `</span>`;
const voltQuadro = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const voltPausa = (ms) => new Promise((r) => setTimeout(r, ms));
// Efeito elétrico do logotipo (eletrico.js) no Volt grande da conversa vazia. Roda só enquanto ele está na tela;
// sem WebGL2 ou com "reduzir movimento", fica só o brilho do CSS.
const MASCARA_VOLT = { largura: 100, altura: 100, desenhar(ctx) { ctx.beginPath(); ctx.arc(50, 50, 50, 0, Math.PI * 2); ctx.fill(); } };
const AURA_VOLT = { margem: 18, fios: 3, espessura: 1.1, estalo: 0.8, arcos: 0.35, velocidade: 1.4, intensidade: 0.6, brilho: 0.6,
  cintilar: 0.25, cursorIntensidade: 0.5, cursorRaio: 70 };
const auras = new Set();
function auraVolt(alvo, dono) {
  if (!alvo || menosMovimento.matches) return;
  const h = { dono, efeito: null, vivo: true };
  h.parar = () => { h.vivo = false; h.efeito?.parar(); h.efeito = null; auras.delete(h); };
  auras.add(h);
  import("./eletrico.js").then(({ eletrizar }) => { if (h.vivo && alvo.isConnected) h.efeito = eletrizar(alvo, MASCARA_VOLT, { ...AURA_VOLT, palco: alvo.parentElement }); })
    .catch(() => auras.delete(h));
}
function pararAuras(dono = null) { for (const h of [...auras]) if (!dono || h.dono === dono) h.parar(); }

// Uma pergunta por vez (vale para a tela cheia e o balão: a conversa é a mesma). voltUi é a conversa que está na
// tela agora: a resposta que chegar depois de trocar do balão para a tela cheia (ou o contrário) aparece nela.
let voltConsulta = null, voltUi = null;
// Conversa com o Volt: cabeçalho (conversa aberta e Conversas salvas), respostas e a caixa de pergunta. A mesma
// peça serve à tela cheia e ao balão; cada uma procura os seus elementos dentro da própria raiz.
const htmlConversa = (balao) => `<div class="as-cab" data-as="cab"></div>
  <div class="chat" data-as="chat"></div>
  <form class="as-entrada" data-as="form">
    <div class="as-campo">
      <button type="button" class="as-tag" data-as="tag" aria-pressed="false" title="Consultar uma TAG: o que você digitar em seguida é a TAG pesquisada">${ico("tag")}TAG</button>
      <input data-as="q" maxlength="350" placeholder="${phPergunta(false, balao || undefined)}" autocomplete="off" aria-label="Pergunta ao Volt" title="Enter envia • ↑ repete a última pergunta • Esc limpa o campo">
      <span class="as-dica" aria-hidden="true"><kbd>Enter ↵</kbd> envia</span>
    </div>
    <button type="button" class="btn as-limpar" data-as="limpar" title="Limpar a tela e começar outra conversa (esta continua salva em Conversas)">${ico("limpar")}<span class="rot-as">Limpar</span></button>
    <button class="btn primario as-enviar" data-as="enviar" title="Perguntar (Enter)">${ico("send")}<span class="rot-as">Perguntar</span></button>
  </form>`;
const htmlPensando = (texto) => `<div class="turno volt-pensando"><div class="pergunta">${esc(texto)}</div>
  <div class="r-linha">${voltAv("mini")}<div class="resposta"><span class="volt-dig" role="status" aria-label="O Volt está pensando"><i></i><i></i><i></i></span></div></div></div>`;
function montarConversa(raiz, { balao = false, aoDesenhar = null } = {}) {
  const q = (n) => raiz.querySelector(`[data-as="${n}"]`);
  const chat = q("chat"), cab = q("cab"), campo = q("q"), enviar = q("enviar"), limpar = q("limpar"), dono = balao ? "balao" : "area";
  let modoTag = false, vista = 0, emHist = false;   // vista: descarta a lista de conversas que chegar depois de voltar à conversa
  const tabelaHtml = (a) => `${a.recalculada ? `<div class="mudo">Tabela recalculada com a base publicada em ${quandoLocal(pub.criada_em)} (a conversa guarda só o resumo da resposta).</div>` : ""}<div class="tabela-caixa" style="max-height:360px"><table><thead><tr>${a.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${a.rows.slice(0, 500).map((r) => `<tr>${r.map((v) => `<td>${esc(v ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>${a.rows.length > 500 ? '<div class="mudo">Mostrando 500 linhas; exporte para ver todas.</div>' : ""}`;
  const renderTurno = (t, idx) => {
    const a = t.answer;
    const ins = (a.insights || []).map(([nivel, tit, det]) => `<div class="insight ${nivel}"><b>${esc(tit)}:</b> ${esc(det)}</div>`).join("");
    const met = (a.metrics || []).length ? `<div class="metricas">${a.metrics.map(([n, v]) => `<div class="metrica"><span class="mudo">${esc(n)}</span><b>${esc(typeof v === "number" ? fmt(v) : v)}</b></div>`).join("")}</div>` : "";
    const maxB = Math.max(1, ...(a.bars || []).map((b) => (b.length === 3 ? b[2] : b[1]) || 0));
    const bars = (a.bars || []).length ? `<div class="barras-as">${a.bars.slice(0, 12).map((b) => { const v = b[1] || 0, tot = b.length === 3 ? b[2] : maxB; return `<div class="ba"><span>${esc(b[0])}</span><div class="trilho"><div style="width:${100 * v / Math.max(1, tot)}%;background:${COR.amber}"></div></div><b>${fmt(v)}${b.length === 3 ? " • " + pct(v, tot) : ""}</b></div>`; }).join("")}</div>` : "";
    // "#ir:Área|aba" abre uma tela (respostas prontas do Volt); some quando o perfil não tem a área.
    const acts = (a.actions || []).filter(([, p]) => !String(p).startsWith("#ir:") || podeAbrir(String(p).slice(4).split("|")[0]))
      .map(([l, p]) => `<button class="chip-ex" data-p="${esc(p)}">${String(p).startsWith("#ir:") ? ico("expandir") : ""}${esc(l)}</button>`).join("");
    const nLinhas = Array.isArray(a.rows) ? a.rows.length : Number(a.count) || 0;
    // No balão, a tabela abre na tela cheia (cabe melhor); exportar funciona dos dois lugares.
    const ver = balao ? `<button class="btn" data-ver="${idx}" title="Abre a tabela no Assistente Inteligente, em tela cheia">${ico("expandir")}Ver tabela</button>` : `<button class="btn" data-ver="${idx}">Ver tabela</button>`;
    return `<div class="turno"><div class="pergunta">${esc(t.question)}<span class="mudo"> • ${esc(t.time)}</span></div>
      <div class="r-linha">${voltAv("mini")}<div class="resposta${a.unavailable ? " indisp" : ""}"><div class="r-texto">${esc(a.text)}</div>${ins}${met}${bars}
      ${nLinhas ? `<div class="linha"><span class="mudo">${fmt(nLinhas)} linha(s)</span><span class="esp"></span>${ver}${podeExportar() ? `<button class="btn" data-exp-as="${idx}">${ico("export")}Exportar</button>` : ""}</div>` : ""}
      ${a.advice ? `<div class="mudo">${esc(a.advice)}</div>` : ""}${acts ? `<div class="linha" style="flex-wrap:wrap;gap:6px">${acts}</div>` : ""}
      <div class="linha volt-rodape"><div class="mudo pequeno">Fonte: ${esc(a.source)}</div><span class="esp"></span>${botoesVoto(t, idx)}</div><div data-tab="${idx}"></div></div></div></div>`;
  };
  // Conversa vazia: o Volt se apresenta (com o efeito elétrico) e sugere por onde começar.
  const vazio = () => {
    const nome = voltNome();
    const analises = balao ? `<div class="volt-analises" role="group" aria-label="Análises rápidas">${Assist.CATALOGO.map(([t, d, p]) => `<button class="chip-ex" data-p="${esc(p)}" title="${esc(t)}: ${esc(d)}">${ico(ICONE_ANALISE[t] || "bot")}<span>${esc(t)}</span></button>`).join("")}</div>` : "";
    return `<div class="as-vazio${balao ? " compacto" : ""}">
      <div class="volt-heroi">${voltAv("grande")}</div>
      <h3>${voltSaudacao()}${nome ? ", " + esc(nome) : ""}! Eu sou o Volt.</h3>
      <p class="mudo">${balao ? "Pergunte do seu jeito sobre a base publicada ou comece por uma análise rápida." : "Escolha uma análise rápida acima ou pergunte do seu jeito na caixa abaixo."}</p>
      ${analises}<div class="as-exemplos"><span class="mudo pequeno">Experimente:</span>${PERGUNTAS_EXEMPLO.map((e) => `<button class="chip-ex" data-p="${esc(e)}">${esc(e)}</button>`).join("")}</div></div>`;
  };
  // Cabeçalho do painel: a conversa aberta e o acesso às conversas salvas.
  const desenharCab = () => {
    const n = conversa.turns.length;
    cab.innerHTML = `<span class="as-cab-tit">${ico("chat")}<b>${esc(n ? conversa.title : "Nova conversa")}</b>${n ? `<span class="mudo">• ${n} pergunta${n > 1 ? "s" : ""}</span>` : ""}</span>
      <button class="btn mini" data-as="hist" title="Abrir as conversas salvas (as mesmas no celular e no computador)">${ico("history")}Conversas</button>`;
    cab.querySelector('[data-as="hist"]').onclick = historico;
  };
  // Tabela de uma resposta, aberta logo abaixo dela (rolar: leva a conversa até essa resposta).
  const abrirTabela = async (k, rolar = false) => {
    const alvo = chat.querySelector(`[data-tab="${k}"]`);
    if (!alvo) return;
    if (alvo.innerHTML && !rolar) { alvo.innerHTML = ""; return; }
    let a;
    try { a = await linhasDoTurno(k); } catch (e) { aviso("Não foi possível montar a tabela: " + e.message); return; }
    if (!alvo.isConnected) return;
    alvo.innerHTML = tabelaHtml(a);
    if (!rolar) return;
    const t = alvo.closest(".turno");
    if (chat.scrollHeight > chat.clientHeight + 1) chat.scrollTop = Math.max(0, t.offsetTop - 10);
    else t.scrollIntoView({ block: "start" });
  };
  const ligarChat = () => {
    chat.querySelectorAll("[data-ver]").forEach((b) => (b.onclick = () => {
      const k = Number(b.dataset.ver);
      if (!balao) { abrirTabela(k); return; }
      voltTabela = k; fecharVolt(false); irPara("Assistente Inteligente");
    }));
    chat.querySelectorAll("[data-exp-as]").forEach((b) => (b.onclick = async () => {
      let a;
      try { a = await linhasDoTurno(Number(b.dataset.expAs)); } catch (e) { aviso("Não foi possível montar a tabela: " + e.message); return; }
      exportarExcel("Assistente", a.headers, a.rows, (r) => r.map((v) => v ?? ""), [["Pergunta ao assistente", conversa.turns[Number(b.dataset.expAs)]?.question ?? ""]]);
    }));
    // 👍/👎: fica na própria conversa (local e nuvem); o relatório semanal do Volt lista as marcadas como "não ajudou".
    chat.querySelectorAll("[data-voto]").forEach((b) => (b.onclick = () => {
      const [k, v] = b.dataset.voto.split("|"), t = conversa.turns[Number(k)];
      if (!t) return;
      t.voto = t.voto === v ? undefined : v;
      if (!t.voto) delete t.voto;
      b.parentElement.outerHTML = botoesVoto(t, Number(k));
      ligarChat();
      if (t.voto) aviso(t.voto === "bom" ? "Obrigado! Que bom que ajudou." : "Obrigado! Vou usar isso para melhorar o Volt.", 2500);
      guardarConversa(conversa);
    }));
    chat.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => {
      const p = b.dataset.p;
      if (!p.startsWith("#ir:")) { perguntar(p); return; }
      const [area, aba] = p.slice(4).split("|");
      if (balao) fecharVolt(false);
      irPara(area, aba ? { aba } : {});
    }));
  };
  const render = () => {
    vista++; emHist = false;
    pararAuras(dono);
    const n = conversa.turns.length, pend = voltConsulta && voltConsulta.conv === conversa ? voltConsulta.texto : null;
    desenharCab();
    aoDesenhar?.(n);
    enviar.disabled = !!voltConsulta;
    limpar.disabled = !n || !!voltConsulta;
    chat.classList.toggle("vazio", !n && !pend);
    chat.innerHTML = (n ? conversa.turns.map(renderTurno).join("") : pend ? "" : vazio()) + (pend ? htmlPensando(pend) : "");
    ligarChat();
    if (!n && !pend) { auraVolt(chat.querySelector(".volt-heroi .volt-av"), dono); return; }
    // A pergunta mais recente vai para o alto da conversa: a resposta é lida do começo, logo acima da caixa de
    // pergunta (resposta curta: a conversa simplesmente desce até o fim). No celular quem rola é a página.
    const ult = chat.lastElementChild;
    if (chat.scrollHeight > chat.clientHeight + 1) chat.scrollTop = Math.max(0, ult.offsetTop - 10);
    else { const r = ult.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight * 0.6) ult.scrollIntoView({ block: "start" }); }
  };
  // Devolve true quando a pergunta foi respondida (a recusa do motor também é uma resposta). Enquanto o Volt
  // calcula, a pergunta já aparece na conversa com ele "pensando" (sem a tela de carregando por cima).
  // digitado: o texto que estava na caixa (sai dela na hora; volta para ela se a consulta falhar).
  const perguntar = async (texto, digitado = null) => {
    texto = String(texto || "").trim();
    if (!texto || voltConsulta) return false;
    if (/ $/.test(texto) || texto === "Dossiê TAG") { campo.value = texto.trim() + " "; campo.focus(); return false; }
    // Contexto = consulta válida da última pergunta (chat_history.context do app).
    const conv = conversa;
    const prev = contextoAntes(conv.turns, conv.turns.length);
    let ok = false;
    voltConsulta = { texto, conv };
    if (digitado !== null) campo.value = "";
    enviar.disabled = true; limpar.disabled = true;
    pararAuras(dono);
    if (!conv.turns.length) { chat.innerHTML = ""; chat.classList.remove("vazio"); }
    chat.insertAdjacentHTML("beforeend", htmlPensando(texto));
    if (chat.scrollHeight > chat.clientHeight + 1) chat.scrollTop = chat.scrollHeight;
    else chat.lastElementChild.scrollIntoView({ block: "nearest" });
    const minhaVista = vista, t0 = performance.now();
    await voltQuadro();   // desenha o "pensando" antes de calcular (o cálculo segura a tela)
    try {
      const md = await modeloAssistente(texto, prev);
      const a = Assist.responder(md, texto, prev);
      conv.turns.push({ question: texto, time: new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }), answer: a });
      conv.turns = conv.turns.slice(-TURNOS_MAX);
      if (conv.title === "Nova conversa") conv.title = texto.slice(0, 70);
      guardarConversa(conv);   // aparelho na hora; nuvem em seguida (sem internet, sobe depois)
      ok = true;
    } catch (e) { aviso("Falha ao consultar: " + e.message); }
    const resta = 350 - (performance.now() - t0);
    if (resta > 0) await voltPausa(resta);   // o Volt "pensa" ao menos um instante: a resposta não pisca na tela
    voltConsulta = null;
    if (!chat.isConnected) { if (voltUi?.conectado()) voltUi.receber(); return ok; }   // trocou entre o balão e a tela cheia
    if (!ok && digitado !== null && !campo.value) campo.value = digitado;   // falhou: a pergunta volta à caixa para tentar de novo
    if (emHist || vista !== minhaVista) { enviar.disabled = false; limpar.disabled = !conversa.turns.length; return ok; }   // abriu as Conversas enquanto isso
    render();
    if (matchMedia("(pointer:fine)").matches) campo.focus();   // no celular não abre o teclado sozinho
    return ok;
  };
  // Botão TAG: o que for digitado em seguida é a TAG consultada (vira "TAG …" na pergunta).
  const ligarTag = (sim) => {
    modoTag = sim;
    q("tag").classList.toggle("on", sim);
    q("tag").setAttribute("aria-pressed", String(sim));
    campo.placeholder = phPergunta(sim, balao || undefined);
  };
  q("tag").onclick = () => { ligarTag(!modoTag); campo.focus(); };
  q("form").onsubmit = async (e) => {
    e.preventDefault();
    if (voltConsulta) return;
    const digitado = campo.value;
    let t = digitado.trim();
    const comTag = modoTag && !!t;
    if (comTag) t = "TAG " + t.replace(/^tag\b\s*[:=#-]?\s*/i, "");
    if ((await perguntar(t, digitado)) && comTag && campo.isConnected) ligarTag(false);
  };
  campo.onkeydown = (e) => {
    if (e.key === "Escape" && (campo.value || modoTag)) { e.preventDefault(); campo.value = ""; ligarTag(false); }
    else if (e.key === "ArrowUp" && !campo.value && conversa.turns.length) { e.preventDefault(); campo.value = conversa.turns[conversa.turns.length - 1].question; }
    else if (e.key === "Backspace" && !campo.value && modoTag) ligarTag(false);
  };
  limpar.onclick = () => {
    if (!conversa.turns.length || voltConsulta) return;
    conversa = novaConversa();
    render();
    aviso("Conversa limpa. A anterior continua salva em Conversas.");
    campo.focus();
  };
  const historico = async () => {
    const minha = ++vista;
    emHist = true;
    pararAuras(dono);
    const cabHist = (titulo, extra = "") => {
      cab.innerHTML = `<span class="as-cab-tit">${ico("history")}<b>${titulo}</b></span>${extra}<button class="btn mini" data-as="voltar">${ico("back")}${balao ? "Voltar" : "Voltar à conversa"}</button>`;
      cab.querySelector('[data-as="voltar"]').onclick = () => render();
    };
    cabHist("Conversas salvas");
    chat.classList.remove("vazio");
    chat.innerHTML = esperando("Carregando conversas…");
    const nuvem = await sincronizarConversas();
    if (!chat.isConnected || minha !== vista) return;
    const lista = (nuvem ? nuvem.map((x) => ({ id: x.id, title: x.titulo, n: x.perguntas, quando: quandoLocal(x.atualizado_em) }))
      : conversas().map((c) => ({ id: c.id, title: c.title, n: c.turns.length, quando: c.updated ? new Date(c.updated).toLocaleString("pt-BR") : "" }))).filter((c) => idConversa(c.id));
    const onde = nuvem ? (balao ? "Suas conversas" : "Suas conversas (as mesmas no celular e no computador)")
      : nuvemConversas === "sem-tabela" ? "Conversas salvas neste aparelho" : balao ? "Neste aparelho (nuvem fora agora)" : "Conversas salvas neste aparelho (nuvem indisponível agora)";
    cabHist(onde, lista.length ? '<button class="btn mini" data-as="apagar-todas">Apagar todas</button>' : "");
    chat.innerHTML = `<div class="conv-lista">
      ${lista.map((c) => `<div class="conv-item"><button class="evento" data-c="${c.id}"><b>${esc(c.title)}</b><span class="mudo"> • ${fmt(c.n)} pergunta(s)${c.quando ? " • " + esc(c.quando) : ""}</span></button><button class="btn conv-apagar" data-apagar="${c.id}" title="Apagar esta conversa">✕</button></div>`).join("") || '<div class="mudo">Nenhuma conversa salva.</div>'}</div>`;
    chat.querySelectorAll("[data-c]").forEach((b) => (b.onclick = async () => {
      if (voltConsulta) { aviso("Espere o Volt terminar a resposta."); return; }
      carregando("Abrindo a conversa…");
      let c = null;
      try { c = await abrirConversa(b.dataset.c); } finally { carregando(""); }
      if (!c) { aviso("Conversa não encontrada (pode ter sido apagada em outro aparelho)."); historico(); return; }
      conversa = c; render();
    }));
    chat.querySelectorAll("[data-apagar]").forEach((b) => (b.onclick = async () => {
      if (!confirm("Apagar esta conversa?")) return;
      try { await apagarConversas(b.dataset.apagar); aviso("Conversa apagada."); } catch (e) { aviso(e.message); }
      historico();
    }));
    const todas = cab.querySelector('[data-as="apagar-todas"]');
    if (todas) todas.onclick = async () => {
      if (!confirm(nuvem ? "Apagar TODAS as suas conversas do Assistente (no celular e no computador)?" : "Apagar todas as conversas salvas neste aparelho?")) return;
      try { await apagarConversas(); aviso("Conversas apagadas."); render(); } catch (e) { aviso(e.message); }
    };
  };
  const ui = {
    perguntar, abrirTabela,
    conectado: () => chat.isConnected,
    // Resposta de uma pergunta feita na outra tela (balão ↔ tela cheia): entra na conversa, se ela estiver à vista.
    receber: () => { if (emHist) { enviar.disabled = false; limpar.disabled = !conversa.turns.length; } else render(); },
  };
  voltUi = ui;
  render();
  if (matchMedia("(pointer:fine)").matches) campo.focus();
  sincronizarConversas();   // sobe o que ficou só neste aparelho, sem esperar
  return ui;
}

// Tela cheia: o Volt no título, os selos (somente leitura e a base consultada), as análises rápidas em cartões com
// ícone e a conversa num painel próprio, com a caixa de pergunta fixa embaixo e as respostas crescendo acima dela.
let voltTabela = null;   // "Ver tabela" no balão: a tabela daquela resposta abre aqui, na tela cheia
function desenharAssistente() {
  if (!Assist) {   // Volt ainda não baixado: espera ele chegar e desenha (só se a tela continuar aberta)
    $("conteudo").innerHTML = `<div class="pagina">${esperando("Abrindo o Volt…")}</div>`;
    carregarAssist().then(() => { if (atual === "Assistente Inteligente") desenharAssistente(); })
      .catch(() => { if (atual === "Assistente Inteligente") $("conteudo").innerHTML = `<div class="pagina"><div class="superficie">Não foi possível abrir o Volt agora. Confira a internet e clique em Recarregar.</div></div>`; });
    return;
  }
  if (!conversa) conversa = novaConversa();
  fecharVolt(false);
  const analise = ([t, d, p]) => `<button class="cat" data-p="${esc(p)}" title="${esc(t)}: ${esc(d)}">${ico(ICONE_ANALISE[t] || "bot")}<span class="cat-txt"><b>${esc(t)}</b><span class="mudo">${esc(d)}</span></span></button>`;
  $("conteudo").innerHTML = `<div class="pagina assistente">
    <div class="secao-topo"><div class="tit">
      <div class="as-titulo">${voltAv("titulo")}<h2 class="titulo">Volt <span class="as-sub">· Assistente Inteligente</span></h2><span class="selos">
        <span class="selo" title="O Volt só lê a base publicada: não altera, não envia e não apaga nenhum registro.">${ico("cadeado")}Somente leitura</span>${seloBaseAs()}</span></div>
      <div class="mudo">Perguntas em português sobre a base publicada • sem IA externa: as respostas são calculadas aqui, no navegador</div></div></div>
    <div class="catalogo" id="as-catalogo" role="group" aria-label="Análises rápidas">${Assist.CATALOGO.map(analise).join("")}</div>
    <section class="superficie as-painel" aria-label="Conversa com o Volt">${htmlConversa(false)}</section></div>`;
  ligarSeloBaseAs();
  const cat = $("as-catalogo");
  // Com a conversa andando, os cartões encolhem e sobra altura.
  const ui = montarConversa($("conteudo").querySelector(".as-painel"), { aoDesenhar: (n) => cat.classList.toggle("compacto", n > 0) });
  cat.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => ui.perguntar(b.dataset.p)));
  if (voltTabela !== null) { const k = voltTabela; voltTabela = null; ui.abrirTabela(k, true); }
}

// Balão flutuante: o botão redondo no canto de todas as telas (menos a do próprio Assistente), para quem tem a área
// Assistente Inteligente no perfil (e fora de manutenção). Abre um painel por cima da tela, que fica onde está.
const estreito = matchMedia("(max-width: 820px)");
const TITULO_FAB = "Volt: pergunte sobre a base sem sair desta tela";
let voltAberto = false;
function voltStatus() {
  if (!pub) return "";
  return baseNova ? `<button type="button" class="volt-base" data-as="base" title="Publicada em ${dataBase(baseNova.criada_em)}; as respostas ainda usam a de ${dataBase(pub.criada_em)}.">${ico("refresh")}Base nova disponível: carregar</button>`
    : `<span class="volt-on" title="As respostas usam a base publicada em ${dataBase(pub.criada_em)}">Pronto • base de ${dataBase(pub.criada_em)}</span>`;
}
function montarVolt() {
  if ($("volt-fab")) return;
  const b = document.createElement("button");
  b.id = "volt-fab"; b.type = "button"; b.className = "volt-fab"; b.hidden = true; b.title = TITULO_FAB;
  b.setAttribute("aria-label", "Volt, o assistente do GRD"); b.setAttribute("aria-expanded", "false"); b.setAttribute("aria-controls", "volt-painel");
  b.innerHTML = `<span class="volt-fab-rot" aria-hidden="true">Pergunte ao Volt</span><span class="volt-fab-base"><span class="volt-fab-brilho"></span><span class="volt-fab-anel"></span>
    <span class="volt-fab-orbe">${VOLT_RAIO}<svg class="x" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></span></span>`;
  b.onclick = () => (voltAberto ? fecharVolt() : abrirVolt());
  $("tela-app").appendChild(b);
}
function atualizarVolt() {
  const fab = $("volt-fab");
  if (!fab) return;
  const pode = !!sessao && !$("tela-app").hidden && disponivel("Assistente Inteligente") && atual !== "Assistente Inteligente";
  fab.hidden = !pode;
  document.body.classList.toggle("com-volt", pode);
  if (!pode) { fecharVolt(false); $("volt-dica")?.remove(); return; }
  const st = document.querySelector('#volt-painel [data-as="status"]');
  if (st) st.innerHTML = voltStatus();   // base recarregada: o balão aberto mostra a data nova
}
function abrirVolt() {
  if (!sessao || !disponivel("Assistente Inteligente") || atual === "Assistente Inteligente") return;
  $("volt-dica")?.remove();
  if (estreito.matches) { irPara("Assistente Inteligente"); return; }   // celular: a conversa em tela cheia
  if (voltAberto) { $("volt-painel")?.querySelector('[data-as="q"]')?.focus(); return; }
  if (!Assist) { carregarAssist().then(abrirVolt, () => aviso("Não foi possível abrir o Volt agora. Confira a internet.")); return; }
  if (!conversa) conversa = novaConversa();
  const p = document.createElement("section");
  p.id = "volt-painel"; p.className = "volt-painel";
  p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Volt, o assistente do GRD");
  p.innerHTML = `<header class="volt-topo">${voltAv("topo")}<div class="volt-id"><b>Volt</b><span class="volt-status" data-as="status">${voltStatus()}</span></div>
      <button type="button" class="btn volt-acao" data-as="cheia" title="Abrir em tela cheia (Assistente Inteligente)" aria-label="Abrir em tela cheia">${ico("expandir")}</button>
      <button type="button" class="btn volt-acao" data-as="fechar" title="Fechar (Esc)" aria-label="Fechar o Volt">${ico("fechar")}</button></header>
    <div class="volt-corpo">${htmlConversa(true)}</div>`;
  $("tela-app").appendChild(p);
  voltAberto = true;
  document.body.classList.add("volt-aberto");
  const fab = $("volt-fab");
  fab.classList.add("aberto"); fab.setAttribute("aria-expanded", "true"); fab.title = "Fechar o Volt";
  p.querySelector('[data-as="fechar"]').onclick = () => fecharVolt();
  p.querySelector('[data-as="cheia"]').onclick = () => { fecharVolt(false); irPara("Assistente Inteligente"); };
  p.querySelector(".volt-topo").addEventListener("click", (e) => { if (e.target.closest('[data-as="base"]')) atualizarBase(); });
  montarConversa(p.querySelector(".volt-corpo"), { balao: true });
}
// "Perguntar ao Volt" de uma tela (Central de consulta, Rastreabilidade): abre o balão (no celular, a tela cheia) e já
// faz a pergunta na conversa atual. A tela de onde veio fica como está.
async function perguntarAoVolt(texto) {
  if (!sessao || !disponivel("Assistente Inteligente")) return;
  if (estreito.matches || atual === "Assistente Inteligente") { if (atual !== "Assistente Inteligente") irPara("Assistente Inteligente"); }
  else abrirVolt();
  // espera o balão montar e a pergunta anterior terminar (até ~15 s), para não perder o clique
  for (let i = 0; i < 300 && (!voltUi?.conectado() || voltConsulta); i++) await new Promise((r) => setTimeout(r, 50));
  if (voltUi?.conectado() && !voltConsulta) voltUi.perguntar(texto);
  else aviso("O Volt ainda está respondendo a pergunta anterior. Tente de novo em instantes.");
}
function fecharVolt(focar = true) {
  pararAuras("balao");
  $("volt-painel")?.remove();
  const estava = voltAberto;
  voltAberto = false;
  document.body.classList.remove("volt-aberto");
  const fab = $("volt-fab");
  if (!fab) return;
  fab.classList.remove("aberto"); fab.setAttribute("aria-expanded", "false"); fab.title = TITULO_FAB;
  if (focar && estava && !fab.hidden) fab.focus();
}
// Apresentação: na primeira vez que o botão aparece para a conta neste aparelho, o Volt se apresenta num balãozinho.
function apresentarVolt() {
  const fab = $("volt-fab");
  if (!sessao || !fab || fab.hidden || voltAberto || $("volt-dica") || document.querySelector(".tour")) return;
  const chave = "grd-web-volt-visto:" + sessao.usuario;
  try { if (localStorage.getItem(chave)) return; localStorage.setItem(chave, "1"); } catch { return; }
  const nome = voltNome();
  const d = document.createElement("div");
  d.id = "volt-dica"; d.className = "volt-dica"; d.setAttribute("role", "status");
  d.innerHTML = `<button type="button" class="volt-dica-x" aria-label="Fechar">×</button><b>${nome ? "Oi, " + esc(nome) + "! " : "Oi! "}Eu sou o Volt ⚡</b><span>O assistente do GRD. Clique para perguntar sobre a base, de qualquer tela.</span>`;
  $("tela-app").appendChild(d);
  d.onclick = (e) => { d.remove(); if (!e.target.closest(".volt-dica-x")) abrirVolt(); };
  setTimeout(() => d.remove(), 15000);
}
// Esc fecha o balão (o campo de pergunta e os filtros de coluna usam o Esc antes).
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !voltAberto || e.defaultPrevented || document.querySelector(".tour, .modal-fundo")) return;
  fecharVolt();
});
estreito.addEventListener("change", () => { if (estreito.matches) fecharVolt(false); });

// ---------------- Automações (executor próprio do notebook: agendamentos, e-mails programados, fila e histórico) ----------------
// Quem roda é o notebook (tarefa "GRD Automacoes Nuvem", sem o programa servidor). A ponte traz a fotografia
// (espelho "automacoes", versão 2) e o sinal de vida do executor (espelho "servidor", a cada 30 s). Destinatários
// e textos dos e-mails programados vêm só para administradores (espelho "automacoes_email", área Configurações).
const COR_EXEC = { "CONCLUÍDA": COR.green, "ATENÇÃO": COR.gold, FALHA: COR.red, PERDIDA: COR.red, INTERROMPIDA: COR.red, BLOQUEADA: COR.red,
  CANCELADA: COR.muted, "NA FILA": COR.blue, AGUARDANDO: COR.gold, EXECUTANDO: COR.blue };
const COR_ETAPA = { OK: COR.green, "ATENÇÃO": COR.gold, FALHA: COR.red, PULADA: COR.muted };
const AU_ATIVOS = ["NA FILA", "AGUARDANDO", "EXECUTANDO"], AU_PROBLEMAS = ["FALHA", "PERDIDA", "INTERROMPIDA", "BLOQUEADA", "ATENÇÃO"];
const DIAS_AU = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const AU_EMAIL = "Enviar e-mail";
const au = { a: null, emails: null, aba: "rotinas", filtro: "todas", plano: 0, sel: 0, form: null, painel: false, timer: 0, foco: null };

// Horários do notebook vêm no horário local dele ("AAAA-MM-DD HH:MM:SS") e são mostrados assim, como nos
// agendamentos. A diferença para o relógio deste aparelho (outro fuso) sai do próprio painel: ele foi enviado
// às _em (instante) com o relógio do notebook em clock. Arredondada a 15 min.
let auFuso = 0;
const auAgora = () => new Date(Date.now() - auFuso);
const auDoInstante = (iso) => (iso ? new Date(Date.parse(iso) - auFuso) : null);
const auData = (s) => (s instanceof Date ? s : s ? new Date(String(s).replace(" ", "T")) : null);
function auQuando(s) {
  const d = auData(s);
  if (!d || isNaN(d)) return "—";
  const hh = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const hoje = auAgora(); hoje.setHours(0, 0, 0, 0);
  const dia = Math.round((new Date(d).setHours(0, 0, 0, 0) - hoje) / 864e5);
  if (dia === 0) return "hoje " + hh;
  if (dia === 1) return "amanhã " + hh;
  if (dia === -1) return "ontem " + hh;
  return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }).replace(".", "") + " " + hh;
}
function auDur(seg) {
  if (seg == null || !isFinite(seg) || seg < 0) return "—";
  seg = Math.round(seg);
  if (seg < 60) return seg + " s";
  if (seg < 3600) return Math.floor(seg / 60) + " min" + (seg % 60 ? " " + (seg % 60) + " s" : "");
  return Math.floor(seg / 3600) + " h " + String(Math.floor((seg % 3600) / 60)).padStart(2, "0") + " min";
}
const auJanela = (m) => (m < 60 ? m + " min" : m / 60 + " h");
const auPill = (estado, vivo = false, cor = null) => `<span class="au-pill${vivo ? " vivo" : ""}" style="--c:${cor || COR_EXEC[estado] || COR.muted}">${esc(estado)}</span>`;
// Próximos horários de um agendamento (mesma regra do notebook), para a prévia do formulário.
function auProximos(horarios, dias, n = 3) {
  const out = [], agora = auAgora();
  for (let k = 0; k < 9 && out.length < n; k++) {
    const d = new Date(agora); d.setDate(d.getDate() + k);
    if (!dias.includes((d.getDay() + 6) % 7)) continue;
    for (const h of [...horarios].sort()) {
      const t = new Date(d); t.setHours(Number(h.slice(0, 2)), Number(h.slice(3)), 0, 0);
      if (t > agora && out.length < n) out.push(t);
    }
  }
  return out;
}
// Sinal do executor: parado depois de 3 min sem sinal (a ponte renova a cada 30 s).
function auExecutor() {
  const s = notebook?.executor;
  if (!notebookOnline()) return { cor: COR.muted, txt: "Sem informação", extra: "o notebook está sem sinal" };
  if (!s?.visto_em) return { cor: COR.red, txt: "Parado", extra: "ainda não deu sinal de vida" };
  const seg = (Date.now() - Date.parse(s.visto_em)) / 1000;
  if (seg > 180) return { cor: COR.red, txt: "Parado", extra: "sem sinal desde " + auQuando(auDoInstante(s.visto_em)) };
  return { cor: COR.green, txt: "Ativo", extra: s.execucao ? `executando nº ${s.execucao}${s.etapa ? " • " + s.etapa : ""}` : `livre • sinal há ${auDur(Math.max(0, seg))}`, s };
}
function auRotinaTexto(a, nome) {
  const c = (a.catalogo || []).find((x) => x.nome === nome);
  if (!c) return "";
  // limites em segundos, por etapa; a etapa que passa do limite é encerrada e conta como falha
  const lim = c.etapas.filter((e) => a.limites?.[e]).map((e) => (c.etapas.length > 1 ? `${e} ${auDur(a.limites[e])}` : auDur(a.limites[e])));
  return `${c.descricao} Etapas: ${c.etapas.join(" → ")}.` + (lim.length ? ` Tempo limite: ${lim.join(", ")}.` : "")
    + (c.so_admin ? " Só administrador." : "");
}
// Rotinas que se agendam e executam na aba Rotinas (o e-mail precisa do e-mail programado: destinatários e textos).
const auRotinasLivres = (a) => (a.catalogo || []).filter((c) => !c.precisa_plano && c.nome !== AU_EMAIL);

// ---- E-mail programado: a mesma montagem do notebook (email_automacao.py), para a prévia do formulário.
const EM_DIAS = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"];
const EM_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const emEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const emN = (v) => (Number.isInteger(v) ? String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ".") : String(v));
const em2 = (n) => String(n).padStart(2, "0");
const emHora = (d) => em2(d.getHours()) + ":" + em2(d.getMinutes());
const emDia = (d) => em2(d.getDate()) + "/" + em2(d.getMonth() + 1) + "/" + d.getFullYear();
const emSaudacao = (d) => (d.getHours() >= 5 && d.getHours() < 12 ? "Bom dia" : d.getHours() >= 12 && d.getHours() < 18 ? "Boa tarde" : "Boa noite");
const emTurno = (d) => (d.getHours() >= 5 && d.getHours() < 12 ? "manhã" : d.getHours() >= 12 && d.getHours() < 18 ? "tarde" : "noite");
const emQuando = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(v || "")); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : String(v || "—"); };
const emTitulo = (s) => (s === s.toUpperCase() && s !== s.toLowerCase() ? s.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (m, x, y) => x + y.toUpperCase()) : s);
const emPreencher = (modelo, vals) => modelo.replace(/\{([\p{L}\p{N}_]+)\}/gu, (m, k) => (Object.prototype.hasOwnProperty.call(vals, k) ? String(vals[k]) : m));
function emHorarioDoTexto(horarios, programado, envio) {
  if (programado) return emHora(programado);
  const agora = emHora(envio), antes = [...horarios].sort().filter((h) => h <= agora);
  return antes.length ? antes[antes.length - 1] : "";
}
function emValores(resumo, envio, programado) {
  const ref = programado || envio, r = resumo || {}, n = (k) => emN(r[k] ?? "—");
  return { saudacao: emSaudacao(envio), turno: emTurno(ref), data: emDia(envio), hora: emHora(ref), dia_semana: EM_DIAS[(envio.getDay() + 6) % 7],
    documentos: n("documentos"), aprovados: n("aprovados"), reprovados: n("reprovados"), analise: n("analise"), revisar: n("revisar"),
    situacao: String(r.situacao || "—"), consolidacao: emQuando(r.consolidacao) };
}
function emMontar(cfg, horarios, resumo, envio, programado, { aviso = "", notaPlanilha = "", teste = false } = {}) {
  const hhmm = emHorarioDoTexto(horarios, programado, envio), v = (cfg.por_horario || {})[hhmm] || {};
  const vals = emValores(resumo, envio, programado), hora = emHora(envio);
  const assunto = (teste ? "[TESTE] " : "") + (aviso ? "[ATENÇÃO] " : "") + emPreencher(v.assunto || cfg.assunto, vals);
  const p = ['<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#14212E;line-height:1.45">'];
  if (teste) p.push('<p style="background:#E8F1FB;border-left:4px solid #1D4ED8;padding:8px 12px">Mensagem de <b>teste</b>, '
    + "enviada só para a conta do Outlook do notebook. Os destinatários não receberam.</p>");
  if (aviso) p.push(`<p style="background:#FFF4E0;border-left:4px solid #D97706;padding:8px 12px"><b>Atenção:</b> ${emEsc(aviso)}</p>`);
  p.push("<p>" + emEsc(emPreencher(v.texto || cfg.texto, vals)).replace(/\n/g, "<br>") + "</p>");
  if (cfg.resumo && resumo && Object.keys(resumo).length) {
    const td = 'style="padding:4px 12px;border-bottom:1px solid #E3E8EF"';
    const th = 'style="padding:6px 12px;background:#F4F7FA;text-align:left;border-bottom:1px solid #D5DCE5"';
    const linhas = [["Situação da consolidação", vals.situacao], ["Última consolidação", vals.consolidacao],
      ["Documentos (última GRD por taxonomia)", vals.documentos], ["Aprovados", vals.aprovados], ["Reprovados", vals.reprovados],
      ["Em análise", vals.analise], ["Revisar", vals.revisar]];
    p.push(`<table style="border-collapse:collapse;margin:8px 0 4px 0;font-size:13px"><tr><th ${th} colspan="2">Resumo automático • ${vals.data} ${hora}</th></tr>`
      + linhas.map(([x, y]) => `<tr><td ${td}>${emEsc(x)}</td><td ${td}><b>${emEsc(y)}</b></td></tr>`).join("") + "</table>");
    const disc = resumo.disciplinas || {};
    if (Object.keys(disc).length) {
      p.push(`<table style="border-collapse:collapse;margin:6px 0;font-size:13px"><tr><th ${th}>Disciplina</th><th ${th}>Aprovados</th>`
        + `<th ${th}>Reprovados</th><th ${th}>Em análise</th><th ${th}>Revisar</th><th ${th}>% aprovado</th></tr>`);
      for (const [nome, c] of Object.entries(disc)) {
        const total = Object.values(c).reduce((s, x) => s + x, 0), ok = c.APROVADO || 0;
        p.push(`<tr><td ${td}>${emEsc(emTitulo(nome))}</td>` + ["APROVADO", "REPROVADO", "EM ANÁLISE", "REVISAR"].map((k) => `<td ${td}>${emN(c[k] || 0)}</td>`).join("")
          + `<td ${td}><b>${total ? Math.floor(100 * ok / total + 0.5) : 0}%</b></td></tr>`);
      }
      p.push("</table>");
    }
  }
  if (notaPlanilha) p.push(`<p style="color:#5B6B7C;font-size:12px">${emEsc(notaPlanilha)}</p>`);
  p.push(`<p style="color:#8494A7;font-size:11px;border-top:1px solid #E3E8EF;padding-top:6px">Mensagem automática do Centro de Controle GRD • ${vals.data} ${hora}. `
    + "Para deixar de receber, fale com o responsável pelo controle.</p></div>");
  return [assunto, p.join("")];
}
// Números da base publicada (os mesmos do Início), para a prévia; no envio o notebook lê os da hora.
function emResumoSite() {
  if (!base) return {};
  const t = base.totals || {}, st = base.status_counts || {};
  return { situacao: base.last_summary?.["Situação"] || "—", consolidacao: base.last_run || "—", documentos: Number(t.documents || 0),
    aprovados: st["APROVADO"] || 0, reprovados: st["REPROVADO"] || 0, analise: st["EM ANÁLISE"] || 0, revisar: st["REVISAR"] || 0,
    disciplinas: base.status_by_folder || {} };
}
// Endereços separados por ; , espaço ou linha (mesma regra do notebook).
function emLista(txt) {
  const lista = [], vistos = new Set(), ruins = [];
  for (let v of String(txt || "").split(/[;,\s]+/)) {
    v = v.trim().replace(/^[<>]+|[<>]+$/g, "").trim();
    if (!v) continue;
    if (v.length > 254 || !EM_RE.test(v)) { ruins.push(v); continue; }
    if (!vistos.has(v.toLowerCase())) { vistos.add(v.toLowerCase()); lista.push(v); }
  }
  return { lista, ruins };
}

function agendarAu() {
  clearTimeout(au.timer);
  au.timer = setTimeout(() => {
    if (atual !== "Automações") return;
    if (document.hidden) agendarAu(); else desenharAutomacoes(true);
  }, 15000);
}

async function desenharAutomacoes(silencioso = false) {
  clearTimeout(au.timer);
  if (!silencioso) { au.form = null; au.painel = false; carregandoArea("Automações", "Carregando automações…"); }
  let a = null, falhou = false;
  const admin = sessao.papel === "Administrador";
  try {
    await lerNotebook();
    const [x, emails] = await Promise.all([lerEspelho("automacoes"), admin ? lerEspelho("automacoes_email").catch(() => null) : null]);
    a = x; au.emails = emails;
  } catch (e) { falhou = true; if (!silencioso) aviso(e.message); } finally { if (!silencioso) carregando(""); }
  if (atual !== "Automações") return;
  // Atualização automática: não mexe na tela enquanto alguém preenche um formulário, nem sem resposta da nuvem.
  if (silencioso && (falhou || au.form || au.painel)) { agendarAu(); return; }
  if (!a) { $("conteudo").innerHTML = semEspelho("Automações", "Rotinas que o notebook roda sozinho", "O painel de automações"); ligarConteudo(); return; }
  if (a.versao !== 2) {
    $("conteudo").innerHTML = `<div class="pagina">${secao("Automações", "Rotinas que o notebook roda sozinho", recarregarBtn)}<div class="superficie mudo">
      O notebook ainda está enviando o painel antigo. A ponte troca para o novo sozinha em até 15 minutos; recarregue depois.<br><br>${seloNotebook()}</div></div>`;
    ligarConteudo(); agendarAu(); return;
  }
  pintarAutomacoes(a, silencioso);
}

function pintarAutomacoes(a, manterRolagem) {
  au.a = a;
  const relogio = auData(a.clock), enviado = Date.parse(a._em);
  auFuso = relogio && !isNaN(relogio) && enviado ? Math.round((enviado - relogio) / 9e5) * 9e5 : 0;
  const rolagem = $("conteudo").scrollTop;
  const gestor = ["Administrador", "Supervisor"].includes(sessao.papel), admin = sessao.papel === "Administrador";
  const r = a.resumo || {}, ex = auExecutor();
  const prox = (a.proximas || [])[0], prox24 = (a.proximas || []).filter((p) => auData(p.quando) - auAgora() < 864e5).length;
  const total30 = (r.concluidas_30d || 0) + (r.problemas_30d || 0), taxa = r.taxa_30d == null ? null : r.taxa_30d * 100;
  const corTaxa = taxa == null ? COR.muted : taxa >= 95 ? COR.green : taxa >= 80 ? COR.gold : COR.red;
  const probs = (r.falhas_7d || 0) + (r.perdidas_7d || 0);
  const proxTxt = prox ? auQuando(prox.quando) : "";
  const emails = (a.planos || []).filter((p) => p.tipo === "email");
  if (au.aba === "emails" && !a.email) au.aba = "rotinas";
  $("conteudo").innerHTML = `<div class="pagina au" style="gap:8px">
    ${secao("Automações", "Rotinas e e-mails que o notebook roda sozinho: agendamentos, fila e histórico", `<button class="btn" id="au-recarregar">${ico("refresh")}Recarregar</button>`)}
    <div class="superficie linha" style="flex-wrap:wrap;gap:12px">${seloNotebook()}<span class="esp"></span><span class="mudo">Painel de ${esc(auQuando(auDoInstante(a._em)))} (horário do notebook) • atualiza sozinho a cada 15 s</span></div>
    <div class="grade-cartoes">
      ${cartao("Executor de automações", "zap", ex.cor, ex.txt, "", "", false, `<div class="au-sub">${esc(ex.extra)}</div>`)}
      ${cartao("Próxima execução", "history", prox ? COR.blue : COR.muted, prox ? esc(proxTxt.slice(-5)) : "—", prox ? esc(proxTxt.slice(0, -6)) : "", "", false,
        `<div class="au-sub">${prox ? esc(prox.nome) + " • " : "nenhum agendamento ativo • "}${prox24} nas próximas 24 h</div>`)}
      ${cartao("Fila agora", "fila", r.fila || r.executando ? COR.blue : COR.muted, fmt(r.fila || 0), "esperando", "", false,
        `<div class="au-sub">${r.executando ? "1 executando" : "nada executando"} • ${fmt(r.ativos || 0)} agendamento(s) ativo(s)</div>`)}
      ${cartao("Sucesso em 30 dias", "check", corTaxa, taxa == null ? "—" : taxa.toFixed(taxa >= 99.95 || taxa === 0 ? 0 : 1).replace(".", ",") + "%", "", "", false,
        `<div class="au-sub">${total30 ? `${fmt(r.concluidas_30d)} de ${fmt(total30)} terminaram bem` : "ainda sem execuções"}</div>`)}
      ${cartao("Problemas em 7 dias", "alert", probs ? COR.red : COR.green, fmt(probs), "", "", false,
        `<div class="au-sub">${fmt(r.falhas_7d)} falha(s) • ${fmt(r.perdidas_7d)} horário(s) perdido(s)${probs ? ' • <a href="#" class="au-link" id="au-ver-prob">ver quais</a>' : ""}</div>`)}
    </div>
    ${r.executando ? auAndamento(a, r.executando) : ""}
    ${a.email ? `<div class="abas au-abas" role="tablist">
      <button class="aba-btn${au.aba === "rotinas" ? " on" : ""}" data-aba-au="rotinas" role="tab" aria-selected="${au.aba === "rotinas"}">${ico("zap")}Rotinas e execuções</button>
      <button class="aba-btn${au.aba === "emails" ? " on" : ""}" data-aba-au="emails" role="tab" aria-selected="${au.aba === "emails"}">${ico("mail")}E-mails programados${emails.length ? ` <span class="au-cont">${emails.length}</span>` : ""}</button></div>` : ""}
    ${au.aba === "emails" ? auEmailsHtml(a, emails, admin) : auRotinasHtml(a, gestor, admin, ex)}
  </div>`;
  ligarConteudo();
  if (manterRolagem) $("conteudo").scrollTop = rolagem;
  ligarAutomacoes(a, gestor, admin);
  agendarAu();
}

function auRotinasHtml(a, gestor, admin, ex) {
  const planos = (a.planos || []).filter((p) => p.tipo !== "email");
  return `<div class="superficie bloco" style="min-height:0">
      <div class="linha" style="gap:8px;flex-wrap:wrap"><h3 class="sec">Agendamentos</h3><span class="esp"></span>
        ${gestor ? `<button class="btn" id="au-rodar">${ico("zap")}Executar uma rotina agora</button><button class="btn primario" id="au-novo">+ Novo agendamento</button>` : ""}</div>
      ${gestor ? "" : '<div class="mudo">Seu perfil permite acompanhar as automações; agendar e executar é de administradores e supervisores com a área Automações.</div>'}
      <div id="au-painel"></div>
      <div class="tabela-caixa" style="min-height:0"><table class="au-planos"><thead><tr><th>Agendamento</th><th>Quando</th><th>Próxima</th><th>Último resultado</th><th></th></tr></thead><tbody>
        ${planos.map((p) => auLinhaPlano(p, gestor, admin)).join("") || `<tr><td colspan="5" class="mudo">Nenhum agendamento. ${gestor ? "Crie um em “+ Novo agendamento”." : ""}</td></tr>`}</tbody></table></div></div>
    <div class="superficie bloco" style="min-height:0" id="au-execucoes">${auExecucoesHtml(a, gestor, admin)}</div>
    <div class="superficie bloco" style="min-height:0"><h3 class="sec">Tudo o que roda sozinho no notebook</h3>
      <div class="tabela-caixa" style="min-height:0"><table class="au-ajusta"><thead><tr><th>Rotina</th><th>Quando roda</th><th>Situação</th><th>Última vez</th><th>Próxima</th></tr></thead><tbody>
        ${auSistema(a, ex)}</tbody></table></div>
      <div class="au-checks"><span class="mudo">Pastas e arquivos que as rotinas usam:</span>${(a.checks || []).map(([t, s]) => `<span style="color:${s === "OK" ? COR.green : COR.gold}">● ${esc(t)}${s === "OK" ? "" : ": sem acesso"}</span>`).join("")}</div>
      <div class="mudo">Tudo depende do notebook ligado, conectado à rede da empresa e com o usuário logado. Se algo parar, os administradores recebem um alerta.</div></div>`;
}

function auEmailsHtml(a, emails, admin) {
  const pl = a.email.planilha || {};
  const planilha = !pl.configurada ? `<span style="color:${COR.gold}">● Planilha de controle não configurada no notebook: e-mails com anexo não saem</span>`
    : !pl.existe ? `<span style="color:${COR.gold}">● Planilha de controle ${esc(pl.nome)} não encontrada agora (rede ou VPN?)</span>`
    : `<span>● Planilha de controle: <b>${esc(pl.nome)}</b>, gravada ${esc(auQuando(pl.gravada_em))}; vai anexada só com o último envio de cada taxonomia</span>`;
  return `<div class="superficie bloco" style="min-height:0">
      <div class="linha" style="gap:8px;flex-wrap:wrap"><h3 class="sec">E-mails programados</h3><span class="esp"></span>
        ${admin ? `<button class="btn primario" id="au-novo-email">+ Novo e-mail programado</button>` : ""}</div>
      <div class="au-checks"><span style="color:${COR.green}">● Saem pela conta do Outlook do notebook, sem senha</span>${planilha}</div>
      <div class="mudo">${admin ? "Cada e-mail tem seus destinatários, horários e um texto que pode mudar conforme o horário: por exemplo, “turno da manhã” às 08:00 e “turno da tarde” às 15:00."
        : "Destinatários e textos aparecem só para administradores; aqui você acompanha os horários e os envios."}</div>
      <div id="au-painel"></div>
      <div class="tabela-caixa" style="min-height:0"><table class="au-planos au-ajusta au-planos-email"><thead><tr><th>E-mail</th><th>Quando</th><th>Próximo envio</th><th>Último envio</th><th></th></tr></thead><tbody>
        ${emails.map((p) => auLinhaEmail(p, admin)).join("") || `<tr><td colspan="5" class="mudo">Nenhum e-mail programado.${admin ? " Crie um em “+ Novo e-mail programado”." : ""}</td></tr>`}</tbody></table></div></div>
    <div class="superficie bloco" style="min-height:0" id="au-execucoes">${auExecucoesHtml(a, admin, admin)}</div>`;
}

function auAndamento(a, x) {
  const j = (a.execucoes || []).find((e) => e.id === x.id) || {};
  const ult = {};
  (j.etapas || []).forEach((e) => (ult[e.nome] = e));
  const etapas = (a.catalogo || []).find((c) => c.nome === x.rotina)?.etapas || (x.etapa ? [x.etapa] : []);
  const passos = etapas.map((n) => {
    const e = ult[n], agora = n === x.etapa && !e;
    const cor = agora ? COR.blue : e ? COR_ETAPA[e.estado] || COR.muted : COR.muted;
    return `<span class="au-passo${agora ? " vivo" : ""}" style="--c:${cor}">${agora ? "●" : e ? (e.estado === "FALHA" ? "✗" : "✓") : "○"} ${esc(n)}</span>`;
  }).join('<span class="au-seta">→</span>');
  return `<div class="superficie au-vivo"><div class="linha" style="gap:10px;flex-wrap:wrap">${auPill("EXECUTANDO", true)}<b>Execução nº ${x.id} • ${esc(j.plano_nome || x.rotina)}</b>
      <span class="mudo">começou ${esc(auQuando(x.inicio))} • há ${auDur((auAgora() - auData(x.inicio)) / 1000)} • tentativa ${j.tentativa || 1} de ${j.max_tentativas || 4}</span></div>
    <div class="au-passos">${passos}</div><div class="mudo">${esc(x.andamento || (x.etapa ? x.etapa + "…" : "Iniciando…"))}</div></div>`;
}

function auLinhaPlano(p, gestor, admin) {
  const meu = admin || p.dono === sessao.usuario, u = p.ultimo;
  const podeRodar = gestor && (admin || !(au.a?.catalogo || []).find((c) => c.nome === p.rotina)?.so_admin);  // backup: só administrador
  return `<tr data-pl="${p.id}"${p.id === au.plano ? ' class="sel"' : ""} title="Clique para ver só as execuções deste agendamento">
    <td class="au-quebra"><b>${esc(p.nome)}</b><div class="au-sub">${esc(p.rotina)} • ${esc(p.dono)}</div>${p.nota ? `<div class="au-nota">${esc(p.nota)}</div>` : ""}</td>
    <td class="au-quebra" data-rotulo="Quando">${esc(p.quando)}<div class="au-sub">tolerância de ${auJanela(p.janela)}</div></td>
    <td data-rotulo="Próxima">${p.ativo ? esc(auQuando(p.proxima)) : auPill("PAUSADO", false, COR.muted)}</td>
    <td data-rotulo="Último resultado">${u ? `${auPill(u.estado)}<div class="au-sub">${esc(auQuando(u.fim))}</div>` : '<span class="mudo">ainda não rodou</span>'}</td>
    <td><div class="au-acoes">
      ${podeRodar ? `<button class="btn mini" data-pl-exec="${p.id}" title="Colocar na fila agora, fora do horário">Executar</button>` : ""}
      ${gestor && meu ? `<button class="btn mini" data-pl-ativo="${p.id}">${p.ativo ? "Pausar" : "Retomar"}</button><button class="btn mini" data-pl-editar="${p.id}">Editar</button><button class="btn mini perigo" data-pl-excluir="${p.id}">Excluir</button>` : ""}
      <button class="btn mini" data-pl-hist="${p.id}" title="Ver só as execuções deste agendamento">Histórico</button></div></td></tr>`;
}

function auLinhaEmail(p, admin) {
  const e = p.email || {}, u = p.ultimo, por = e.textos_por_horario || [];
  const anexo = { nenhum: "sem anexo", planilha: "planilha (último envio) anexada como está",
    planilha_atualizada: "planilha atualizada e anexada (último envio)" }[e.anexo] || "";
  return `<tr data-pl="${p.id}"${p.id === au.plano ? ' class="sel"' : ""} title="Clique para ver só os envios deste e-mail">
    <td class="au-quebra"><b>${esc(p.nome)}</b><div class="au-sub">${fmt(e.destinatarios)} destinatário(s)${e.copias ? ` + ${fmt(e.copias)} em cópia` : ""} • ${esc(anexo)}${e.consolidar ? " • consolida antes" : ""}</div>${p.nota ? `<div class="au-nota">${esc(p.nota)}</div>` : ""}</td>
    <td class="au-quebra" data-rotulo="Quando">${esc(p.quando)}<div class="au-sub">${por.length ? "texto próprio às " + esc(por.join(", ")) : "mesmo texto em todos os horários"} • tolerância de ${auJanela(p.janela)}</div></td>
    <td data-rotulo="Próximo envio">${p.ativo ? esc(auQuando(p.proxima)) : auPill("PAUSADO", false, COR.muted)}</td>
    <td data-rotulo="Último envio">${u ? `${auPill(u.estado)}<div class="au-sub">${esc(auQuando(u.fim))}</div>` : '<span class="mudo">ainda não enviou</span>'}</td>
    <td><div class="au-acoes">
      ${admin ? `<button class="btn mini" data-em-enviar="${p.id}" title="Enviar agora para os destinatários, fora do horário">Enviar agora</button>
        <button class="btn mini" data-em-teste="${p.id}" title="Enviar só para a conta do Outlook do notebook">Enviar teste</button>
        <button class="btn mini" data-pl-ativo="${p.id}">${p.ativo ? "Pausar" : "Retomar"}</button><button class="btn mini" data-em-editar="${p.id}">Editar</button><button class="btn mini perigo" data-pl-excluir="${p.id}">Excluir</button>` : ""}
      <button class="btn mini" data-pl-hist="${p.id}" title="Ver só os envios deste e-mail">Histórico</button></div></td></tr>`;
}

function auExecucoesHtml(a, gestor, admin) {
  const emails = au.aba === "emails";
  const filtros = [["todas", emails ? "Todos" : "Todas"], ["ativas", "Na fila e em andamento"], ["problemas", "Com problema ou atenção"],
    ["manuais", emails ? "Pedidos no site e testes" : "Pedidas no site"]];
  let lista = (a.execucoes || []).filter((j) => (j.rotina === AU_EMAIL) === emails);
  const plano = au.plano ? (a.planos || []).find((p) => p.id === au.plano) : null;
  if (au.plano) lista = lista.filter((j) => j.plano === au.plano);
  if (au.filtro === "ativas") lista = lista.filter((j) => AU_ATIVOS.includes(j.estado));
  else if (au.filtro === "problemas") lista = lista.filter((j) => AU_PROBLEMAS.includes(j.estado));
  else if (au.filtro === "manuais") lista = lista.filter((j) => ["Manual", "Teste"].includes(j.origem));
  const sel = (a.execucoes || []).find((j) => j.id === au.sel);
  const inicio = (j) => (j.inicio ? auQuando(j.inicio) : j.estado === "PERDIDA" && j.slot ? "horário " + auQuando(j.slot) : j.proxima ? "previsto " + auQuando(j.proxima) : auQuando(j.criada_em));
  const dur = (j) => (j.segundos != null ? auDur(j.segundos) : j.estado === "EXECUTANDO" && j.inicio ? auDur((auAgora() - auData(j.inicio)) / 1000) : "—");
  return `<div class="linha" style="gap:8px;flex-wrap:wrap"><h3 class="sec">${emails ? "Envios" : "Execuções"}</h3><span class="esp"></span>
      ${plano ? `<span class="au-pill" style="--c:${COR.amber}">${emails ? "E-mail" : "Agendamento"}: ${esc(plano.nome)}</span><button class="btn mini" id="au-sem-plano">Ver todos</button>` : ""}</div>
    <div class="abas">${filtros.map(([k, t]) => `<button class="aba-btn${au.filtro === k ? " on" : ""}" data-filtro-au="${k}">${t}</button>`).join("")}</div>
    <div class="tabela-caixa" style="min-height:0;max-height:420px"><table><thead><tr><th>Nº</th><th>${emails ? "E-mail" : "Rotina"}</th><th>Origem</th><th>Situação</th><th>Tentativas</th><th>Início</th><th>Duração</th><th>Responsável</th><th></th></tr></thead><tbody>
      ${lista.map((j) => `<tr data-ex="${j.id}"${j.id === au.sel ? ' class="sel"' : ""}><td>${j.id}</td><td>${esc(j.plano_nome || j.rotina)}${j.plano_nome && !emails ? `<div class="au-sub">${esc(j.rotina)}</div>` : ""}</td>
        <td>${esc(j.teste ? "Teste" + (j.horario_teste ? " " + j.horario_teste : "") : j.origem)}</td><td>${auPill(j.estado, j.estado === "EXECUTANDO")}</td><td>${j.tentativa ? `${j.tentativa} de ${j.max_tentativas}` : "—"}</td>
        <td>${esc(inicio(j))}</td><td>${dur(j)}</td><td>${esc(j.dono)}</td>
        <td>${gestor && ["NA FILA", "AGUARDANDO"].includes(j.estado) && (admin || j.dono === sessao.usuario) ? `<button class="btn mini" data-cancelar-au="${j.id}">Cancelar</button>` : ""}</td></tr>`).join("")
        || `<tr><td colspan="9" class="mudo">${emails ? "Nenhum envio neste filtro." : "Nenhuma execução neste filtro."}</td></tr>`}</tbody></table></div>
    <div class="au-det" id="au-det">${auDetalhe(sel)}</div>`;
}

function auDetalhe(j) {
  if (!j) return `<div class="mudo">Clique ${au.aba === "emails" ? "num envio" : "numa execução"} para ver as etapas, as tentativas e o motivo de cada resultado.</div>`;
  const tempos = [j.slot && ["Horário agendado", auQuando(j.slot)], ["Registrada", auQuando(j.criada_em)], j.inicio && ["Começou", auQuando(j.inicio)],
    j.fim && ["Terminou", auQuando(j.fim)], j.segundos != null && ["Duração", auDur(j.segundos)], j.proxima && [j.tentativa ? "Nova tentativa" : "Começa", auQuando(j.proxima)]]
    .filter(Boolean).map(([k, v]) => `<span><span class="mudo">${k}:</span> ${esc(v)}</span>`).join("");
  const etapas = (j.etapas || []).map((e) => { const c = COR_ETAPA[e.estado] || COR.muted; return `<div class="au-etapa" style="--c:${c}"><b>${esc(e.nome)}</b>${auPill(e.estado, false, c)}
    <span class="mudo">tentativa ${e.tentativa} • ${esc(auQuando(e.inicio))} • ${auDur(e.segundos)}</span>${e.detalhe ? `<div class="au-txt">${esc(e.detalhe)}</div>` : ""}</div>`; }).join("");
  const tent = (j.tentativas || []).map((t) => `<tr><td>${t.n}ª</td><td>${esc(auQuando(t.inicio))}</td><td>${t.fim ? auDur((auData(t.fim) - auData(t.inicio)) / 1000) : "em andamento"}</td>
    <td>${esc(t.resultado || "—")}</td><td class="au-quebra">${esc(t.mensagem || "")}</td></tr>`).join("");
  const origem = j.teste ? `envio de teste (só para a conta do Outlook do notebook${j.horario_teste ? ", texto das " + j.horario_teste : ""})`
    : j.origem === "Manual" ? "pedida no site" : j.origem === "Recuperação" ? "agendada (recuperada depois do horário)" : "agendada";
  return `<div class="linha" style="gap:10px;flex-wrap:wrap">${auPill(j.estado, j.estado === "EXECUTANDO")}<b>Execução nº ${j.id} • ${esc(j.plano_nome || j.rotina)}</b>
      <span class="mudo">${esc(j.rotina)} • ${esc(origem)} • ${esc(j.dono)}</span></div>
    <div class="au-tempos">${tempos}</div>
    ${j.detalhe ? `<div class="au-msg" style="--c:${COR_EXEC[j.estado] || COR.muted}">${esc(j.detalhe)}</div>` : ""}
    ${j.estado === "EXECUTANDO" ? `<div class="mudo">Agora: ${esc(j.andamento || j.etapa || "iniciando…")}</div>` : ""}
    ${etapas ? `<h4 class="au-h4">Etapas</h4><div class="au-etapas">${etapas}</div>` : ""}
    ${tent ? `<h4 class="au-h4">Tentativas (até ${j.max_tentativas}; novas tentativas só em falha passageira)</h4><div class="tabela-caixa" style="min-height:0"><table class="au-ajusta"><thead><tr><th>Nº</th><th>Começou</th><th>Durou</th><th>Resultado</th><th>Mensagem</th></tr></thead><tbody>${tent}</tbody></table></div>` : ""}`;
}

function auSistema(a, ex) {
  return (a.sistema || []).map((t) => {
    let sit = "Ativa", cor = COR.green, ultima = "—", proxima = "—";
    if (!t.existe) { sit = "Não instalada"; cor = COR.red; }
    else if (!t.ativa) { sit = "Desativada"; cor = COR.red; }
    else if (t.tarefa === "GRD Automacoes Nuvem") {
      sit = ex.txt === "Ativo" ? (ex.s?.execucao ? "Executando" : "Ativa") : ex.txt; cor = ex.cor; proxima = "contínua";
      ultima = ex.s?.visto_em ? "sinal " + esc(auQuando(auDoInstante(ex.s.visto_em))) : "—";
    } else if (t.tarefa === "GRD Pedidos Nuvem") {
      sit = notebookOnline() ? "Ativa" : "Sem sinal"; cor = notebookOnline() ? COR.green : COR.muted; proxima = "contínua";
      ultima = notebook?.visto_em ? "sinal " + esc(auQuando(auDoInstante(notebook.visto_em))) : "—";
    } else {
      if (t.rodando) { sit = "Rodando agora"; cor = COR.blue; }
      const u = t.ultimo_resultado;
      ultima = u ? `<span style="color:${u.ok === false ? COR.red : "inherit"}">${esc(auQuando(u.quando))} • ${esc(u.texto)}</span>` : t.ultima ? esc(auQuando(t.ultima)) : "—";
      proxima = t.proxima ? esc(auQuando(t.proxima)) : "—";
    }
    return `<tr><td class="au-quebra"><b>${esc(t.titulo)}</b><div class="au-sub">${esc(t.descricao)}</div></td><td class="au-quebra">${esc(t.quando || "—")}</td>
      <td>${auPill(sit, sit === "Executando" || sit === "Rodando agora", cor)}</td><td class="au-quebra">${ultima}</td><td>${proxima}</td></tr>`;
  }).join("") || '<tr><td colspan="5" class="mudo">Informação ainda não enviada pelo notebook.</td></tr>';
}

// Horários e dias: os mesmos controles no agendamento e no e-mail programado (prefixo dos ids: af ou ef).
function auHorasHtml(a, f, px) {
  return `<div><div class="au-rot">Horários <span class="mudo">(até ${a.max_horarios}, com pelo menos ${a.intervalo_min} min entre eles)</span></div>
      <div class="au-horas">${f.horarios.map((h, i) => `<span class="au-hora">${esc(h)}<button type="button" data-tirar="${i}" title="Tirar este horário" aria-label="Tirar ${esc(h)}">×</button></span>`).join("")}
        ${f.horarios.length < a.max_horarios ? `<input type="time" id="${px}-hora" value="${esc(f.novaHora || "07:30")}"><button type="button" class="btn mini" id="${px}-add">+ Adicionar horário</button>` : ""}</div></div>
    <div><div class="au-rot">Dias da semana</div>
      <div class="au-dias">${DIAS_AU.map((d, i) => `<button type="button" class="au-dia${f.dias.includes(i) ? " on" : ""}" data-dia="${i}" aria-pressed="${f.dias.includes(i)}">${d}</button>`).join("")}
        <span class="esp"></span>${Object.entries(a.frequencias || {}).map(([n, ds]) => `<button type="button" class="btn mini" data-preset="${esc(JSON.stringify(ds))}">${esc(n)}</button>`).join("")}</div></div>`;
}
const auJanelasHtml = (a, valor) => (a.janelas || []).map((m) => `<option value="${m}"${m === valor ? " selected" : ""}>${auJanela(m)}${m === a.janela_padrao ? " (recomendado para rotinas)" : ""}</option>`).join("");

function auFormHtml(a, f) {
  const admin = sessao.papel === "Administrador";
  const rotinas = auRotinasLivres(a).map((c) => `<option value="${esc(c.nome)}"${c.nome === f.rotina ? " selected" : ""}${c.so_admin && !admin ? " disabled" : ""}>${esc(c.nome)}${c.so_admin ? " (só administrador)" : ""}</option>`).join("");
  const prev = f.horarios.length && f.dias.length ? auProximos(f.horarios, f.dias).map((t) => auQuando(t)).join(" • ") : "";
  return `<div class="superficie bloco au-form" style="min-height:0;gap:10px"><h3 class="sec">${f.id ? "Editar agendamento" : "Novo agendamento"}</h3>
    <div class="form-grade"><label>Nome<input id="af-nome" maxlength="80" value="${esc(f.nome)}" placeholder="Ex.: Consolidação da manhã"></label>
      <label>Rotina<select id="af-rotina">${rotinas}</select></label></div>
    <div class="mudo">${esc(auRotinaTexto(a, f.rotina))}</div>
    ${auHorasHtml(a, f, "af")}
    <label class="au-curto">Tolerância de atraso<select id="af-janela">${auJanelasHtml(a, f.janela)}</select></label>
    <div class="mudo">Se o notebook estiver desligado ou ocupado no horário, a rotina ainda roda quando ele voltar, dentro da tolerância. Passou disso, o horário fica registrado como perdido e o responsável é avisado. Vários horários perdidos viram uma execução só.</div>
    <label class="chk"><input type="checkbox" id="af-ativo"${f.ativo ? " checked" : ""}> Ativo</label>
    <div class="au-previa">${prev ? "Próximas execuções: " + esc(prev) : "Escolha pelo menos um horário e um dia."}</div>
    <div class="linha" style="gap:8px"><button class="btn primario" id="af-salvar">${f.id ? "Salvar alterações" : "Criar agendamento"}</button><button class="btn" id="af-cancelar">Cancelar</button></div></div>`;
}

function auRodarHtml(a) {
  const admin = sessao.papel === "Administrador", livres = auRotinasLivres(a);
  const primeira = livres.find((c) => admin || !c.so_admin)?.nome || "";
  return `<div class="superficie bloco au-form" style="min-height:0;gap:8px"><h3 class="sec">Executar uma rotina agora</h3>
    <label class="au-curto">Rotina<select id="ae-rotina">${livres.map((c) => `<option value="${esc(c.nome)}"${c.nome === primeira ? " selected" : ""}${c.so_admin && !admin ? " disabled" : ""}>${esc(c.nome)}${c.so_admin ? " (só administrador)" : ""}</option>`).join("")}</select></label>
    <div class="mudo" id="ae-desc">${esc(auRotinaTexto(a, primeira))}</div>
    <div class="mudo">Entra na fila do notebook e começa em instantes, se ele estiver livre. Falha passageira (rede, arquivo aberto) é repetida sozinha até ${a.max_tentativas} vezes.</div>
    <div class="linha" style="gap:8px"><button class="btn primario" id="ae-ok">${ico("zap")}Executar agora</button><button class="btn" id="ae-fechar">Fechar</button></div></div>`;
}

// ---- Formulário do e-mail programado (só administrador)
function auEmailFormHtml(a, f) {
  const c = a.email, n = (txt) => emLista(txt).lista.length;
  const vars = Object.entries(c.variaveis || {}).map(([k, d]) => `<button type="button" class="au-var" data-var="${esc(k)}" title="${esc(d)}">{${esc(k)}}</button>`).join("");
  const variacoes = f.horarios.map((h) => {
    const v = f.por_horario[h], d = new Date(2026, 0, 5, Number(h.slice(0, 2)), Number(h.slice(3)));
    if (!v) return `<div class="au-variacao"><b>${esc(h)}</b><span class="mudo">usa o texto acima ({saudacao} = ${emSaudacao(d)}, {turno} = ${emTurno(d)})</span><span class="esp"></span>
      <button type="button" class="btn mini" data-var-abrir="${esc(h)}">Escrever texto próprio</button></div>`;
    return `<div class="au-variacao aberta"><div class="linha" style="gap:8px;flex-wrap:wrap"><b>${esc(h)}</b><span class="mudo">texto próprio deste horário; campo vazio usa o texto acima</span><span class="esp"></span>
        <button type="button" class="btn mini" data-var-tirar="${esc(h)}">Usar o texto acima</button></div>
      <label>Assunto das ${esc(h)}<input data-var-assunto="${esc(h)}" maxlength="${c.max_assunto}" value="${esc(v.assunto)}" placeholder="(assunto acima)"></label>
      <label>Texto das ${esc(h)}<textarea data-var-texto="${esc(h)}" rows="5" maxlength="${c.max_texto}" placeholder="(texto acima)">${esc(v.texto)}</textarea></label></div>`;
  }).join("") || '<div class="mudo">Adicione os horários acima para escrever um texto para cada um.</div>';
  const prev = f.horarios.length && f.dias.length ? auProximos(f.horarios, f.dias).map((t) => auQuando(t)).join(" • ") : "";
  const sel = (id, opcoes, valor) => `<select id="${id}">${Object.entries(opcoes).map(([k, t]) => `<option value="${esc(k)}"${k === valor ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  return `<div class="superficie bloco au-form au-form-email" style="min-height:0;gap:12px"><h3 class="sec">${f.id ? "Editar e-mail programado" : "Novo e-mail programado"}</h3>
    <div class="au-email-grade"><div class="au-email-campos">
    <label>Nome<input id="ef-nome" maxlength="80" value="${esc(f.nome)}" placeholder="Ex.: Controle de GRDs por turno"></label>
    <div class="form-grade au-email-dest">
      <label>Para <span class="mudo" id="ef-para-n">${n(f.para) ? n(f.para) + " endereço(s)" : ""}</span><textarea id="ef-para" rows="2" placeholder="nome@empresa.com.br; outro@empresa.com.br">${esc(f.para)}</textarea></label>
      <label>Cópia <span class="mudo" id="ef-cc-n">${n(f.cc) ? n(f.cc) + " endereço(s)" : "opcional"}</span><textarea id="ef-cc" rows="2" placeholder="opcional">${esc(f.cc)}</textarea></label></div>
    ${auHorasHtml(a, f, "ef")}
    <label class="au-curto">Tolerância de atraso<select id="ef-janela">${auJanelasHtml(a, f.janela)}</select></label>
    <div class="mudo">Notebook desligado ou ocupado no horário: o e-mail sai quando ele voltar, dentro da tolerância, com o texto do horário programado. Passou disso, não sai e fica registrado como perdido.</div>
    <h4 class="au-h4">Texto do e-mail</h4>
    <div class="au-vars"><span class="mudo">Campos automáticos (clique para inserir onde está o cursor):</span>${vars}</div>
    <label>Assunto<input id="ef-assunto" maxlength="${c.max_assunto}" value="${esc(f.assunto)}"></label>
    <label>Texto<textarea id="ef-texto" rows="7" maxlength="${c.max_texto}">${esc(f.texto)}</textarea></label>
    <h4 class="au-h4">Texto por horário <span class="mudo">(opcional)</span></h4>
    <div class="au-variacoes">${variacoes}</div>
    <h4 class="au-h4">Anexo e cuidados</h4>
    <div class="form-grade au-anexo-grade"><label>Anexo${sel("ef-anexo", c.anexos, f.anexo)}</label><label>Se a consolidação ou a planilha falhar${sel("ef-falhar", c.se_falhar, f.se_falhar)}</label></div>
    <div class="mudo">A planilha vai só com o último envio de cada taxonomia (o mesmo filtro da Consulta: a GRD mais recente de cada uma, mesmo com REV menor), num arquivo novo com a aba FILTRO. A planilha de controle não muda.</div>
    <label class="chk"><input type="checkbox" id="ef-consolidar"${f.consolidar ? " checked" : ""}> Consolidar e publicar a base antes de enviar (números e planilha da hora)</label>
    <label class="chk"><input type="checkbox" id="ef-resumo"${f.resumo ? " checked" : ""}> Incluir o resumo da base no corpo (situação, aprovados, reprovados e tabela por disciplina)</label>
    <label class="chk"><input type="checkbox" id="ef-ativo"${f.ativo ? " checked" : ""}> Ativo</label>
    <div class="au-previa">${prev ? "Próximos envios: " + esc(prev) : "Escolha pelo menos um horário e um dia."}</div>
    </div><div class="au-email-lado" id="ef-previa">${auEmailPrevia(a, f)}</div></div>
    <div class="linha" style="gap:8px;flex-wrap:wrap"><button class="btn primario" id="ef-salvar">${f.id ? "Salvar alterações" : "Criar e-mail programado"}</button><button class="btn" id="ef-cancelar">Cancelar</button>
      <span class="mudo">Depois de criar, use “Enviar teste” para receber uma cópia só na conta do Outlook do notebook.</span></div></div>`;
}

function auEmailPrevia(a, f) {
  const hs = f.horarios;
  if (!hs.length) return '<div class="mudo">Adicione um horário para ver a prévia do e-mail.</div>';
  const h = hs.includes(f.previa) ? f.previa : hs[0], prog = auAgora();
  prog.setHours(Number(h.slice(0, 2)), Number(h.slice(3)), 0, 0);
  const pl = a.email.planilha || {};
  // Mesma frase do notebook (executor_automacoes.etapa_email); a quantidade de linhas só existe no envio.
  const filtro = " Anexo só com o último envio de cada taxonomia (a GRD mais recente): no envio, aqui entra o número de linhas.";
  const nota = f.anexo === "planilha" ? `Planilha anexada como está (última gravação: ${emQuando(pl.gravada_em)}).${filtro}`
    : f.anexo === "planilha_atualizada" ? `Power Query atualizado (no envio, aqui entram o tempo e as linhas de cada tabela).${filtro}` : "";
  const cfg = { assunto: f.assunto.replace(/\s+/g, " ").trim(), texto: f.texto.trim(), resumo: f.resumo, por_horario: {} };
  for (const [k, v] of Object.entries(f.por_horario)) cfg.por_horario[k] = { assunto: v.assunto.replace(/\s+/g, " ").trim(), texto: v.texto.trim() };
  const [assunto, html] = emMontar(cfg, hs, emResumoSite(), prog, prog, { notaPlanilha: nota });
  const para = emLista(f.para).lista.length, cc = emLista(f.cc).lista.length;
  const anexo = f.anexo === "nenhum" ? "sem anexo" : (pl.nome || "planilha de controle").replace(/(\.\w+)?$/, (x) => `_${prog.getFullYear()}-${em2(prog.getMonth() + 1)}-${em2(prog.getDate())}_${h.replace(":", "")}${x}`);
  return `<div class="linha" style="gap:8px;flex-wrap:wrap"><b>Prévia do envio das</b><select id="ef-previa-h">${hs.map((x) => `<option${x === h ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></div>
    <div class="mudo">Com os números da base publicada agora; no envio, o notebook usa os números da hora.</div>
    <div class="au-email"><div class="au-email-cab"><div><span class="mudo">De:</span> conta do Outlook do notebook</div>
      <div><span class="mudo">Para:</span> ${para ? `${para} endereço(s)` : '<span style="color:var(--red)">nenhum ainda</span>'}${cc ? ` • <span class="mudo">Cópia:</span> ${cc}` : ""}</div>
      <div><span class="mudo">Assunto:</span> <b>${esc(assunto)}</b></div><div><span class="mudo">Anexo:</span> ${esc(anexo)}${f.anexo === "nenhum" ? "" : ' <span class="mudo">(só o último envio de cada taxonomia)</span>'}</div></div>
      <iframe class="au-email-corpo" id="ef-corpo" title="Prévia do corpo do e-mail" sandbox="allow-same-origin" srcdoc="${esc(auEmailDoc(html))}"></iframe></div>`;
}
// Corpo do e-mail num quadro isolado (sem scripts e sem o estilo do site): aparece como no Outlook.
const auEmailDoc = (html) => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}body{padding:14px 16px}p{margin:0 0 10px}</style></head><body>${html}</body></html>`;
// Altura do quadro = altura do e-mail; se o e-mail for mais largo que o quadro, reduz até 75% para caber
// (como o "ajustar à janela" do Outlook); abaixo disso rola para o lado.
function auAjustarCorpo() {
  const fr = $("ef-corpo");
  if (!fr) return;
  let largura = -1;
  const ajustar = () => {
    try {
      const raiz = fr.contentDocument.documentElement;
      if (fr.clientWidth === largura && raiz.dataset.ok) return;
      largura = fr.clientWidth;
      raiz.style.zoom = "";
      const z = raiz.scrollWidth > largura ? Math.max(0.75, largura / raiz.scrollWidth) : 1;
      if (z < 1) raiz.style.zoom = String(Math.floor(z * 1000) / 1000);
      raiz.dataset.ok = "1";
      fr.style.height = raiz.scrollHeight + 2 + "px";
    } catch { /* quadro ainda carregando */ }
  };
  fr.onload = () => { largura = -1; ajustar(); };
  if (fr.contentDocument?.readyState === "complete") ajustar();
  if (window.ResizeObserver && !fr.__obs) { fr.__obs = new ResizeObserver(() => ajustar()); fr.__obs.observe(fr); }
}

function auTesteHtml(p) {
  return `<div class="superficie bloco au-form" style="min-height:0;gap:8px"><h3 class="sec">Enviar teste de “${esc(p.nome)}”</h3>
    <div class="mudo">Vai só para a conta do Outlook do notebook: os destinatários não recebem. Não consolida nem atualiza a planilha; se o e-mail tiver anexo, vai a planilha como está, só com o último envio de cada taxonomia. O assunto começa com [TESTE].</div>
    <label class="au-curto">Usar o texto do horário<select id="et-horario">${p.horarios.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join("")}<option value="">Agora (como no envio manual)</option></select></label>
    <div class="linha" style="gap:8px"><button class="btn primario" id="et-ok">${ico("mail")}Enviar teste</button><button class="btn" id="et-fechar">Fechar</button></div></div>`;
}

function ligarAutomacoes(a, gestor, admin) {
  const c = $("conteudo"), recarrega = () => desenharAutomacoes();
  $("au-recarregar").onclick = recarrega;
  c.querySelectorAll("[data-aba-au]").forEach((b) => (b.onclick = () => {
    if (au.aba === b.dataset.abaAu) return;
    if (au.form && !confirm("Fechar o formulário sem salvar?")) return;
    Object.assign(au, { aba: b.dataset.abaAu, plano: 0, sel: 0, filtro: "todas", form: null, painel: false });
    pintarAutomacoes(au.a, true);
  }));
  const verProb = $("au-ver-prob");
  if (verProb) verProb.onclick = (e) => { e.preventDefault(); au.filtro = "problemas"; au.plano = 0; redesenharExecucoes(a, gestor, admin); $("au-execucoes").scrollIntoView({ behavior: "smooth" }); };
  const painel = $("au-painel");
  const fecharPainel = () => { au.form = null; au.painel = false; painel.innerHTML = ""; };
  // Horários e dias (agendamento e e-mail): ler o formulário antes de redesenhar, para não perder o que foi digitado.
  const ligarHoras = (px, ler, redesenhar) => {
    painel.querySelectorAll("[data-tirar]").forEach((b) => (b.onclick = () => {
      ler(); const h = au.form.horarios.splice(Number(b.dataset.tirar), 1)[0];
      if (au.form.por_horario) delete au.form.por_horario[h];
      redesenhar();
    }));
    painel.querySelectorAll("[data-dia]").forEach((b) => (b.onclick = () => {
      ler(); const d = Number(b.dataset.dia), ds = au.form.dias;
      au.form.dias = ds.includes(d) ? ds.filter((x) => x !== d) : [...ds, d].sort(); redesenhar();
    }));
    painel.querySelectorAll("[data-preset]").forEach((b) => (b.onclick = () => { ler(); au.form.dias = JSON.parse(b.dataset.preset); redesenhar(); }));
    const add = $(px + "-add");
    if (add) add.onclick = () => {
      ler(); const h = $(px + "-hora").value;
      if (!/^\d\d:\d\d$/.test(h)) { aviso("Informe o horário (HH:MM)."); return; }
      if (au.form.horarios.includes(h)) { aviso("Esse horário já está na lista."); return; }
      au.form.horarios = [...au.form.horarios, h].sort(); redesenhar();
    };
  };
  const conferirHoras = (f) => {
    if (!f.horarios.length) { aviso("Adicione pelo menos um horário."); return false; }
    if (!f.dias.length) { aviso("Escolha pelo menos um dia da semana."); return false; }
    const m = f.horarios.map((h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3)));
    if (m.some((x, i) => i && x - m[i - 1] < a.intervalo_min)) { aviso(`Deixe pelo menos ${a.intervalo_min} minutos entre os horários.`); return false; }
    return true;
  };
  // ---- formulário de agendamento
  const abrirForm = (f) => { au.painel = false; au.form = f; desenharForm(); painel.scrollIntoView({ behavior: "smooth", block: "nearest" }); };
  const lerForm = () => {
    if (!au.form || !$("af-nome")) return;
    Object.assign(au.form, { nome: $("af-nome").value, rotina: $("af-rotina").value, janela: Number($("af-janela").value), ativo: $("af-ativo").checked, novaHora: $("af-hora")?.value || au.form.novaHora });
  };
  function desenharForm() {
    painel.innerHTML = auFormHtml(a, au.form);
    $("af-rotina").onchange = () => { lerForm(); desenharForm(); };
    $("af-cancelar").onclick = fecharPainel;
    ligarHoras("af", lerForm, desenharForm);
    $("af-salvar").onclick = () => {
      lerForm(); const f = au.form, nome = f.nome.trim().replace(/\s+/g, " ");
      if (!nome) { aviso("Informe o nome do agendamento."); $("af-nome").focus(); return; }
      if (!conferirHoras(f)) return;
      const dados = { acao: "salvar", id: f.id, revisao: f.revisao, nome, rotina: f.rotina, horarios: f.horarios, dias: f.dias, janela: f.janela, ativo: f.ativo };
      pedir("auto_plano", dados, (f.id ? "Salvar agendamento: " : "Criar agendamento: ") + nome, recarrega);
    };
  }
  const novo = $("au-novo");
  if (novo) novo.onclick = () => {
    const rot = auRotinasLivres(a).find((x) => admin || !x.so_admin)?.nome || "";
    abrirForm({ id: 0, revisao: 0, nome: "", rotina: rot, horarios: ["07:30"], dias: [0, 1, 2, 3, 4], janela: a.janela_padrao || 240, ativo: true });
  };
  // ---- executar uma rotina agora
  const rodar = $("au-rodar");
  if (rodar) rodar.onclick = () => {
    au.form = null; au.painel = true; painel.innerHTML = auRodarHtml(a);
    $("ae-rotina").onchange = () => ($("ae-desc").textContent = auRotinaTexto(a, $("ae-rotina").value));
    $("ae-fechar").onclick = fecharPainel;
    $("ae-ok").onclick = () => {
      const rotina = $("ae-rotina").value;
      if (confirm(`Executar "${rotina}" agora no notebook?`)) pedir("auto_executar", { rotina, plano: 0 }, "Executar agora: " + rotina, recarrega);
    };
  };
  // ---- formulário do e-mail programado
  const lerEmail = () => {
    const f = au.form;
    if (!f || !$("ef-nome")) return;
    Object.assign(f, { nome: $("ef-nome").value, para: $("ef-para").value, cc: $("ef-cc").value, janela: Number($("ef-janela").value),
      assunto: $("ef-assunto").value, texto: $("ef-texto").value, anexo: $("ef-anexo").value, se_falhar: $("ef-falhar").value,
      consolidar: $("ef-consolidar").checked, resumo: $("ef-resumo").checked, ativo: $("ef-ativo").checked,
      novaHora: $("ef-hora")?.value || f.novaHora, previa: $("ef-previa-h")?.value || f.previa });
    painel.querySelectorAll("[data-var-assunto]").forEach((i) => { const v = f.por_horario[i.dataset.varAssunto]; if (v) v.assunto = i.value; });
    painel.querySelectorAll("[data-var-texto]").forEach((i) => { const v = f.por_horario[i.dataset.varTexto]; if (v) v.texto = i.value; });
  };
  let tPrevia = 0;
  const atualizarPrevia = () => {
    clearTimeout(tPrevia);
    tPrevia = setTimeout(() => {
      if (!$("ef-previa")) return;
      lerEmail(); $("ef-previa").innerHTML = auEmailPrevia(a, au.form); ligarPrevia();
      for (const k of ["para", "cc"]) { const n = emLista(au.form[k]).lista.length; $(`ef-${k}-n`).textContent = n ? n + " endereço(s)" : k === "cc" ? "opcional" : ""; }
    }, 120);
  };
  const ligarPrevia = () => { const s = $("ef-previa-h"); if (s) s.onchange = () => { au.form.previa = s.value; atualizarPrevia(); }; auAjustarCorpo(); };
  function desenharEmail() {
    painel.innerHTML = auEmailFormHtml(a, au.form);
    $("ef-cancelar").onclick = () => { if (confirm("Fechar sem salvar?")) fecharPainel(); };
    ligarHoras("ef", lerEmail, desenharEmail);
    ligarPrevia();
    painel.querySelectorAll("input,textarea,select").forEach((x) => x.addEventListener(x.tagName === "SELECT" || x.type === "checkbox" ? "change" : "input", atualizarPrevia));
    // Campo onde vai o campo automático: o último em que a pessoa clicou ou digitou.
    painel.querySelectorAll("#ef-assunto,#ef-texto,[data-var-assunto],[data-var-texto]").forEach((x) =>
      ["focus", "click", "keyup", "input"].forEach((ev) => x.addEventListener(ev, () => (au.foco = x))));
    painel.querySelectorAll("[data-var]").forEach((b) => (b.onmousedown = (e) => e.preventDefault()));   // o cursor fica no campo
    painel.querySelectorAll("[data-var]").forEach((b) => (b.onclick = () => {
      // Onde estava o cursor; sem campo escolhido ainda, no fim do texto.
      const alvo = au.foco && painel.contains(au.foco) ? au.foco : $("ef-texto"), k = "{" + b.dataset.var + "}", usou = alvo === au.foco;
      const ini = usou ? alvo.selectionStart : alvo.value.length, fim = usou ? alvo.selectionEnd : ini;
      alvo.setRangeText(k, ini, fim, "end"); alvo.focus(); au.foco = alvo; atualizarPrevia();
    }));
    painel.querySelectorAll("[data-var-abrir]").forEach((b) => (b.onclick = () => {
      lerEmail(); const h = b.dataset.varAbrir;
      au.form.por_horario[h] = { assunto: au.form.assunto, texto: au.form.texto }; au.form.previa = h; desenharEmail();
      painel.querySelector(`[data-var-texto="${h}"]`)?.focus();
    }));
    painel.querySelectorAll("[data-var-tirar]").forEach((b) => (b.onclick = () => { lerEmail(); delete au.form.por_horario[b.dataset.varTirar]; desenharEmail(); }));
    $("ef-salvar").onclick = salvarEmail;
  }
  function salvarEmail() {
    lerEmail();
    const f = au.form, c = a.email, nome = f.nome.trim().replace(/\s+/g, " ");
    if (!nome) { aviso("Informe o nome do e-mail programado."); $("ef-nome").focus(); return; }
    const para = emLista(f.para), cc = emLista(f.cc);
    if (para.ruins.length || cc.ruins.length) { aviso("Endereço inválido: " + [...para.ruins, ...cc.ruins].slice(0, 3).join(", ")); return; }
    if (!para.lista.length) { aviso("Informe pelo menos um destinatário em Para."); $("ef-para").focus(); return; }
    const dup = cc.lista.find((x) => para.lista.some((y) => y.toLowerCase() === x.toLowerCase()));
    if (dup) { aviso(`O mesmo endereço está em Para e em Cópia: ${dup}`); return; }
    if (para.lista.length + cc.lista.length > c.max_destinatarios) { aviso(`No máximo ${c.max_destinatarios} endereços somando Para e Cópia.`); return; }
    if (!conferirHoras(f)) return;
    const textos = [["Assunto", f.assunto], ["Texto", f.texto], ...Object.entries(f.por_horario).flatMap(([h, v]) => [[`Assunto das ${h}`, v.assunto], [`Texto das ${h}`, v.texto]])];
    for (const [rot, t] of textos) {
      const desconhecida = [...t.matchAll(/\{([\p{L}\p{N}_]+)\}/gu)].map((m) => m[1]).find((k) => !Object.prototype.hasOwnProperty.call(c.variaveis, k));
      if (desconhecida) { aviso(`${rot}: campo automático desconhecido {${desconhecida}}. Use os botões dos campos automáticos.`); return; }
    }
    if (!f.assunto.trim()) { aviso("Informe o assunto."); $("ef-assunto").focus(); return; }
    if (!f.texto.trim()) { aviso("Escreva o texto do e-mail."); $("ef-texto").focus(); return; }
    const por = {};
    for (const h of f.horarios) if (f.por_horario[h]) por[h] = { assunto: f.por_horario[h].assunto, texto: f.por_horario[h].texto };
    const dados = { acao: "salvar", id: f.id, revisao: f.revisao, nome, rotina: AU_EMAIL, horarios: f.horarios, dias: f.dias, janela: f.janela, ativo: f.ativo,
      email: { para: para.lista, cc: cc.lista, assunto: f.assunto, texto: f.texto, por_horario: por, resumo: f.resumo, anexo: f.anexo, consolidar: f.consolidar, se_falhar: f.se_falhar } };
    pedir("auto_plano", dados, (f.id ? "Salvar e-mail programado: " : "Criar e-mail programado: ") + nome, recarrega);
  }
  const abrirEmail = (f) => { au.painel = false; au.form = f; desenharEmail(); painel.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const novoEmail = $("au-novo-email");
  if (novoEmail) novoEmail.onclick = () => {
    const e = a.email, pl = e.planilha || {};
    abrirEmail({ email: true, id: 0, revisao: 0, nome: "", para: "", cc: "", horarios: ["08:00", "15:00"], dias: [0, 1, 2, 3, 4],
      janela: (a.janelas || []).includes(60) ? 60 : a.janela_padrao, ativo: true, assunto: e.assunto_padrao, texto: e.texto_padrao, por_horario: {},
      resumo: true, anexo: pl.configurada ? "planilha_atualizada" : "nenhum", consolidar: true, se_falhar: "enviar", previa: "08:00", novaHora: "12:00" });
  };
  // ---- ações dos agendamentos e dos e-mails
  const plano = (id) => (a.planos || []).find((p) => p.id === Number(id));
  c.querySelectorAll("[data-pl-editar]").forEach((b) => (b.onclick = () => {
    const p = plano(b.dataset.plEditar);
    abrirForm({ id: p.id, revisao: p.revisao, nome: p.nome, rotina: p.rotina, horarios: [...p.horarios], dias: [...p.dias], janela: p.janela, ativo: p.ativo });
  }));
  c.querySelectorAll("[data-em-editar]").forEach((b) => (b.onclick = () => {
    const p = plano(b.dataset.emEditar), e = au.emails?.planos?.[String(p.id)];
    if (!e) { aviso("Os destinatários e textos deste e-mail ainda não chegaram do notebook. Recarregue em alguns segundos."); return; }
    abrirEmail({ email: true, id: p.id, revisao: p.revisao, nome: p.nome, para: e.para.join("; "), cc: e.cc.join("; "), horarios: [...p.horarios], dias: [...p.dias],
      janela: p.janela, ativo: p.ativo, assunto: e.assunto, texto: e.texto, por_horario: JSON.parse(JSON.stringify(e.por_horario || {})),
      resumo: e.resumo, anexo: e.anexo, consolidar: e.consolidar, se_falhar: e.se_falhar, previa: p.horarios[0], novaHora: "12:00" });
  }));
  c.querySelectorAll("[data-pl-ativo]").forEach((b) => (b.onclick = () => {
    const p = plano(b.dataset.plAtivo), acao = p.ativo ? "pausar" : "retomar";
    if (p.ativo && !confirm(`Pausar "${p.nome}"? Nada dele ${p.tipo === "email" ? "é enviado" : "roda"} até ser retomado.`)) return;
    pedir("auto_plano", { acao, id: p.id, revisao: p.revisao }, (p.ativo ? "Pausar: " : "Retomar: ") + p.nome, recarrega);
  }));
  c.querySelectorAll("[data-pl-excluir]").forEach((b) => (b.onclick = () => {
    const p = plano(b.dataset.plExcluir), oque = p.tipo === "email" ? "o e-mail programado" : "o agendamento";
    if (confirm(`Excluir ${oque} "${p.nome}"? O histórico ${p.tipo === "email" ? "dos envios" : "das execuções"} dele continua na lista.`)) pedir("auto_plano", { acao: "excluir", id: p.id, revisao: p.revisao }, "Excluir: " + p.nome, recarrega);
  }));
  c.querySelectorAll("[data-pl-exec]").forEach((b) => (b.onclick = () => {
    const p = plano(b.dataset.plExec);
    if (confirm(`Executar "${p.nome}" (${p.rotina}) agora, fora do horário?`)) pedir("auto_executar", { rotina: "", plano: p.id }, "Executar agora: " + p.nome, recarrega);
  }));
  c.querySelectorAll("[data-em-enviar]").forEach((b) => (b.onclick = () => {
    const p = plano(b.dataset.emEnviar), e = p.email || {};
    const quem = `${e.destinatarios} destinatário(s)` + (e.copias ? ` e ${e.copias} em cópia` : "");
    if (confirm(`Enviar "${p.nome}" agora para ${quem}?\n\nSai pela conta do Outlook do notebook${e.consolidar ? ", depois de consolidar a base" : ""}, com o texto do horário atual.`))
      pedir("auto_executar", { rotina: "", plano: p.id }, "Enviar agora: " + p.nome, recarrega);
  }));
  c.querySelectorAll("[data-em-teste]").forEach((b) => (b.onclick = () => {
    const p = plano(b.dataset.emTeste);
    au.form = null; au.painel = true; painel.innerHTML = auTesteHtml(p);
    painel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    $("et-fechar").onclick = fecharPainel;
    $("et-ok").onclick = () => {
      const horario = $("et-horario").value;
      pedir("auto_teste", { plano: p.id, horario }, "Enviar teste: " + p.nome, recarrega);
    };
  }));
  // Histórico de um agendamento: botão ou clique na linha filtra as execuções dele.
  const historico = (id, rolar) => {
    au.plano = Number(id); au.filtro = "todas"; au.sel = 0;
    c.querySelectorAll("[data-pl]").forEach((tr) => tr.classList.toggle("sel", Number(tr.dataset.pl) === au.plano));
    redesenharExecucoes(a, gestor, admin);
    if (rolar) $("au-execucoes").scrollIntoView({ behavior: "smooth" });
  };
  c.querySelectorAll("[data-pl-hist]").forEach((b) => (b.onclick = () => historico(b.dataset.plHist, true)));
  c.querySelectorAll("[data-pl]").forEach((tr) => (tr.onclick = () => historico(tr.dataset.pl, false)));
  c.querySelectorAll("[data-pl] .au-acoes").forEach((d) => (d.onclick = (e) => e.stopPropagation()));
  ligarExecucoes(a, gestor, admin);
}

function redesenharExecucoes(a, gestor, admin) {
  $("au-execucoes").innerHTML = auExecucoesHtml(a, au.aba === "emails" ? admin : gestor, admin);
  ligarExecucoes(a, gestor, admin);
}
function ligarExecucoes(a, gestor, admin) {
  const caixa = $("au-execucoes");
  caixa.querySelectorAll("[data-filtro-au]").forEach((b) => (b.onclick = () => { au.filtro = b.dataset.filtroAu; redesenharExecucoes(a, gestor, admin); }));
  const semPlano = $("au-sem-plano");
  if (semPlano) semPlano.onclick = () => { au.plano = 0; $("conteudo").querySelectorAll("[data-pl]").forEach((tr) => tr.classList.remove("sel")); redesenharExecucoes(a, gestor, admin); };
  caixa.querySelectorAll("[data-ex]").forEach((tr) => (tr.onclick = () => {
    au.sel = Number(tr.dataset.ex);
    caixa.querySelectorAll("[data-ex]").forEach((x) => x.classList.toggle("sel", x === tr));
    $("au-det").innerHTML = auDetalhe((a.execucoes || []).find((j) => j.id === au.sel));
  }));
  caixa.querySelectorAll("[data-cancelar-au]").forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const id = Number(b.dataset.cancelarAu);
    if (confirm(`Cancelar a execução nº ${id} antes de começar?`)) pedir("auto_cancelar", { id }, "Cancelar execução nº " + id, () => desenharAutomacoes());
  }));
}

// ---------------- Backups (somente Administrador) ----------------
async function desenharBackups() {
  carregandoArea("Backups", "Carregando backups…");
  let b = null;
  try { await lerNotebook(); b = await lerEspelho("backups"); } catch (e) { aviso(e.message); } finally { carregando(""); }
  if (atual !== "Backups") return;
  const lista = b?.lista || [];
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${secao("Backups", "Cópias verificadas dos bancos do servidor (consolidado, emissões, indicadores, automações, planejamento, assistente)", recarregarBtn)}
    <div class="superficie linha" style="flex-wrap:wrap;gap:12px">${seloNotebook()}<span class="esp"></span><span class="mudo">${b ? "Lista de " + quandoLocal(b._em) : "Lista ainda não enviada pelo notebook"}</span></div>
    <div class="superficie linha" style="gap:8px;flex-wrap:wrap"><button class="btn primario" id="bk-criar">${ico("backup")}Criar backup agora</button>
      <button class="btn" id="bk-verif" disabled>${ico("check")}Verificar selecionado</button>
      <button class="btn" disabled title="Bloqueado no servidor real (modo consulta), igual ao app instalado.">Restaurar selecionado</button>
      <span class="mudo">A restauração é bloqueada no servidor real, como no app: peça ao responsável técnico no notebook.</span></div>
    <div class="superficie bloco" style="min-height:0"><h3 class="sec">Publicações na nuvem</h3><div class="mudo">A nuvem guarda as 10 últimas publicações da base; a mais recente é ${esc(pub.pasta)} (${quandoLocal(pub.criada_em)}).</div></div>
    <div class="superficie bloco" style="min-height:0"><h3 class="sec">Backups operacionais do notebook</h3>
      <div class="tabela-caixa"><table><thead><tr><th>Backup</th><th>Criado em</th><th>Por</th><th>Arquivos</th><th>Tamanho</th></tr></thead><tbody>
      ${lista.map((x, k) => `<tr class="clic" data-bk="${k}"><td>${esc(x.name)}</td><td>${quandoLocal(x.created)}</td><td>${esc(x.actor)}</td><td>${x.count}</td><td>${(x.size / 1048576).toFixed(1).replace(".", ",")} MB</td></tr>`).join("") || '<tr><td colspan="5" class="mudo">Nenhum backup operacional.</td></tr>'}</tbody></table></div></div></div>`;
  ligarConteudo();
  let sel = null;
  $("conteudo").querySelectorAll("[data-bk]").forEach((tr) => (tr.onclick = () => {
    $("conteudo").querySelectorAll("[data-bk]").forEach((x) => x.classList.toggle("sel", x === tr));
    sel = lista[Number(tr.dataset.bk)]; $("bk-verif").disabled = false;
  }));
  $("bk-criar").onclick = () => { if (confirm("Criar um backup verificado dos bancos do servidor agora?")) pedir("backup_criar", {}, "Criar backup", desenharBackups); };
  $("bk-verif").onclick = () => sel && pedir("backup_verificar", { name: sel.name }, "Verificar " + sel.name);
}

// ---------------- Configurações ----------------
const PAPEIS = ["Administrador", "Supervisor", "Operador", "Visualizador"];
const CONCEDIVEIS = ["Visão geral", "Consolidação", "Pendências", "Envio SIGEM", "Emissões", "Central de consulta", "Rastreabilidade", "Histórico", "Exportações", "Planejamento", "Indicadores", "Auditoria", "Assistente Inteligente", "Automações"];
async function funcaoUsuarios(corpo) {
  const token = await tokenValido();
  let r;
  try { r = await fetch(CONFIG.url + "/functions/v1/usuarios", { method: "POST", headers: { apikey: CONFIG.chavePublica, Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(corpo) }); }
  catch { throw new Error("Função de usuários indisponível. Confira se ela foi publicada no Supabase."); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || "Função de usuários indisponível (HTTP " + r.status + ").");
  return d;
}
// destino: { aba } (o nome "opcoes" aqui esconderia a função opcoes() das listas de escolha usadas nesta tela).
function desenharConfiguracoes(destino = {}) {
  const admin = souAdmin();
  const lista = ["Minha conta", "Atividade e segurança", ...(admin ? ["Saúde do sistema", "Alertas", "Usuários", "Manutenção", "Registro"] : []), "Meus pedidos"];
  const inicial = lista.includes(destino.aba) ? destino.aba : "Minha conta";
  $("conteudo").innerHTML = `<div class="pagina" style="gap:8px">
    ${admin ? secao("Configurações", "Conta, notificações, alertas, usuários, manutenção das áreas e pedidos ao notebook", recarregarBtn) : secao("Minha conta", "Senha, notificações e pedidos ao notebook")}
    ${abas(lista, inicial)}
    <div id="cf-corpo"></div></div>`;
  ligarConteudo();
  const corpo = $("cf-corpo");
  const telas = {
    "Minha conta": () => {
      corpo.innerHTML = `<div class="grade-3"><div class="superficie bloco" style="min-height:0;gap:8px"><h3 class="sec">Trocar minha senha</h3>
        <div class="mudo">Conta ${esc(sessao.usuario)} • ${esc(sessao.papel)}. A senha nova vale para o site e para o app GRD Nuvem.</div>
        <label>Senha atual<input id="cf-atual" type="password" autocomplete="current-password"></label>
        <label>Senha nova (8 a 128 caracteres)<input id="cf-nova" type="password" autocomplete="new-password"></label>
        <label>Confirme a senha nova<input id="cf-conf" type="password" autocomplete="new-password"></label>
        <div><button class="btn primario" id="cf-trocar">Trocar senha</button></div></div>
        <div class="superficie bloco" style="min-height:0;gap:6px"><h3 class="sec">Situação</h3>${seloNotebook()}
          <div class="mudo">Base publicada em ${quandoLocal(pub.criada_em)}.</div>
          <div class="mudo">Áreas em manutenção: ${Object.keys(manutencao).length ? esc(Object.keys(manutencao).join(", ")) : "nenhuma"}.</div></div>
        <div class="superficie bloco notif-cartao" id="cf-notif" style="min-height:0;gap:6px"></div></div>`;
      desenharCartaoNotif($("cf-notif"));
      $("cf-trocar").onclick = async () => {
        const atualS = $("cf-atual").value, nova = $("cf-nova").value;
        if (nova.length < 8 || nova.length > 128 || !nova.trim()) { aviso("A senha nova precisa ter de 8 a 128 caracteres."); return; }
        if (nova !== $("cf-conf").value) { aviso("A confirmação não confere."); return; }
        if (nova === atualS) { aviso("A senha nova precisa ser diferente da atual."); return; }
        $("cf-trocar").disabled = true;
        try {
          try { await http("POST", "/auth/v1/token?grant_type=password", { corpo: { email: `${sessao.usuario}@${CONFIG.dominio}`, password: atualS } }); }
          catch { throw new Error("Senha atual incorreta."); }
          await api("PUT", "/auth/v1/user", { password: nova });
          registrarAcesso("senha");
          ["cf-atual", "cf-nova", "cf-conf"].forEach((id) => ($(id).value = ""));
          aviso("✓ Senha trocada.");
        } catch (e) { aviso(e.detalhe || e.message); }
        finally { $("cf-trocar").disabled = false; }
      };
    },
    "Atividade e segurança": () => desenharAtividade(corpo, admin),
    "Saúde do sistema": () => desenharSaude(corpo, () => telas["Saúde do sistema"]()),
    "Alertas": async () => {
      corpo.innerHTML = `<div class="superficie mudo">Verificando…</div>`;
      await verificarAlertas(true);
      if (!corpo.isConnected) return;
      const cor = { erro: COR.red, atencao: COR.gold };
      const desenharLista = () => {
        const lidos = alertasLidos(), novos = alertasAtuais.filter((a) => !alertaLido(a, lidos)), vistos = alertasAtuais.filter((a) => alertaLido(a, lidos));
        const item = (a, lido) => `<div class="alerta-item ${a.nivel}${lido ? " lido" : ""}" style="--c:${cor[a.nivel] || COR.gold}"><div class="alerta-topo"><b>${a.nivel === "erro" ? "✖" : "⚠"} ${esc(a.titulo)}</b>`
          + `${a.desde ? `<span class="mudo"> • desde ${esc(a.desde)}</span>` : ""}${lido ? `<span class="mudo"> • lido em ${quandoLocal(lidos[chaveAlerta(a)])}</span>` : ""}<span class="esp"></span>`
          + `<button class="btn mini" data-al="${alertasAtuais.indexOf(a)}" data-lido="${lido ? 0 : 1}">${lido ? "Marcar como não lido" : "✓ Marcar como lido"}</button></div><div>${esc(a.detalhe)}</div></div>`;
        $("al-lista").innerHTML = (novos.length ? novos.map((a) => item(a, false)).join("")
          : `<div class="alerta-item ok" style="--c:${COR.green}"><b>✓ ${vistos.length ? "Nenhum alerta novo" : "Nenhum alerta"}</b><div>${vistos.length ? "Os alertas que continuam ativos foram marcados como lidos (abaixo). Se a situação mudar, ou se resolver e voltar a acontecer, o alerta volta aqui como novo." : "Notebook com sinal; publicação automática, rede das planilhas, automações e pedidos sem problemas; nenhuma GRD fora da consolidação por conflito ou planilha ausente."}</div></div>`)
          + (vistos.length ? `<details class="alertas-lidos"><summary>Lidos que continuam ativos (${vistos.length})</summary>${vistos.map((a) => item(a, true)).join("")}</details>` : "");
        $("al-todos").hidden = novos.length < 2;
        $("al-lista").querySelectorAll("[data-al]").forEach((b) => (b.onclick = () => { marcarAlertas([alertasAtuais[Number(b.dataset.al)]], b.dataset.lido === "1"); desenharLista(); }));
      };
      corpo.innerHTML = `<div class="superficie bloco" style="min-height:0;gap:8px"><div class="linha"><h3 class="sec">Alertas do sistema</h3><span class="esp"></span>${seloNotebook()}<button class="btn" id="al-todos" hidden>✓ Marcar todos como lidos</button><button class="btn" id="al-verificar">${ico("refresh")}Verificar agora</button></div>
        <div class="mudo">Problemas que impedem a base de ficar atualizada ou as ações de rodar. O sino no topo mostra quantos há sem ler; ele confere sozinho a cada 2 minutos enquanto o app está aberto. "Marcar como lido" vale para este aparelho e tira o alerta do sino até a situação mudar.${alertasEm ? ` Situação enviada pelo notebook ${quandoLocal(alertasEm)}.` : ""}</div>
        <div id="al-lista" class="alertas-lista"></div></div>`;
      $("al-verificar").onclick = () => telas["Alertas"]();
      $("al-todos").onclick = () => { marcarAlertas(alertasNaoLidos(), true); desenharLista(); };
      desenharLista();
    },
    "Usuários": async () => {
      corpo.innerHTML = esperando("Carregando usuários…");
      let lista;
      try { lista = (await funcaoUsuarios({ acao: "listar" })).usuarios; } catch (e) { corpo.innerHTML = `<div class="superficie">${esc(e.message)}</div>`; return; }
      const caixasAreas = (sel) => `<div class="areas-caixas">${CONCEDIVEIS.map((a) => `<label class="chk"><input type="checkbox" data-area="${esc(a)}" ${sel && sel.includes(a) ? "checked" : ""}> ${a}</label>`).join("")}</div>`;
      corpo.innerHTML = `<div class="superficie bloco" style="min-height:0"><div class="linha"><h3 class="sec">Contas da nuvem</h3><span class="esp"></span><button class="btn primario" id="us-novo">Nova conta</button></div>
        <div class="tabela-caixa"><table><thead><tr><th>Usuário</th><th>Perfil</th><th>Áreas</th><th>Situação</th><th>Último acesso</th><th></th></tr></thead><tbody>
        ${lista.map((u, k) => `<tr><td>${esc(u.usuario)}</td><td>${esc(u.papel)}</td><td>${u.papel === "Administrador" ? "Todas" : u.areas ? esc(u.areas.join(", ") || "nenhuma") : "Padrão do perfil"}</td><td style="color:${u.ativo ? COR.green : COR.red}">${u.ativo ? "Ativa" : "Desativada"}</td><td>${quandoLocal(u.ultimo_acesso)}</td><td><button class="btn" data-us="${k}">Editar</button></td></tr>`).join("")}</tbody></table></div>
        <div class="mudo">As ações executadas no notebook seguem este perfil da nuvem (perfil, áreas e conta ativa).</div></div><div id="us-form"></div>`;
      const form = (u) => {
        const novo = !u;
        $("us-form").innerHTML = `<div class="superficie bloco" style="min-height:0;gap:8px"><h3 class="sec">${novo ? "Nova conta" : "Editar " + esc(u.usuario)}</h3>
          <div class="form-grade">${novo ? `<label>Usuário<input id="us-nome" maxlength="32" placeholder="nome.sobrenome"></label><label>Senha inicial<input id="us-senha" type="password" autocomplete="new-password"></label>` : ""}
            <label>Perfil<select id="us-papel">${opcoes(PAPEIS, u?.papel || "Operador")}</select></label>
            ${novo ? "" : `<label class="chk"><input type="checkbox" id="us-ativo" ${u.ativo ? "checked" : ""}> Conta ativa</label>`}</div>
          <label class="chk"><input type="checkbox" id="us-padrao" ${!u || !u.areas ? "checked" : ""}> Usar as áreas padrão do perfil</label>
          <div id="us-areas" ${!u || !u.areas ? "hidden" : ""}>${caixasAreas(u?.areas)}</div>
          <div class="linha"><button class="btn primario" id="us-salvar">Salvar</button>${novo ? "" : `<button class="btn" id="us-reset">Redefinir senha</button>`}<button class="btn" id="us-fechar">Fechar</button></div></div>`;
        $("us-padrao").onchange = () => ($("us-areas").hidden = $("us-padrao").checked);
        $("us-fechar").onclick = () => ($("us-form").innerHTML = "");
        const areasSel = () => ($("us-padrao").checked ? null : [...$("us-areas").querySelectorAll("input:checked")].map((c) => c.dataset.area));
        $("us-salvar").onclick = async () => {
          try {
            if (novo) await funcaoUsuarios({ acao: "criar", usuario: $("us-nome").value, senha: $("us-senha").value, papel: $("us-papel").value, areas: areasSel() });
            else await funcaoUsuarios({ acao: "atualizar", id: u.id, papel: $("us-papel").value, ativo: $("us-ativo").checked, areas: areasSel() });
            aviso("✓ Conta salva."); telas["Usuários"]();
          } catch (e) { aviso(e.message); }
        };
        if ($("us-reset")) $("us-reset").onclick = async () => {
          const s = prompt(`Nova senha para ${u.usuario} (8 a 128 caracteres). Informe-a pessoalmente ao usuário:`);
          if (!s) return;
          try { await funcaoUsuarios({ acao: "senha", id: u.id, senha: s }); aviso("✓ Senha redefinida."); } catch (e) { aviso(e.message); }
        };
        // O formulário abre embaixo da lista: rola até ele e já deixa o primeiro campo pronto para digitar.
        $("us-form").scrollIntoView({ block: "nearest", behavior: menosMovimento.matches ? "auto" : "smooth" });
        ($("us-nome") || $("us-papel")).focus({ preventScroll: true });
      };
      $("us-novo").onclick = () => form(null);
      corpo.querySelectorAll("[data-us]").forEach((b) => (b.onclick = () => form(lista[Number(b.dataset.us)])));
    },
    "Manutenção": async () => {
      await lerManutencao(); montarNav();
      const todas = [...CONCEDIVEIS, "Backups", "Configurações"].filter((a) => a !== "Configurações");
      corpo.innerHTML = `<div class="superficie bloco" style="min-height:0;gap:8px"><h3 class="sec">Bloquear áreas para manutenção</h3>
        <div class="mudo">Área em manutenção fica apagada para os outros usuários, com o motivo escrito abaixo; pedidos dessa área ao notebook são recusados. Você, Administrador, continua entrando para conferir o ajuste.</div>
        <label>Motivo exibido aos usuários (opcional)<input id="mn-motivo" maxlength="200" placeholder="Ex.: ajuste nos filtros, volta às 14h"></label>
        <div class="manut-grade">${todas.map((a) => { const m = manutencao[a]; return `<div class="manut-item${m ? " on" : ""}"><span>${ico(AREAS[a])} <b>${a}</b>${m ? `<br><span class="mudo">desde ${quandoLocal(m.desde)} por ${esc(m.por)}${m.motivo ? " • " + esc(m.motivo) : ""}</span>` : ""}</span>
          <button class="btn${m ? " primario" : ""}" data-mn="${esc(a)}">${m ? "🔓 Liberar" : "🔧 Bloquear"}</button></div>`; }).join("")}</div>
        <div class="linha"><button class="btn" id="mn-tudo">Liberar todas</button></div></div>`;
      corpo.querySelectorAll("[data-mn]").forEach((b) => (b.onclick = async () => {
        const a = b.dataset.mn;
        b.disabled = true;
        try {
          if (manutencao[a]) await api("DELETE", `/rest/v1/manutencao?area=eq.${encodeURIComponent(a)}`);
          else await api("POST", "/rest/v1/manutencao", { area: a, motivo: $("mn-motivo").value.trim(), por: sessao.usuario }, "return=minimal");
          aviso(manutencao[a] ? `✓ ${a} liberada.` : `✓ ${a} em manutenção.`);
        } catch (e) { aviso("Não foi possível alterar: " + (e.detalhe || e.message) + (e.status === 404 ? " (rode o SQL da fase 4)" : "")); }
        telas["Manutenção"]();
      }));
      $("mn-tudo").onclick = async () => {
        if (!Object.keys(manutencao).length || !confirm("Liberar todas as áreas em manutenção?")) return;
        try { await api("DELETE", "/rest/v1/manutencao?area=not.is.null"); aviso("✓ Todas as áreas liberadas."); } catch (e) { aviso(e.detalhe || e.message); }
        telas["Manutenção"]();
      };
    },
    "Registro": async () => {
      corpo.innerHTML = esperando("Carregando…");
      try {
        const [reg, peds] = await Promise.all([api("GET", "/rest/v1/registro_admin?select=*&order=id.desc&limit=200"), api("GET", "/rest/v1/pedidos?select=id,criado_em,usuario,tipo,estado,mensagem&order=id.desc&limit=200")]);
        corpo.innerHTML = `<div class="grade-3" style="grid-template-columns:1fr 1fr"><div class="superficie bloco" style="min-height:0"><h3 class="sec">Administração de usuários</h3><div class="tabela-caixa" style="max-height:480px"><table><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th></tr></thead><tbody>
          ${reg.map((r) => `<tr><td>${quandoLocal(r.em)}</td><td>${esc(r.ator)}</td><td>${esc(r.acao)}</td></tr>`).join("") || '<tr><td colspan="3" class="mudo">Sem registros.</td></tr>'}</tbody></table></div></div>
          <div class="superficie bloco" style="min-height:0"><h3 class="sec">Pedidos de todos os usuários</h3><div class="tabela-caixa" style="max-height:480px"><table><thead><tr><th>Nº</th><th>Quando</th><th>Quem</th><th>Pedido</th><th>Situação</th></tr></thead><tbody>
          ${peds.map((p) => `<tr title="${esc(p.mensagem)}"><td>${p.id}</td><td>${quandoLocal(p.criado_em)}</td><td>${esc(p.usuario)}</td><td>${esc(nomePedido(p.tipo))}</td><td style="color:${ESTADO_PEDIDO[p.estado]}">${esc(p.estado)}</td></tr>`).join("") || '<tr><td colspan="5" class="mudo">Sem pedidos.</td></tr>'}</tbody></table></div></div></div>`;
      } catch (e) { corpo.innerHTML = `<div class="superficie">${esc(e.detalhe || e.message)}</div>`; }
    },
    "Meus pedidos": async () => {
      corpo.innerHTML = esperando("Carregando…");
      try {
        // Sem a coluna resultado: as visualizações de conferência trazem a página inteira da planilha.
        const peds = await api("GET", `/rest/v1/pedidos?select=id,criado_em,tipo,estado,mensagem,concluido_em&usuario=eq.${encodeURIComponent(sessao.usuario)}&order=id.desc&limit=100`);
        corpo.innerHTML = `<div class="superficie bloco" style="min-height:0"><div class="linha"><h3 class="sec">Meus pedidos ao notebook</h3><span class="esp"></span>${seloNotebook()}</div><div class="tabela-caixa"><table><thead><tr><th>Nº</th><th>Enviado</th><th>Pedido</th><th>Situação</th><th>Resultado</th><th>Concluído</th></tr></thead><tbody>
          ${peds.map((p) => `<tr><td>${p.id}</td><td>${quandoLocal(p.criado_em)}</td><td>${esc(nomePedido(p.tipo))}</td><td style="color:${ESTADO_PEDIDO[p.estado]}">${esc(p.estado)}</td><td>${esc(p.mensagem)}</td><td>${quandoLocal(p.concluido_em)}</td></tr>`).join("") || '<tr><td colspan="6" class="mudo">Nenhum pedido.</td></tr>'}</tbody></table></div></div>`;
      } catch (e) { corpo.innerHTML = `<div class="superficie">${esc(e.detalhe || e.message)}</div>`; }
    },
  };
  $("conteudo").querySelectorAll(".aba-btn").forEach((b) => (b.onclick = () => {
    $("conteudo").querySelectorAll(".aba-btn").forEach((x) => x.classList.toggle("on", x === b)); telas[b.dataset.aba]();
  }));
  telas[inicial]();
}

// ---------------- Configurações › Saúde do sistema (Administrador, 18/12/2026) ----------------
// Tudo numa tela: notebook, base publicada, idade das planilhas, pedidos na fila, alertas e erros do site
// (tabela erros_site, fase 11). Só leitura, exceto "Limpar erros".
const idadeTexto = (iso) => { if (!iso) return "—"; const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.floor(m / 60)} h ${m % 60} min` : `há ${Math.floor(m / 1440)} dia(s)`; };
const saudeItem = (estado, titulo, valor, detalhe = "") => `<div class="saude-item ${estado}"><span class="saude-luz" aria-hidden="true"></span><div><div class="saude-tit">${esc(titulo)}</div><div class="saude-val">${valor}</div>${detalhe ? `<div class="mudo pequeno">${detalhe}</div>` : ""}</div></div>`;
async function desenharSaude(corpo, recarregarSaude) {
  corpo.innerHTML = esperando("Conferindo a saúde do sistema…");
  await Promise.all([lerNotebook().catch(() => {}), verificarAlertas(true).catch(() => {})]);
  const [peds, erros, perfis] = await Promise.all([
    api("GET", "/rest/v1/pedidos?select=id,tipo,estado,criado_em&estado=in.(PENDENTE,EXECUTANDO)&order=id&limit=50").catch(() => null),
    api("GET", "/rest/v1/erros_site?select=id,usuario_id,criado_em,site,versao,tela,mensagem,pilha,navegador&order=id.desc&limit=100").catch((e) => (e && e.status === 404 ? "sem-tabela" : null)),
    api("GET", "/rest/v1/perfis?select=id,usuario").catch(() => []),
  ]);
  if (!corpo.isConnected) return;
  const nomes = new Map((perfis || []).map((p) => [p.id, p.usuario]));
  const nb = notebook?.visto_em, nbOk = notebookOnline();
  const idadeBase = pub?.criada_em ? (Date.now() - Date.parse(pub.criada_em)) / 3600e3 : 99;
  const plan = planilhasDaBase() || [], velhas = plan.filter((p) => !dataPlanilha(p) || !ehHoje(dataPlanilha(p)));
  const diaUtil = ![0, 6].includes(new Date().getDay());
  const fila = Array.isArray(peds) ? peds : null, parados = (fila || []).filter((p) => Date.now() - Date.parse(p.criado_em) > 10 * 60000);
  const lista = Array.isArray(erros) ? erros : [], dia = lista.filter((e) => Date.now() - Date.parse(e.criado_em) < 864e5);
  const ativos = alertasAtuais.filter((a) => a.nivel === "erro").length;
  const itens = [
    saudeItem(nbOk ? "ok" : "erro", "Notebook", nbOk ? "Ligado" : "Sem sinal", nb ? `Último sinal ${idadeTexto(nb)} (${quandoLocal(nb)})` : "Nunca enviou sinal"),
    saudeItem(idadeBase < 2 || !diaUtil ? "ok" : idadeBase < 26 ? "atencao" : "erro", "Base publicada", pub?.criada_em ? idadeTexto(pub.criada_em) : "—", pub?.criada_em ? quandoLocal(pub.criada_em) : ""),
    saudeItem(!plan.length ? "atencao" : velhas.length && diaUtil ? "atencao" : "ok", "Planilhas da base", plan.length ? (velhas.length ? `${velhas.length} de ${plan.length} não são de hoje` : `${plan.length} de hoje`) : "sem data",
      plan.map((p) => `${esc(ROTULO_PLANILHA[p.fonte] || p.fonte)}: ${dataPlanilha(p) ? esc(dataCurta(dataPlanilha(p))) : "sem data"}`).join(" • ")),
    saudeItem(fila === null ? "atencao" : parados.length ? "atencao" : "ok", "Pedidos ao notebook", fila === null ? "não lidos" : fila.length ? `${fila.length} na fila` : "fila vazia",
      parados.length ? `${parados.length} esperando há mais de 10 min` : "Consolidar, exportar, planejamento, automações…"),
    saudeItem(ativos ? "erro" : alertasAtuais.length ? "atencao" : "ok", "Alertas do sistema", alertasAtuais.length ? `${alertasAtuais.length} ativo(s)` : "nenhum", alertasAtuais.slice(0, 2).map((a) => esc(a.titulo)).join(" • ")),
    saudeItem(erros === "sem-tabela" ? "atencao" : dia.length ? "erro" : "ok", "Erros do site (24 h)", erros === "sem-tabela" ? "registro desligado" : erros === null ? "não lidos" : dia.length ? `${dia.length} erro(s)` : "nenhum",
      erros === "sem-tabela" ? "Rode o supabase\\fase11_erros_site.sql no Supabase para ligar o registro." : `Versão aberta neste aparelho: ${esc(versaoAberta?.versao?.slice(0, 12) || "—")}`),
  ];
  corpo.innerHTML = `<div class="superficie bloco" style="min-height:0;gap:10px"><div class="linha"><h3 class="sec">Saúde do sistema</h3><span class="esp"></span><span class="mudo pequeno">Conferido ${hora(Date.now())}</span><button class="btn" id="sd-recarregar">${ico("refresh")}Conferir de novo</button></div>
      <div class="saude-grade">${itens.join("")}</div></div>
    <div class="superficie bloco" style="min-height:0;gap:8px"><div class="linha"><h3 class="sec">Erros do site</h3><span class="mudo pequeno">últimos ${fmt(lista.length)}</span><span class="esp"></span>${lista.length ? '<button class="btn" id="sd-limpar">Limpar erros</button>' : ""}</div>
      <div class="mudo">Erros de JavaScript no navegador de quem estava logado: tela, mensagem e trecho técnico, sem dados da base. Clique numa linha para ver o trecho técnico. A ponte do notebook avisa o Administrador quando aparece erro novo.</div>
      ${lista.length ? `<div class="tabela-caixa" style="max-height:420px"><table><thead><tr><th>Quando</th><th>Usuário</th><th>Site</th><th>Tela</th><th>Mensagem</th><th>Navegador</th></tr></thead><tbody>
        ${lista.map((e, k) => `<tr data-er="${k}" style="cursor:pointer"><td>${quandoLocal(e.criado_em)}</td><td>${esc(nomes.get(e.usuario_id) || "—")}</td><td>${esc(e.site)}</td><td>${esc(e.tela || "—")}</td><td title="${esc(e.mensagem)}">${esc(e.mensagem)}</td><td>${esc(e.navegador)}</td></tr>`).join("")}</tbody></table></div>
        <pre class="detalhe" id="sd-pilha" hidden></pre>` : `<div class="mudo">${erros === "sem-tabela" ? "Registro de erros ainda desligado (falta o SQL da fase 11)." : "Nenhum erro registrado. 👍"}</div>`}</div>`;
  $("sd-recarregar").onclick = recarregarSaude;
  corpo.querySelectorAll("[data-er]").forEach((tr) => (tr.onclick = () => {
    const e = lista[Number(tr.dataset.er)], pre = $("sd-pilha");
    corpo.querySelectorAll("tr.sel").forEach((x) => x.classList.remove("sel")); tr.classList.add("sel");
    pre.hidden = false; pre.textContent = `${e.mensagem}\n\nVersão: ${e.versao || "—"} • ${e.navegador}\n\n${e.pilha || "(sem trecho técnico)"}`;
  }));
  if ($("sd-limpar")) $("sd-limpar").onclick = async () => {
    if (!confirm(`Apagar os ${fmt(lista.length)} erros registrados? Não dá para desfazer.`)) return;
    try { await api("DELETE", "/rest/v1/erros_site?id=gt.0"); aviso("✓ Erros apagados."); } catch (e) { aviso(e.detalhe || e.message); }
    recarregarSaude();
  };
}

function ligarConteudo() {
  const c = $("conteudo");
  c.querySelectorAll("[data-ir]").forEach((el) => {
    const ir = () => {
      const [area, extra] = el.dataset.ir.split("|");
      if (area === "Pendências") irPara(area, { categoria: extra || "Operacionais" });
      else irPara(area, extra ? { status: extra } : {});
    };
    el.onclick = ir;
    // Cartões abrem também pelo teclado (Tab até o cartão e Enter); botões já fazem isso sozinhos.
    if (el.tagName !== "BUTTON") el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ir(); } };
  });
  c.querySelectorAll(".tile, .ar-item").forEach((b) => (b.onclick = () => irPara(b.dataset.area)));
  c.querySelectorAll(".fav").forEach((b) => (b.onclick = () => alternarFavorito(b.dataset.fav)));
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
    const traco = i % 3 === 0 ? "var(--sel-borda2)" : "var(--traco)";
    s += `<path d="${d}" fill="none" style="stroke:${traco}" stroke-width="1"/><circle cx="${x0}" cy="${yy}" r="2.6" style="fill:var(--hover2);stroke:${traco}"/>`;
    if (i % 2 === 0) s += `<circle r="4.3" style="fill:var(--sel-borda)"><animateMotion dur="3.1s" begin="${i * 0.4}s" repeatCount="indefinite" path="${d}"/></circle><circle r="2" style="fill:var(--amber)"><animateMotion dur="3.1s" begin="${i * 0.4}s" repeatCount="indefinite" path="${d}"/></circle>`;
  }
  svg.innerHTML = s;
}

async function carregar() {
  try {
    carregando("Baixando a base da nuvem…");
    await baixarBase();
    await Promise.all([lerManutencao(), lerNotebook()]);
    manutLida = Date.now();
    mostrarApp();
    setTimeout(verificarMudancasStatus, 1500);   // depois da tela aberta: não atrasa a entrada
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
    marcarUso(true);
    try { sessionStorage.setItem(CHAVE_RETOMADA, "1"); } catch { /* sem armazenamento */ }
    registrarAcesso("entrada");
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
$("btn-tutorial").onclick = () => abrirTutorial();
$("menu-tutorial").onclick = () => { $("menu-conta").hidden = true; abrirTutorial(); };
$("menu-minha-conta").onclick = () => { $("menu-conta").hidden = true; irPara("Minha conta"); };
$("menu-novidades").onclick = () => { $("menu-conta").hidden = true; abrirNovidades(); };

// ---------------- Tema claro / escuro ----------------
// A escolha fica guardada neste aparelho. Sem escolha, o site abre no escuro (a identidade do app).
// O index.html aplica o tema salvo antes de desenhar a página, para não piscar; aqui ficam os botões.
const CHAVE_TEMA = "grd-tema";
const temaAtual = () => (document.documentElement.dataset.tema === "claro" ? "claro" : "escuro");
function aplicarTema(tema, guardar = false) {
  const claro = tema === "claro";
  if (claro) document.documentElement.dataset.tema = "claro"; else delete document.documentElement.dataset.tema;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", claro ? "#EEF0F3" : "#121417");
  if (guardar) { try { localStorage.setItem(CHAVE_TEMA, tema); } catch { /* navegação privada: vale só nesta visita */ } }
  const dica = claro ? "Mudar para o tema escuro" : "Mudar para o tema claro";
  $("btn-tema").innerHTML = ico(claro ? "lua" : "sol");
  $("tema-login").innerHTML = ico(claro ? "lua" : "sol") + (claro ? "TEMA ESCURO" : "TEMA CLARO");
  for (const b of [$("btn-tema"), $("tema-login")]) { b.title = dica; b.setAttribute("aria-label", dica); }
  document.dispatchEvent(new CustomEvent("grd-tema", { detail: claro ? "claro" : "escuro" }));
}
const alternarTema = () => aplicarTema(temaAtual() === "claro" ? "escuro" : "claro", true);
$("btn-tema").onclick = alternarTema;
$("tema-login").onclick = alternarTema;
// Trocou em outra aba ou no app instalado: acompanha.
window.addEventListener("storage", (e) => { if (e.key === CHAVE_TEMA) aplicarTema(e.newValue === "claro" ? "claro" : "escuro"); });
aplicarTema(temaAtual());

// =====================================================================================
// App instalável (PWA): o app instalado é este mesmo site, com ícone e janela próprios.
// =====================================================================================
let pedidoInstalar = null;
const appInstalado = () => matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: window-controls-overlay)").matches || navigator.standalone === true;
function atualizarInstalar() { document.querySelectorAll(".so-instalar").forEach((b) => (b.hidden = appInstalado())); }
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); pedidoInstalar = e; atualizarInstalar(); });
window.addEventListener("appinstalled", () => {
  pedidoInstalar = null; atualizarInstalar(); fecharGuia();
  aviso("✓ App GRD instalado. Ele abre pelo ícone na área de trabalho ou no menu Iniciar e é sempre igual ao site.");
});
matchMedia("(display-mode: standalone)").addEventListener?.("change", atualizarInstalar);
function fecharGuia() { document.getElementById("guia-instalar")?.remove(); }
function guiaInstalar() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua), edge = /Edg\//.test(ua), firefox = /Firefox\//.test(ua), samsung = /SamsungBrowser/.test(ua);
  const passos = ios ? ["No <b>Safari</b>, toque em <b>Compartilhar</b> (quadrado com seta para cima).", "Escolha <b>Adicionar à Tela de Início</b>.", "Confirme o nome <b>GRD</b> e toque em <b>Adicionar</b>."]
    : android ? ["Toque no menu <b>⋮</b> do navegador.", `Escolha <b>${samsung ? "Adicionar página a › Tela inicial" : "Instalar app"}</b> (ou <b>Adicionar à tela inicial</b>).`, "Confirme: o ícone GRD aparece junto dos outros apps."]
    : firefox ? ["O Firefox não instala apps de sites.", "Abra este endereço no <b>Google Chrome</b> ou no <b>Microsoft Edge</b>.", "Clique em <b>Instalar o app GRD</b> de novo."]
    : edge ? ["Clique no menu <b>…</b> do Edge (canto superior direito).", "Escolha <b>Aplicativos › Instalar este site como aplicativo</b>.", "Depois de instalar, marque <b>Criar atalho na área de trabalho</b> e, se quiser, <b>Fixar na barra de tarefas</b>."]
    : ["Clique no ícone de instalar na barra de endereço (monitor com seta) ou no menu <b>⋮</b> do Chrome.", "Escolha <b>Transmitir, salvar e compartilhar › Instalar página como app</b> (ou <b>Instalar GRD</b>).", "O GRD ganha ícone na área de trabalho e no menu Iniciar."];
  fecharGuia();
  const d = document.createElement("div");
  d.id = "guia-instalar"; d.className = "modal-fundo";
  d.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="guia-tit">
    <div class="linha" style="gap:12px"><img src="icone-192.png" alt="" width="48" height="48"><div><h3 class="sec" id="guia-tit">Instalar o app GRD</h3><div class="mudo">O app instalado é este mesmo site: mesmo login, mesmos dados e as mesmas telas. Tudo o que muda aqui aparece no app, e vice-versa.</div></div></div>
    <ol class="guia-passos">${passos.map((p) => `<li>${p}</li>`).join("")}</ol>
    <div class="linha"><span class="esp"></span><button class="btn primario" id="guia-ok">Entendi</button></div></div>`;
  document.body.appendChild(d);
  d.onclick = (e) => { if (e.target === d) fecharGuia(); };
  $("guia-ok").onclick = fecharGuia;
}
async function instalarApp() {
  $("menu-conta").hidden = true;
  if (appInstalado()) { aviso("Você já está usando o app instalado."); return; }
  if (!pedidoInstalar) { guiaInstalar(); return; }
  pedidoInstalar.prompt();
  const r = await pedidoInstalar.userChoice.catch(() => null);
  pedidoInstalar = null;
  if (r?.outcome !== "accepted") aviso("Instalação cancelada. Você pode instalar depois pelo menu Conta.");
}
$("instalar-login").onclick = instalarApp;
$("menu-instalar").onclick = instalarApp;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { fecharGuia(); fecharConferencia(); fecharNovidades(); } });
atualizarInstalar();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => { /* sem app instalável: o site funciona igual */ });

// =====================================================================================
// Nova versão publicada: compara o versao.json do site (impressão do CONTEÚDO dos arquivos, gerada pelo
// publicador só quando algo muda) com o do momento em que esta tela abriu. Não usa a data dos arquivos: o
// GitHub Pages recarimba todos eles a cada publicação (até a do site de teste), sem nada ter mudado.
// Só avisa quando a versão no ar é MAIS NOVA que a aberta (durante uns minutos depois de publicar, partes
// do GitHub ainda respondem a anterior). Não recarrega sozinho, para ninguém perder o que está digitando.
// Validado no site de teste em 15/12/2026: publicação sem mudança não avisa; mudança real avisa.
// =====================================================================================
let versaoAberta = null, versaoChecada = 0;
async function impressaoSite() {
  const r = await fetch("versao.json", { cache: "no-store" });
  if (!r.ok) throw new Error("versao.json");
  const v = await r.json();
  if (!v || typeof v.versao !== "string" || typeof v.publicada_em !== "string") throw new Error("versao.json");
  return v;
}
function mostrarFaixaVersao() {
  if ($("faixa-versao")) return;
  const d = document.createElement("div");
  d.id = "faixa-versao"; d.className = "faixa-versao"; d.setAttribute("role", "status");
  d.innerHTML = `<span>⬆ <b>Nova versão do GRD disponível.</b> Salve o que estiver editando e atualize.</span>
    <button class="btn primario" id="versao-atualizar">Atualizar agora</button><button class="btn" id="versao-depois" title="Lembrar de novo em 30 minutos">Depois</button>`;
  document.body.appendChild(d);
  $("versao-atualizar").onclick = () => location.reload();
  $("versao-depois").onclick = () => { d.remove(); setTimeout(verificarVersao, 30 * 60000); };
}
async function verificarVersao() {
  if (document.hidden || !navigator.onLine || Date.now() - versaoChecada < 60000) return;
  versaoChecada = Date.now();
  try {
    const atualV = await impressaoSite();
    if (versaoAberta === null) versaoAberta = atualV;
    else if (atualV.versao !== versaoAberta.versao && atualV.publicada_em > versaoAberta.publicada_em) mostrarFaixaVersao();
  } catch { /* sem rede ou arquivo em envio: tenta na próxima */ }
}
verificarVersao();
setInterval(verificarVersao, 5 * 60000);

// ---------------- Atividade da conta (pedido do usuário, 18/12/2026) ----------------
// Cada acesso fica anotado na tabela acessos_conta (fase12_atividade_conta.sql): entrada com senha, acesso
// lembrado no aparelho, saída, saída por inatividade e troca de senha, com o tipo de navegador. Sem IP, sem
// senha. A pessoa vê os próprios em Configurações › Atividade e segurança; o Administrador vê os de todos.
// Sem a tabela na nuvem, desiste em silêncio (nada muda para quem usa).
const siteAberto = () => (/\/teste\//.test(location.pathname) ? "teste" : "oficial");
const CHAVE_RETOMADA = "grd-web-acesso-anotado";
// (lista de pares: o verificador de segredos da publicação confunde o formato chave: "texto" com senha)
const EVENTO_ACESSO = Object.fromEntries([["entrada", "Entrada com senha"], ["retomada", "Acesso lembrado neste aparelho"], ["saida", "Saída"],
  ["inatividade", "Saída automática (sem uso)"], ["senha", "Troca de senha"]]);
let acessosDesligado = false;
function registrarAcesso(evento, token = null) {
  if (acessosDesligado || !EVENTO_ACESSO[evento]) return Promise.resolve();
  const corpo = { evento, site: siteAberto(), navegador: navegadorCurto() };
  const ir = token ? http("POST", "/rest/v1/acessos_conta", { corpo, token, prefer: "return=minimal" }) : api("POST", "/rest/v1/acessos_conta", corpo, "return=minimal");
  // 404 = tabela ainda não criada (fase 12); 401 (sessão vencida) não desliga: a próxima entrada anota.
  return ir.catch((e) => { if (e && [404, 403].includes(e.status)) acessosDesligado = true; });
}

// ---------------- Saída automática por inatividade (18/12/2026) ----------------
// Sem uso (clique, tecla, rolagem, toque ou mouse) pelo tempo escolhido, o site sai da conta neste aparelho;
// avisa 1 minuto antes, com "Continuar conectado". O último uso é do aparelho (todas as abas do GRD contam).
// Padrão: 2 horas; cada pessoa escolhe em Atividade e segurança (Nunca = só em computador de uso pessoal).
const LIMITES_INATIVIDADE = [30, 60, 120, 240, 480, 0];
const LIMITE_PADRAO = 120;
const CHAVE_ULTIMO_USO = "grd-web-ultimo-uso";
const textoLimite = (m) => (!m ? "nunca" : m < 60 ? `${m} minutos` : m === 60 ? "1 hora" : `${m / 60} horas`);
const chaveLimite = () => "grd-web-inatividade:" + (sessao?.usuario || "");
function limiteInatividade() {
  try { const v = localStorage.getItem(chaveLimite()); if (v !== null && LIMITES_INATIVIDADE.includes(Number(v))) return Number(v); } catch { /* padrão */ }
  return LIMITE_PADRAO;
}
const inat = { gravado: 0, timer: 0, contagem: 0, ligado: false };
function marcarUso(forcar = false) {
  const agora = Date.now();
  if (!forcar && agora - inat.gravado < 15000) return;   // grava no máximo a cada 15 s
  inat.gravado = agora;
  try { localStorage.setItem(CHAVE_ULTIMO_USO, String(agora)); } catch { /* sem armazenamento: conta só esta aba */ }
}
function ultimoUso() { try { return Number(localStorage.getItem(CHAVE_ULTIMO_USO)) || inat.gravado || Date.now(); } catch { return inat.gravado || Date.now(); } }
function inatividadeVencida() {
  const lim = limiteInatividade();
  let ultimo = 0;
  try { ultimo = Number(localStorage.getItem(CHAVE_ULTIMO_USO)) || 0; } catch { return false; }
  return !!(lim && ultimo && Date.now() - ultimo > lim * 60000);
}
function fecharAvisoInatividade() { clearInterval(inat.contagem); inat.contagem = 0; $("aviso-inat")?.remove(); }
function avisoInatividade() {
  if ($("aviso-inat")) return;
  const d = document.createElement("div");
  d.id = "aviso-inat"; d.className = "modal-fundo";
  d.innerHTML = `<div class="modal inat" role="alertdialog" aria-modal="true" aria-labelledby="inat-tit" aria-describedby="inat-txt">
    <div class="linha" style="gap:12px"><span class="estado-ico" aria-hidden="true">${ico("cadeado")}</span><div><h3 class="sec" id="inat-tit">Ainda está aí?</h3>
    <div class="mudo" id="inat-txt">Sem uso há um tempo: por segurança, o site sai da sua conta em <b id="inat-seg">60</b> s.</div></div></div>
    <div class="linha"><button class="btn" id="inat-sair">Sair agora</button><span class="esp"></span><button class="btn primario" id="inat-ficar">Continuar conectado</button></div></div>`;
  document.body.appendChild(d);
  $("inat-ficar").onclick = () => { marcarUso(true); fecharAvisoInatividade(); };
  $("inat-sair").onclick = () => { fecharAvisoInatividade(); sair(); };
  $("inat-ficar").focus();
  const tic = () => {
    const resta = limiteInatividade() * 60000 - (Date.now() - ultimoUso());
    if (resta > 60000) { fecharAvisoInatividade(); return; }   // usado em outra aba
    if (resta <= 0) { conferirInatividade(); return; }
    const s = $("inat-seg"); if (s) s.textContent = String(Math.ceil(resta / 1000));
  };
  tic(); inat.contagem = setInterval(tic, 1000);
}
function conferirInatividade() {
  if (!sessao || $("tela-app").hidden) { fecharAvisoInatividade(); return; }
  const lim = limiteInatividade();
  if (!lim) { fecharAvisoInatividade(); return; }
  const resta = lim * 60000 - (Date.now() - ultimoUso());
  if (resta <= 0) { fecharAvisoInatividade(); sair(`Você saiu por inatividade (${textoLimite(lim)} sem uso). Entre de novo.`, "inatividade"); }
  else if (resta <= 60000) avisoInatividade();
  else if ($("aviso-inat")) fecharAvisoInatividade();
}
function iniciarInatividade() {
  marcarUso(true);
  if (inat.ligado) return;
  inat.ligado = true;
  // Uso que conta: só com a página visível (uma aba esquecida aberta não segura a conta). O aviso aberto só
  // fecha com o botão: mexer o mouse por acaso não basta.
  const uso = () => { if (!document.hidden && !$("aviso-inat")) marcarUso(); };
  ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"].forEach((ev) => addEventListener(ev, uso, { passive: true, capture: true }));
  inat.timer = setInterval(conferirInatividade, 20000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) conferirInatividade(); });   // computador acordou
}

async function desenharAtividade(corpo, admin) {
  const lim = limiteInatividade();
  corpo.innerHTML = `<div class="grade-3 atividade"><div class="superficie bloco" style="min-height:0;gap:8px"><h3 class="sec">${ico("escudo")} Saída automática</h3>
      <div class="mudo">Sem uso por este tempo, o site sai da sua conta <b>neste aparelho</b> (avisa 1 minuto antes). Use "Nunca" só em computador de uso pessoal.</div>
      <label>Sair sozinho depois de<select id="at-limite">${LIMITES_INATIVIDADE.map((m) => `<option value="${m}"${m === lim ? " selected" : ""}>${m ? textoLimite(m) + " sem uso" : "Nunca"}${m === LIMITE_PADRAO ? " (padrão)" : ""}</option>`).join("")}</select></label>
      <div class="mudo pequeno">Fechar o navegador sem "Lembrar meu acesso" também tira a conta do aparelho. Para sair na hora: menu Conta › Sair.</div></div>
    <div class="superficie bloco" style="min-height:0;gap:8px"><div class="linha"><h3 class="sec">Acessos recentes</h3><span class="esp"></span>
      ${admin ? `<label class="chk"><input type="checkbox" id="at-todos"> Todos os usuários</label>` : ""}<button class="btn" id="at-atualizar">${ico("refresh")}Atualizar</button></div>
      <div class="mudo">Entradas, saídas e troca de senha da sua conta. Se aparecer um acesso que você não reconhece, troque a senha em Minha conta e avise o Administrador.</div>
      <div id="at-lista">${esperando("Carregando acessos…")}</div></div></div>`;
  $("at-limite").onchange = (e) => {
    try { localStorage.setItem(chaveLimite(), e.target.value); } catch { aviso("Não foi possível guardar a escolha neste navegador."); return; }
    marcarUso(true);
    aviso(Number(e.target.value) ? `✓ Neste aparelho, o site sai sozinho depois de ${textoLimite(Number(e.target.value))} sem uso.` : "✓ Saída automática desligada neste aparelho.", 4000);
  };
  const carregarLista = async () => {
    const todos = !!$("at-todos")?.checked, lista = $("at-lista");
    lista.innerHTML = esperando("Carregando acessos…");
    let l, nomes = new Map();
    try {
      let uid = "";
      try { uid = uidDoToken(sessao.access); } catch { /* sem o id: a nuvem já só entrega os próprios a quem não é Administrador */ }
      const filtro = todos || !uid ? "" : `&usuario_id=eq.${encodeURIComponent(uid)}`;
      [l, nomes] = await Promise.all([
        api("GET", `/rest/v1/acessos_conta?select=usuario_id,criado_em,evento,site,navegador${filtro}&order=id.desc&limit=${todos ? 300 : 60}`),
        todos ? api("GET", "/rest/v1/perfis?select=id,usuario").then((p) => new Map((p || []).map((x) => [x.id, x.usuario]))).catch(() => new Map()) : Promise.resolve(new Map()),
      ]);
    } catch (e) {
      if (!lista.isConnected) return;
      lista.innerHTML = e.status === 404 ? estadoVazio("escudo", "Registro de acessos ainda desligado", "Falta rodar o supabase\\fase12_atividade_conta.sql no Supabase (uma vez). Até lá, o resto do site funciona normal.")
        : estadoVazio("alerta", "Não foi possível ler os acessos", esc(e.detalhe || e.message), "", "erro");
      return;
    }
    if (!lista.isConnected) return;
    if (!l.length) { lista.innerHTML = estadoVazio("escudo", "Nenhum acesso anotado ainda", "Os acessos passam a ser anotados a partir da próxima entrada."); return; }
    lista.innerHTML = `<div class="tabela-caixa" style="max-height:440px"><table><thead><tr><th>Quando</th>${todos ? "<th>Usuário</th>" : ""}<th>Acesso</th><th>Site</th><th>Navegador / aparelho</th></tr></thead><tbody>
      ${l.map((a) => `<tr class="${a.evento === "inatividade" ? "mudo" : ""}"><td>${quandoLocal(a.criado_em)}</td>${todos ? `<td>${esc(nomes.get(a.usuario_id) || "—")}</td>` : ""}<td>${esc(EVENTO_ACESSO[a.evento] || a.evento)}</td><td>${a.site === "teste" ? "teste" : "oficial"}</td><td>${esc(a.navegador || "—")}</td></tr>`).join("")}</tbody></table></div>
      <div class="mudo pequeno">Mostrando ${fmt(l.length)} mais recentes. Os registros com mais de 180 dias são apagados sozinhos.</div>`;
  };
  $("at-atualizar").onclick = carregarLista;
  if ($("at-todos")) $("at-todos").onchange = carregarLista;
  carregarLista();
}

// ---------------- Novidades (18/12/2026) ----------------
// O que mudou no site, em linguagem de quem usa. Item novo desde a última vez que a conta abriu a lista
// deixa um ponto no botão Conta. Itens "admin" só aparecem para o Administrador. "ir" abre a tela.
const NOVIDADES = [
  { data: "2026-12-18", titulo: "Site mais profissional", itens: [
    ["Links diretos", "O endereço acompanha a tela e os filtros: copie pelo botão de link ao lado do caminho (topo) e mande no Teams. F5 mantém a tela."],
    ["Tabelas: Colunas, Filtros salvos e linhas por página", "Esconda colunas (o Exportar filtro leva só as visíveis), guarde filtros com nome e escolha 100, 200, 500 ou 1000 linhas por página.", ["Central de consulta"]],
    ["Dossiê da TAG para imprimir ou salvar em PDF", "Rastreabilidade › abra uma TAG › Imprimir / PDF. Ctrl+P nas outras telas também sai limpo.", ["Rastreabilidade"]],
    ["Atividade e segurança", "Veja suas entradas e saídas e escolha depois de quanto tempo sem uso o site sai sozinho da conta.", ["Minha conta", { aba: "Atividade e segurança" }]],
    ["Mais rápido", "O site abre sem esperar o Volt e o tutorial, que carregam quando você usa."],
    ["Teclado e leitura", "Tabelas navegáveis pelo teclado (Tab e setas), foco visível, cores com mais contraste e telas de \"nada encontrado\" com o que fazer."],
    ["Saúde do sistema", "Notebook, base, planilhas, pedidos, alertas e erros do site numa tela só.", ["Configurações", { aba: "Saúde do sistema" }], "admin"],
    ["Botão \"Publicar na pasta de controle\"", "Em Consolidação: regrava a BASE_ATUAL na pasta de controle na hora.", ["Consolidação"]],
    ["Nota fiscal na BASE_ATUAL", "A planilha BASE_ATUAL ganhou a coluna \"Nota fiscal\" logo depois de GRD."],
    ["Volt: 👍/👎 e resumo do dia", "Avalie as respostas do Volt; e ligue \"Resumo do dia\" nas notificações em Minha conta."],
    ["Data das planilhas no rodapé", "O rodapé mostra de quando é cada planilha da base (SIGEM com a hora da extração); âmbar quando não é de hoje."],
  ] },
  { data: "2026-12-17", titulo: "Volt mais esperto e Nota fiscal em todas as telas", itens: [
    ["Volt entende período", "\"aprovados hoje\", \"o que mudou desde ontem\", \"quais GRDs chegaram na semana\".", ["Assistente Inteligente"]],
    ["Volt responde com uma frase direta", "Reconhece a TAG em qualquer formato, NF, \"o que falta aprovar\" e explica termos (SIGEM, SGP, REV…)."],
    ["Coluna Nota fiscal", "Na Central de consulta, Pendências, Envio SIGEM, Rastreabilidade, Emissões, Auditoria e nas exportações.", ["Central de consulta"]],
    ["Planilhas ausentes", "Em Consolidação: confirme se uma planilha que sumiu foi excluída, mantenha ou marque para verificar.", ["Consolidação"]],
  ] },
  { data: "2026-12-15", titulo: "Mudanças de status e ajustes de Pendências", itens: [
    ["Mudanças de status", "Rastreabilidade › Mudanças de status compara a base atual com publicações anteriores.", ["Rastreabilidade", { aba: "Mudanças de status" }]],
    ["Copiar taxonomia", "\"Copiar taxonomia\" e \"Copiar taxonomias do filtro\" em toda tabela com taxonomia."],
    ["Registro de GRDs", "Emissões › Registro de GRDs: registre as GRDs emitidas, utilizadas e canceladas.", ["Emissões"]],
  ] },
];
const chaveNovidades = () => "grd-web-novidades-vistas:" + (sessao?.usuario || "");
const novidadesDaConta = () => NOVIDADES.map((g) => ({ ...g, itens: g.itens.filter((i) => i[3] !== "admin" || souAdmin()) })).filter((g) => g.itens.length);
function novidadesNaoVistas() {
  let vista = "";
  try { vista = localStorage.getItem(chaveNovidades()) || ""; } catch { return 0; }
  return novidadesDaConta().filter((g) => g.data > vista).reduce((s, g) => s + g.itens.length, 0);
}
function marcarNovidades() {
  const n = novidadesNaoVistas();
  $("btn-conta").classList.toggle("com-novidade", n > 0);
  const m = $("menu-novidades");
  if (m) m.innerHTML = `Novidades${n ? ` <span class="tb-n">${n}</span>` : ""}`;
}
function fecharNovidades() { $("novidades")?.remove(); }
function abrirNovidades() {
  fecharNovidades();
  let vista = "";
  try { vista = localStorage.getItem(chaveNovidades()) || ""; } catch { /* tudo como novo */ }
  const grupos = novidadesDaConta();
  const d = document.createElement("div");
  d.id = "novidades"; d.className = "modal-fundo";
  d.innerHTML = `<div class="modal novidades" role="dialog" aria-modal="true" aria-labelledby="nv-tit">
    <div class="linha nv-topo" style="gap:10px"><span class="estado-ico" aria-hidden="true">${ico("presente")}</span><div><h3 class="sec" id="nv-tit">Novidades do GRD</h3><div class="mudo">O que mudou no site e no app. Clique num item com seta para abrir a tela.</div></div>
      <span class="esp"></span><button class="btn" id="nv-fechar" aria-label="Fechar as novidades">${ico("fechar")}</button></div>
    <div class="nv-lista">${grupos.map((g, gi) => `<section class="nv-grupo"><h4>${esc(new Date(g.data + "T12:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }))} · ${esc(g.titulo)}${g.data > vista ? ' <span class="nv-novo">novo</span>' : ""}</h4>
      <ul>${g.itens.map(([t, txt, ir], ii) => { const pode = ir && (["Minha conta", "Início"].includes(ir[0]) || podeAbrir(ir[0]));
        return `<li>${pode ? `<button type="button" class="nv-item" data-nv="${gi}|${ii}"><b>${esc(t)}</b><span>${esc(txt)}</span>${ico("expandir")}</button>` : `<div class="nv-item"><b>${esc(t)}</b><span>${esc(txt)}</span></div>`}</li>`; }).join("")}</ul></section>`).join("")}</div>
    <div class="linha"><span class="mudo pequeno">Versão aberta: ${esc(versaoAberta?.versao?.slice(0, 12) || "—")}</span><span class="esp"></span><button class="btn primario" id="nv-ok">Entendi</button></div></div>`;
  document.body.appendChild(d);
  try { if (grupos[0]) localStorage.setItem(chaveNovidades(), grupos[0].data); } catch { /* sem armazenamento */ }
  marcarNovidades();
  d.onclick = (e) => { if (e.target === d) fecharNovidades(); };
  $("nv-fechar").onclick = fecharNovidades;
  $("nv-ok").onclick = fecharNovidades;
  d.querySelectorAll("[data-nv]").forEach((b) => (b.onclick = () => {
    const [gi, ii] = b.dataset.nv.split("|").map(Number), ir = grupos[gi].itens[ii][2];
    fecharNovidades(); irPara(ir[0], ir[1] || {});
  }));
  $("nv-ok").focus();
}

// ---------------- Registro de erros do site (pedido do usuário, 18/12/2026) ----------------
// Erro de JavaScript no navegador de quem está logado vai para a tabela erros_site (fase11_erros_site.sql):
// tela, mensagem, trecho técnico sem endereços, versão e tipo de navegador — nada de senha, e-mail ou dados
// da base. O Administrador vê em Configurações › Saúde do sistema e a ponte do notebook avisa quando aparece
// erro novo. Máximo de 10 por abertura do site (e 30/hora na nuvem); o mesmo erro só uma vez; queda de
// internet não é erro do site. Se a tabela ainda não existir, desiste em silêncio.
const errosSite = { enviados: 0, vistos: new Set(), desligado: false };
const IGNORAR_ERRO = /ResizeObserver loop|Failed to fetch|NetworkError|Load failed|AbortError|The user aborted|cancelad|Script error\.?$/i;
function navegadorCurto() {
  const u = navigator.userAgent, m = /(Edg|OPR|Chrome|Firefox|Version)\/(\d+)/.exec(u);
  const nome = !m ? "outro" : m[1] === "Edg" ? "Edge" : m[1] === "OPR" ? "Opera" : m[1] === "Version" ? "Safari" : m[1];
  return `${nome} ${m ? m[2] : ""} • ${/Android/.test(u) ? "Android" : ehIOS() ? "iOS" : /Windows/.test(u) ? "Windows" : /Mac/.test(u) ? "Mac" : "outro"}${appInstalado() ? " • app" : ""}`.slice(0, 120);
}
// Endereços viram só o nome do arquivo (app.js:1234:5): nada de servidor, pasta ou parâmetro.
const limparPilha = (s) => String(s || "").replace(/(?:https?|blob|file|chrome-extension):\/\/[^\s)]*\/([^\/\s)?#]+)(?:\?[^\s):]*)?/g, "$1").slice(0, 2000);
function registrarErro(mensagem, pilha, origem = "") {
  try {
    const msg = String(mensagem || "Erro sem mensagem").trim().slice(0, 500);
    if (!sessao || errosSite.desligado || errosSite.enviados >= 10 || IGNORAR_ERRO.test(msg)) return;
    if (origem && !String(origem).startsWith(location.origin)) return;   // extensão do navegador, não o site
    const p = limparPilha(pilha), chave = msg + "|" + p.split("\n").slice(0, 2).join("|");
    if (errosSite.vistos.has(chave)) return;
    errosSite.vistos.add(chave); errosSite.enviados++;
    api("POST", "/rest/v1/erros_site", {
      site: siteAberto(), versao: String(versaoAberta?.versao || "").slice(0, 40),
      tela: String(atual || "").slice(0, 60), mensagem: msg, pilha: p, navegador: navegadorCurto(),
    }, "return=minimal").catch((e) => { if (e && (e.status === 404 || e.status === 401 || e.status === 403)) errosSite.desligado = true; });
  } catch { /* o registro de erro nunca pode gerar outro erro */ }
}
addEventListener("error", (e) => {
  if (e.error || e.message) registrarErro(e.message || String(e.error), e.error?.stack || `${e.filename || ""}:${e.lineno || 0}:${e.colno || 0}`, e.filename || location.href);
});
addEventListener("unhandledrejection", (e) => {
  const r = e.reason;
  if (r && (r.status || r.detalhe)) return;   // resposta da nuvem já tratada pela tela (sem permissão, sem tabela…)
  registrarErro(r?.message || String(r), r?.stack || "");
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) verificarVersao(); });
$("btn-conta").onclick = (e) => { e.stopPropagation(); $("menu-conta").hidden = !$("menu-conta").hidden; $("btn-conta").setAttribute("aria-expanded", String(!$("menu-conta").hidden)); };
// "Pular para o conteúdo": primeiro Tab da página; leva o foco direto para a área aberta (sem passar pelo menu).
$("pular").onclick = () => { const c = $("conteudo"); c.focus({ preventScroll: true }); c.scrollIntoView({ block: "start" }); };
document.addEventListener("click", (e) => { if (!$("menu-conta").contains(e.target)) $("menu-conta").hidden = true; });
$("nav-recolher").onclick = alternarMenu;
const buscaGlobal = () => {
  const t = $("busca-global").value.trim();
  if (t && disponivel("Central de consulta")) irPara("Central de consulta", { termo: t });
};
$("busca-global").addEventListener("keydown", (e) => { if (e.key === "Enter") buscaGlobal(); });
$("btn-busca").onclick = buscaGlobal;
// Ctrl+K (⌘K no Mac) leva direto para a pesquisa, de qualquer tela. Com tutorial ou janela aberta, não faz nada.
if (matchMedia("(pointer: fine)").matches) $("busca-global").placeholder = "Pesquisa: TAG, GRD ou taxonomia  (Ctrl+K)";
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || String(e.key || "").toLowerCase() !== "k") return;
  if ($("tela-app").hidden || document.querySelector(".tour, .modal-fundo")) return;
  e.preventDefault();
  $("busca-global").focus();
  $("busca-global").select();
});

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
// Sessão lembrada, mas parada além do limite de inatividade (computador dormiu, aba esquecida): sai antes de abrir.
if (sessao && inatividadeVencida()) sair(`Você saiu por inatividade (mais de ${textoLimite(limiteInatividade())} sem uso). Entre de novo.`, "inatividade");
else if (sessao) carregar().then(() => {
  if (!sessao || $("tela-app").hidden) return;
  // Acesso lembrado: anota uma vez por aba aberta (F5 não conta de novo).
  try { if (!sessionStorage.getItem(CHAVE_RETOMADA)) { sessionStorage.setItem(CHAVE_RETOMADA, "1"); registrarAcesso("retomada"); } } catch { /* sem armazenamento */ }
});
else mostrarLogin();
