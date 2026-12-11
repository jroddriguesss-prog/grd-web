// GRD | Centro de Controle — consulta web (somente leitura).
// Lê a mesma base que o app "GRD Nuvem": login no Supabase, última publicação, base.json.gz.
import { CONFIG } from "./config.js";
import { ESQUEMA } from "./esquema.js";

const $ = (id) => document.getElementById(id);
const POR_PAGINA = 200;
const CHAVE_SESSAO = "grd-web-sessao";
let sessao = null;   // {access, refresh, expira, usuario, papel, areas}
let base = null;     // Management decodificado
let pub = null;      // última publicação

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
}

// ---------------- Utilidades de exibição ----------------
const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dobrar = (s) => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const quando = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const status = (s) => `<span class="st st-${esc(s)}">${esc(s)}</span>`;
const sgpTexto = (rec) => rec.extra && rec.extra.sgp ? rec.extra.sgp.text : "";

function carregando(msg) {
  $("carregando-txt").textContent = msg || "";
  $("carregando").hidden = !msg;
}

// ---------------- Telas ----------------
function mostrarLogin(msg = "") {
  $("tela-app").hidden = true;
  $("sessao").hidden = true;
  $("tela-login").hidden = false;
  $("erro-login").textContent = msg;
  $("senha").value = "";
}

function mostrarApp() {
  $("tela-login").hidden = true;
  $("tela-app").hidden = false;
  $("sessao").hidden = false;
  $("quem").textContent = `${sessao.usuario} • ${sessao.papel}`;
  const t = base.totals || {};
  $("carimbo").textContent = `Base consolidada em ${quando(base.last_run)} • publicada em ${quando(pub.criada_em)}`;
  const aviso = (base.consulta.sigem_note || "").startsWith("Consulta SIGEM não utilizada") ? base.consulta.sigem_note : "";
  $("aviso").hidden = !aviso;
  $("aviso").textContent = aviso;
  desenharVisao(t);
  const cats = Object.keys(base.categories || {});
  $("p-cat").innerHTML = `<option value="">Todas as categorias</option>` + cats.map((c) => `<option>${esc(c)}</option>`).join("");
  paginaConsulta = 0; paginaPend = 0;
  desenharConsulta();
  desenharPendencias();
}

function barras(obj) {
  const itens = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...itens.map(([, v]) => v));
  return itens.map(([k, v]) => `<div class="barra"><span>${esc(k)}</span><div class="trilho"><div class="cheio" style="width:${(100 * v / max).toFixed(1)}%"></div></div><span class="num">${fmt(v)}</span></div>`).join("");
}

function desenharVisao(t) {
  const kpis = [
    ["Registros consolidados", t.consolidated], ["Documentos", t.documents], ["Taxonomias", t.taxonomies],
    ["GRDs", t.grds], ["Pendências", t.pending], ["Conflitos retidos", t.conflicts],
  ];
  const porPasta = Object.entries(base.status_by_folder || {}).map(([d, s]) => `<div class="bloco cartao"><h2>${esc(d)}</h2>${barras(s)}</div>`).join("");
  $("aba-visao").innerHTML = `
    <div class="grade">${kpis.map(([r, v]) => `<div class="kpi"><div class="rotulo">${r}</div><div class="valor">${fmt(v)}</div></div>`).join("")}</div>
    <div class="blocos">
      <div class="bloco cartao"><h2>Status (desta GRD)</h2>${barras(base.status_counts)}</div>
      <div class="bloco cartao"><h2>Pendências por categoria</h2>${barras(base.categories)}</div>
      ${porPasta}
      <div class="bloco cartao"><h2>Taxonomias por disciplina</h2>${barras(base.tax_counts)}</div>
    </div>
    <div class="notas">${[base.consulta.sigem_note, ...(base.consulta.extra_notes || [])].filter(Boolean).map(esc).join("<br>")}</div>`;
}

let paginaConsulta = 0, paginaPend = 0;

function filtrarRegistros() {
  const termo = dobrar($("c-termo").value.trim());
  const disc = $("c-disc").value, st = $("c-status").value;
  return base.consulta.records.filter((r) => {
    const raw = r.raw;
    if (disc && raw[7] !== disc) return false;
    if (st && r.per_grd !== st) return false;
    if (!termo) return true;
    return dobrar(raw[0]).includes(termo) || dobrar(r.tag).includes(termo) || dobrar(raw[2]).includes(termo) || dobrar(raw[5]).includes(termo);
  });
}

function paginar(lista, pagina, alvo, redesenhar) {
  const total = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const p = Math.min(pagina, total - 1);
  $(alvo).innerHTML = `<button class="secundario" ${p === 0 ? "disabled" : ""} data-p="${p - 1}">Anterior</button><span class="mudo">Página ${p + 1} de ${total}</span><button class="secundario" ${p >= total - 1 ? "disabled" : ""} data-p="${p + 1}">Próxima</button>`;
  $(alvo).querySelectorAll("button").forEach((b) => (b.onclick = () => redesenhar(Number(b.dataset.p))));
  return lista.slice(p * POR_PAGINA, (p + 1) * POR_PAGINA);
}

function desenharConsulta(pagina = paginaConsulta) {
  paginaConsulta = pagina;
  const lista = filtrarRegistros();
  $("c-contagem").textContent = `${fmt(lista.length)} de ${fmt(base.consulta.records.length)} registros`;
  const linhas = paginar(lista, pagina, "c-paginas", desenharConsulta).map((r) => {
    const raw = r.raw;
    return `<tr><td>${esc(raw[2])}</td><td class="tax">${esc(raw[0])}</td><td>${esc(raw[1])}</td><td>${esc(r.tag)}</td><td>${esc(raw[7])}</td>
      <td>${status(r.per_grd)}</td><td>${status(r.latest)}</td><td>${esc(r.sigem ?? "")}</td><td>${esc(sgpTexto(r))}</td>
      <td class="quebra">${esc(raw[5])}</td><td>${r.conflict ? "CONFLITO" : ""}</td></tr>`;
  }).join("");
  $("c-tabela").innerHTML = `<thead><tr><th>GRD</th><th>Taxonomia</th><th>REV</th><th>TAG</th><th>Disciplina</th><th>Status desta GRD</th><th>Última conferência</th><th>SIGEM</th><th>SGP</th><th>Comentário</th><th>Tipo</th></tr></thead><tbody>${linhas}</tbody>`;
}

function desenharPendencias(pagina = paginaPend) {
  paginaPend = pagina;
  const termo = dobrar($("p-termo").value.trim());
  const cat = $("p-cat").value, disc = $("p-disc").value;
  const lista = base.pending.filter((p) => (!cat || p.category === cat) && (!disc || p.discipline === disc) &&
    (!termo || dobrar(p.tax).includes(termo) || dobrar(p.tag).includes(termo) || dobrar(p.grd).includes(termo) || dobrar(p.comment).includes(termo)));
  $("p-contagem").textContent = `${fmt(lista.length)} de ${fmt(base.pending.length)} pendências`;
  const linhas = paginar(lista, pagina, "p-paginas", desenharPendencias).map((p) =>
    `<tr><td>${esc(p.category)}</td><td>${esc(p.discipline)}</td><td>${esc(p.grd)}</td><td class="tax">${esc(p.tax)}</td><td>${esc(p.tag)}</td>
     <td>${status(p.status)}</td><td class="quebra">${esc(p.comment)}</td><td class="quebra mudo">${esc(p.detail)}</td></tr>`).join("");
  $("p-tabela").innerHTML = `<thead><tr><th>Categoria</th><th>Disciplina</th><th>GRD</th><th>Taxonomia</th><th>TAG</th><th>Status</th><th>Comentário</th><th>Detalhe</th></tr></thead><tbody>${linhas}</tbody>`;
}

async function carregar() {
  try {
    carregando("Baixando a base da nuvem…");
    await baixarBase();
    mostrarApp();
  } catch (e) {
    if (sessao) { mostrarLogin(e.message); }
  } finally {
    carregando("");
  }
}

// ---------------- Eventos ----------------
let atraso;
const comAtraso = (fn) => () => { clearTimeout(atraso); atraso = setTimeout(fn, 250); };

$("form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  $("entrar").disabled = true;
  $("erro-login").textContent = "";
  try {
    carregando("Entrando…");
    await entrar($("usuario").value, $("senha").value);
    $("senha").value = "";
    await carregar();
  } catch (e) {
    $("erro-login").textContent = e.message;
  } finally {
    $("entrar").disabled = false;
    carregando("");
  }
});
$("sair").onclick = sair;
$("recarregar").onclick = carregar;
document.querySelectorAll(".aba").forEach((b) => (b.onclick = () => {
  document.querySelectorAll(".aba").forEach((x) => x.classList.toggle("ativa", x === b));
  ["visao", "consulta", "pendencias"].forEach((n) => ($("aba-" + n).hidden = n !== b.dataset.aba));
}));
["c-termo"].forEach((id) => $(id).addEventListener("input", comAtraso(() => desenharConsulta(0))));
["c-disc", "c-status"].forEach((id) => $(id).addEventListener("change", () => desenharConsulta(0)));
["p-termo"].forEach((id) => $(id).addEventListener("input", comAtraso(() => desenharPendencias(0))));
["p-cat", "p-disc"].forEach((id) => $(id).addEventListener("change", () => desenharPendencias(0)));

// Sessão da aba atual (fecha ao fechar o navegador).
try { sessao = JSON.parse(sessionStorage.getItem(CHAVE_SESSAO) || "null"); } catch { sessao = null; }
if (sessao) carregar(); else mostrarLogin();
