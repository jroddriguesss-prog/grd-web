// Assistente Inteligente no navegador — tradução fiel de assistente.py, assistente_pro.py e
// assistente_nlu.py (V5.6.2). Somente leitura sobre a base publicada; sem IA externa.

// ---------------- utilidades (mesma semântica do Python) ----------------
export const fold = (s) => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
const norm = (v) => (v === null || v === undefined ? "" : String(v).trim());
const keyGrd = (v) => { if (typeof v === "number" && Number.isInteger(v)) return String(v); const s = norm(v); return /^\d+$/.test(s) ? String(Number(s)) : s.toUpperCase(); };
const tagKey = (x) => [...norm(x).normalize("NFKC").toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c)).join("");
const isDigit = (s) => /^\d+$/.test(s);
const full = (p, s) => new RegExp("^(?:" + p + ")$").exec(s);
const pctBr = (a, t) => (t ? (100 * a / t).toFixed(1).replace(".", ",") + "%" : "—");
const z5 = (s) => (isDigit(String(s)) ? String(s).padStart(5, "0") : String(s));
function counter(xs) { const m = new Map(); for (const x of xs) m.set(x, (m.get(x) || 0) + 1); return m; }
const mostCommon = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]);
const REV_SUFFIX = /^(?:[0-9]{1,2}|[A-Z]{1,2})$/;
function splitRevision(tax, rev) {
  tax = norm(tax); rev = norm(rev).toUpperCase(); const up = tax.toUpperCase();
  if (rev && up.endsWith("_" + rev) && up.length > rev.length + 1) return [tax.slice(0, -rev.length - 1), rev, false];
  if (rev) { const i = up.lastIndexOf("_"); if (i > 0) { const suf = up.slice(i + 1); if (suf !== rev && REV_SUFFIX.test(suf)) return [tax.slice(0, i), suf, true]; } }
  return [tax, rev, false];
}
const revisionKey = (raw) => { const [b, r] = splitRevision(raw[0], raw[1]); return [b.toUpperCase(), r]; };
const rk = (raw) => revisionKey(raw).join("\u0000");
const sigClean = (v) => norm(v).replace(/[​‌‍⁠﻿]/g, "").normalize("NFC").trim();
const revKey = (v) => { const s = sigClean(v).toUpperCase(); const m = /^(0|[1-9][0-9]*)[.,]0+$/.exec(s); return m ? m[1] : s; };
const statusValid = (v) => !!sigClean(v) && !["#N/A", "#REF!", "#VALUE!", "#DIV/0!", "#NAME?", "#NUM!", "#NULL!", "#N/D", "#VALOR!", "#NOME?", "#NÚM!", "#NULO!", "REVISAR STATUS SIGEM"].includes(sigClean(v).toUpperCase());

// Registro: mesmos atributos do consulta.Record
const R = {
  tax: (r) => r.raw[0], grd: (r) => r.raw[2], disc: (r) => r.raw[7], path: (r) => r.raw[8], line: (r) => r.raw[9],
  state: (r) => r.raw[r.raw.length - 1], sgp: (r) => r.extra?.sgp?.text ?? "", sgpDetail: (r) => r.extra?.sgp?.detail ?? "",
  base: (r) => { const tax = norm(r.raw[0]), rev = norm(r.raw[1]); return rev && tax.toUpperCase().endsWith("_" + rev.toUpperCase()) && tax.length > rev.length + 1 ? tax.slice(0, -rev.length - 1) : tax; },
};
const SENT = "POSTADO", WAIT = "AGUARDANDO ENVIO", REFUSED = "RECUSADO SIGEM", UNKNOWN = "VERIFICAR SIGEM";
const ELE = "ELÉTRICA", INS = "INSTRUMENTAÇÃO";

export function currentDocuments(records) {
  const groups = new Map();
  for (const r of records) { const k = revisionKey(r.raw)[0]; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const out = new Map();
  for (const [b, rs] of groups) {
    const grds = new Set(rs.map((r) => keyGrd(R.grd(r))));
    if (![...grds].every(isDigit)) { out.set(b, ["REVISAR ORDEM GRD", rs]); continue; }
    const last = String(Math.max(...[...grds].map(Number)));
    const sel = rs.filter((r) => keyGrd(R.grd(r)) === last);
    let st;
    if (sel.some((r) => r.conflict)) st = "REVISAR CONFLITO";
    else if (sel.some((r) => R.state(r) !== "OK")) st = "REVISAR FONTE PENDENTE";
    else if (new Set(sel.map((r) => rk(r.raw))).size !== 1) st = "REVISAR REV NA MESMA GRD";
    else if (new Set(sel.map((r) => r.per_grd)).size !== 1) st = "REVISAR AP/RP";
    else st = sel[0].per_grd;
    out.set(b, [st, sel]);
  }
  return out;
}

// ---------------- modelo (propriedades do gestao.Management) ----------------
export function preparar(base, ext = {}) {
  const m = base;
  const exact = new Map();
  if (Array.isArray(m.sigem_exact)) for (const [k, v] of m.sigem_exact) exact.set(Array.isArray(k) ? k.join("\u0000") : String(k), v);
  else for (const [k, v] of Object.entries(m.sigem_exact || {})) exact.set(k, v);
  const last = new Map(Array.isArray(m.sigem_last) ? m.sigem_last.map(([k, v]) => [String(k), v]) : Object.entries(m.sigem_last || {}));
  const pubPending = ["Restauração pendente", "Publicação pendente", "Falha de exportação"].some((k) => (m.last_summary || {})[k]);
  const t = m.totals || {};
  return {
    m, records: m.consulta.records, totals: t, exact, last, publication_pending: pubPending,
    send_safe: !!(m.sigem_available && !pubPending && !["errors", "missing", "scan_alerts"].some((k) => t[k])),
    extra_notes: m.consulta.extra_notes || [], audit: ext.audit ?? undefined, history: ext.history || null, work: ext.work || null, user: ext.user || "", mudancas: ext.mudancas, planilhas: ext.planilhas || null,
    get current() { let c = CUR.get(this.records); if (!c) CUR.set(this.records, (c = currentDocuments(this.records))); return c; },
  };
}
const CUR = new WeakMap();   // situação atual por base carregada: calculada uma vez, não a cada pergunta

// ---------------- Request / Answer ----------------
const Req = (topic, discipline = "", state = "", key = "", term = "") => ({ topic, discipline, state, key, term });
class Recusa extends Error { constructor(msg, sugestoes = []) { super(msg); this.sugestoes = sugestoes; } }

const HEAD = ["Taxonomia", "REV", "GRD", "TAG", "Disciplina", "Situação", "Origem"];
const STATUS = ["APROVADO", "REPROVADO", "EM ANÁLISE", "REVISAR"];
const PH = ["Categoria", "Disciplina de origem", "GRD", "Taxonomia completa", "TAG / documento", "Status", "Comentário", "Detalhe", "Arquivo original", "Linha de origem"];
const pendValues = (p) => [p.category, p.discipline, p.grd, p.tax, p.tag, p.status, p.comment, p.detail, p.path, p.line];
const DELIVERY_HEAD = ["Taxonomia", "REV", "GRD", "TAG", "Disciplina", "Classificação SIGEM", "Status SIGEM desta REV", "Critério", "Arquivo original", "Controle de envio", "Linha SIGEM", "Status SGP"];
const release = (d) => (d.send_allowed ? "CANDIDATO • CONFERIR" : [WAIT, UNKNOWN].includes(d.state) ? "BLOQUEADO" : "NÃO APLICÁVEL");
const deliveryValues = (d) => { const r = d.record; return [R.tax(r), norm(r.raw[1]), String(R.grd(r)).padStart(5, "0"), r.tag, R.disc(r), d.state, d.sigem_status, d.reason, String(R.path(r)), release(d), d.evidence_line, R.sgp(r)]; };
const AH = ["Criticidade", "Categoria", "Disciplina", "GRD", "Taxonomia", "REV", "TAG", "Evidência", "Ação recomendada", "Arquivos", "Linha"];
const auditValues = (f) => [f.severity, f.category, f.discipline, f.grd, f.tax, f.rev, f.tag, f.detail, f.action, (f.paths || []).join(" | "), f.line];

// ---------------- gramática fechada (assistente.parse / _legacy_parse) ----------------
export function parse(question, previous) {
  const s = fold(question).trim();
  if (!s || s.length > 350) throw new Recusa("Digite uma pergunta de até 350 caracteres.");
  if (previous && /^e\s+/.test(s)) {
    try { return legacy(s, previous); } catch (first) {
      if (!(first instanceof Recusa)) throw first;
      const c = canonical(question, previous);
      if (!c) throw first;
      if (typeof c === "object") return c;
      try { return legacy(fold(c), previous); } catch { throw first; }
    }
  }
  const c = canonical(question, previous);
  if (c && typeof c === "object") return c;   // consultas novas (NF, não aprovados, GRD filtrada) já vêm prontas
  if (c) { try { return legacy(fold(c), previous); } catch (e) { if (!(e instanceof Recusa)) throw e; } }
  return legacy(s, previous);
}

const SCOPES = { geral: "", todas: "", eletrica: ELE, ele: ELE, instrumentacao: INS, ins: INS };
const STATES = { todos: "", aprovado: "APROVADO", aprovados: "APROVADO", reprovado: "REPROVADO", reprovados: "REPROVADO", "em analise": "EM ANÁLISE", "a revisar": "REVISAR", revisar: "REVISAR" };
const PRO_TOPICS = { executive: "Painel executivo", matrix: "Mapa documental", action_queue: "Fila de tratamento", dossier: "Dossiê documental", recurrence: "Reprovações repetidas", evolution: "Evolução histórica", my_work: "Minhas atividades", team_work: "Carga da equipe" };

function proParse(s, previous) {
  s = s.replace(/[?! .]+$/, "");
  if (previous && ["lookup", "dossier"].includes(previous.topic) && ["tag", "taxonomia", "grd"].includes(previous.key) && full("e (?:o )?(?:dossie|historico|linha do tempo|como esta esse documento)", s)) return { ...previous, topic: "dossier" };
  if (previous && ["matrix", "action_queue"].includes(previous.topic) && full("(?:e )?(?:so |somente |apenas )?(?:os |as )?(aprovad[oa]s?|reprovad[oa]s?|em analise|a revisar|todos)", s)) {
    const p = s.split(/\s+/).pop();
    const state = s.endsWith("em analise") ? "EM ANÁLISE" : s.endsWith("a revisar") ? "REVISAR" : STATES[p];
    if (state !== undefined) return { ...previous, state };
  }
  let m = full("(?:dossie|linha do tempo|historico detalhado|explique|analisar)\\s+(?:da |do )?(tag|taxonomia|grd)(?:\\s*[:=#-]\\s*|\\s+)([\\w.\\-/_]+)(?:\\s+(?:de|da|em)\\s+(eletrica|ele|instrumentacao|ins))?", s);
  if (m) {
    const [, kind, term, disc] = m;
    if (["de", "da", "do", "dos", "das", "e", "a", "o"].includes(term)) throw new Recusa("Informe o identificador completo.");
    if (kind === "grd" && (!isDigit(term) || !(Number(term) >= 1 && Number(term) <= 99999))) throw new Recusa("Informe uma GRD entre 00001 e 99999.");
    return Req("dossier", SCOPES[disc] || "", "", kind, term);
  }
  if (s.includes("|")) {
    const parts = s.split("|").map((x) => x.trim());
    if (!["mapa documental", "fila de tratamento"].includes(parts[0])) return null;
    if (parts.length !== 3 || !(parts[1] in SCOPES) || !(parts[2] in STATES)) throw new Recusa("Use Mapa documental | Elétrica | Aprovado ou escolha os filtros no catálogo.");
    return Req(parts[0] === "mapa documental" ? "matrix" : "action_queue", SCOPES[parts[1]], STATES[parts[2]]);
  }
  const suffix = "(?:\\s+(?:de|da|em)\\s+(eletrica|ele|instrumentacao|ins|geral))?";
  const patterns = [
    ["executive", "(?:painel executivo|relatorio executivo|resumo executivo|visao executiva|quais sao as prioridades|o que devo priorizar|o que priorizar)"],
    ["matrix", "(?:mapa documental|cruzamento documental|cruzamento grd sigem sgp|cruzar grd sigem sgp|situacao integrada)"],
    ["action_queue", "(?:fila de tratamento|plano de acao|bloqueios de envio|o que bloqueia o envio|por que nao posso enviar|o que impede o envio|quais os impedimentos)"],
    ["recurrence", "(?:reprovacoes repetidas|reincidencias de reprovacao|documentos reprovados mais de uma vez)"],
    ["my_work", "(?:minhas atividades|minhas pendencias de planejamento|minhas tarefas)"],
    ["team_work", "(?:carga da equipe|carga de trabalho|atividades por responsavel)"],
  ];
  for (const [topic, pattern] of patterns) { m = full(pattern + suffix, s); if (m) return Req(topic, SCOPES[m[1]] || ""); }
  m = full("(?:evolucao|historico de indicadores)\\s+(?:nos |dos )?ultimos (7|30|90) dias" + suffix, s);
  if (m) return Req("evolution", SCOPES[m[2]] || "", "", "days", m[1]);
  if (/^(?:painel executivo|relatorio executivo|resumo executivo|mapa documental|fila de tratamento|dossie|linha do tempo|historico detalhado|reprovacoes repetidas|reincidencias de reprovacao|evolucao|minhas atividades|carga da equipe)\b/.test(s))
    throw new Recusa("Não foi possível interpretar todos os filtros desta análise. Use o catálogo para selecionar a disciplina, situação, período ou identificador.");
  return null;
}

function legacy(s, previous) {
  const pro = proParse(s, previous);
  if (pro) return pro;
  if (/\b(editar|edite|excluir|exclua|apagar|apague|deletar|delete|alterar|altere|modificar|modifique|postar|poste|enviar|envie|atualizar|atualize|executar|execute|aprovar|aprove|reprovar|reprove|liberar|libere|sql|insert|update|drop)\b/.test(s))
    throw new Recusa("O assistente apenas consulta dados. Não executa comandos nem modifica registros.");
  if (/\b(nao|exceto|sem|ontem|hoje|semana|mes passado|previsao|prever|amanha|por inspetor|por area|entre datas|desde|depois de|antes de|ultimo mes|ultimos dias|por emitente|por periodo|somente telecom|telecom|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|trimestre|ano passado|por dia|por mes|por semana|por ano)\b/.test(s))
    throw new Recusa("Este filtro ou período ainda não é suportado. Consulte a situação atual, a disciplina ou um identificador.");
  if (["resumo operacional", "prioridades da qualidade", "prioridades"].includes(s.replace(/[?!. ]+$/, ""))) return Req("briefing");
  const ele = /\b(eletrica|ele)\b/.test(s), ins = /\b(instrumentacao|ins)\b/.test(s);
  const disc = ele ? ELE : ins ? INS : "";
  const states = [["\\breprovad[oa]s?\\b", "REPROVADO"], ["\\baprovad[oa]s?\\b", "APROVADO"], ["\\bem analise\\b", "EM ANÁLISE"], ["\\b(a revisar|revisar)\\b", "REVISAR"]].filter(([k]) => new RegExp(k).test(s)).map((x) => x[1]);
  const ds = [["aguardando envio", WAIT], ["\\bpostad[oa]s?\\b", SENT], ["\\brecusad[oa]s?\\b", REFUSED], ["verificar sigem", UNKNOWN]].filter(([k]) => new RegExp(k).test(s)).map((x) => x[1]);
  if (states.length > 1 || ds.length > 1) throw new Recusa("Selecione um status por pergunta ou solicite um resumo.");
  const clean = s.replace(/[?!. ]+$/, "");
  if (!previous && /^e\s+/.test(clean)) throw new Recusa("Inicie com uma pergunta completa antes de usar perguntas de continuidade.");
  if (previous && full("e (?:o )?total(?: geral)?", clean)) {
    if (!["documents", "summary", "comparison"].includes(previous.topic)) throw new Recusa("Para consultar o total de documentos, pergunte: Resumo geral.");
    return Req("summary", clean.endsWith("geral") ? "" : previous.discipline);
  }
  if (previous && full("e\\s+(?:(?:os|as|de|da|do|em|para|a|o)\\s+)*(?:reprovad[oa]s?|aprovad[oa]s?|em analise|a revisar)(?:\\s+(?:de|da|em)\\s+(?:eletrica|ele|instrumentacao|ins))?", clean)) {
    if (!["documents", "summary", "comparison"].includes(previous.topic)) throw new Recusa("O status informado não pertence à consulta anterior. Faça uma pergunta completa.");
    return Req("documents", disc || previous.discipline, states[0]);
  }
  const base = clean.replace(/\s+(?:de|da|do|em|para)\s+(?:eletrica|ele|instrumentacao|ins)$/, "");
  if (ele && ins && ["sgp", "ranking", "diagnostico", "comentarios"].some((t) => clean.includes(t))) throw new Recusa("Escolha uma disciplina ou consulte o total geral.");
  if (full("(?:resumo|quantas|total|quantidade|consultar) (?:de |das )?grds(?: emitidas)?", base)) return Req("grds", ele && ins ? "" : disc);
  if (full("(?:diagnostico|saude|integridade) (?:da )?base", base)) { if (disc) throw new Recusa("O diagnóstico é global. Consulte: Diagnóstico da base."); return Req("health"); }
  if (full("(?:ranking|distribuicao|principais categorias) (?:de |das )?pendencias(?: por categoria)?", base)) return Req("pending_rank", disc);
  if (full("(?:comentarios|motivos|causas) (?:de |da |das )?reprovac(?:ao|oes)", base)) return Req("rejections", disc);
  if (full("(?:(?:resumo|status|situacao|consultar|diagnostico) (?:do |da )?)?sgp", base)) return Req("sgp", disc);
  if (clean.includes("sgp")) throw new Recusa("Use Resumo SGP ou Status SGP de Elétrica/Instrumentação. O SGP é consultivo e independente do SIGEM.");
  if (full("(?:quantos |listar |mostre )?(?:documentos )?aprovad[oa]s(?: que)? (?:estao )?aguardando envio(?: (?:ao|no|para o) sigem| sigem)?", base)) return Req("sigem", disc, WAIT);
  if (/\b(?:diagnostico|ranking|comentarios|motivos|causas)\b/.test(clean) && !/\b(?:auditoria|achados)\b/.test(clean)) throw new Recusa("Escolha uma análise: Diagnóstico da base, Ranking de pendências ou Comentários de reprovação.");
  const match = /\b(tag|grd|taxonomia)(?:\s*[:=#-]\s*|\s+)([\w.\-/_]+)/.exec(s);
  if (match) {
    const [, kind, term] = match;
    const tail = s.slice(match.index + match[0].length).trim().replace(/[?!. ]+$/, "").trim();
    if (tail && !full("(?:de|da|em) (?:eletrica|ele|instrumentacao|ins)", tail)) throw new Recusa("Consulte um identificador por vez e, se necessário, a disciplina de origem.");
    if (kind === "grd" && !isDigit(term)) throw new Recusa("Informe o número da GRD, por exemplo: Consultar GRD 123.");
    if (["de", "da", "do", "dos", "das", "e", "aprovada", "aprovado", "atual"].includes(term)) throw new Recusa("Informe o identificador completo.");
    if (states.length || ds.length || s.includes("sigem")) throw new Recusa("Consulte primeiro o identificador. Os filtros de situação por identificador ainda não são suportados.");
    return Req("lookup", ele && ins ? "" : disc, "", kind, term);
  }
  if (/\b(?:rev|revisao|periodo|inspetor|emitente|localizacao|raia|tipo de relatorio|por tag|por grd)\b/.test(s)) throw new Recusa("Este filtro ainda não é interpretado com segurança. Consulte a TAG, a taxonomia completa ou a GRD.");
  if (s.includes("auditoria") || s.includes("achados")) {
    const sev = [["critic", "CRÍTICA"], ["alta", "ALTA"], ["atencao", "ATENÇÃO"], ["informativ", "INFORMATIVA"]].find(([k]) => s.includes(k));
    return Req("audit", ele && ins ? "" : disc, sev ? sev[1] : "");
  }
  if (s.includes("sigem") || ds.length) {
    if (states.length) throw new Recusa("Use um estado de envio: postado, aguardando envio, recusado ou verificar SIGEM.");
    return Req("sigem", ele && ins ? "" : disc, ds[0] || "");
  }
  if (/\bpendencias?\b/.test(s)) {
    if (states.length) throw new Recusa("Para filtrar a situação atual, pergunte pelos documentos aprovados, reprovados ou em análise.");
    return Req("pending", ele && ins ? "" : disc);
  }
  if (/\b(resumo|indicadores|situacao|visao geral|comparar|comparacao|percentual|taxa de aprovacao)\b/.test(s)) {
    if (states.length) return Req((ele && ins) || s.includes("compar") ? "comparison" : "documents", ele && ins ? "" : disc, states[0]);
    return Req((ele && ins) || s.includes("compar") ? "comparison" : "summary", ele && ins ? "" : disc);
  }
  if (previous && full("e\\s+(?:(?:os|as|de|da|do|em|para|a|o)\\s+)*(?:eletrica|ele|instrumentacao|ins|reprovad[oa]s?|aprovad[oa]s?|em analise|a revisar)[?!. ]*", s)) {
    if (previous.topic === "lookup" && states.length) throw new Recusa("Faça uma nova pergunta sobre a situação atual dos documentos.");
    if (states.length) {
      if (!["documents", "summary", "comparison"].includes(previous.topic)) throw new Recusa("O status informado não pertence à consulta anterior. Faça uma pergunta completa.");
      return Req("documents", previous.discipline, states[0]);
    }
    if (["health", "briefing"].includes(previous.topic)) throw new Recusa("Esta consulta é global. Para uma disciplina, pergunte pelos seus indicadores.");
    return { ...previous, discipline: disc, topic: previous.topic === "comparison" ? "summary" : previous.topic };
  }
  if (previous && full("(?:mostre|liste|listar|mostrar|ver)\\s+(?:os\\s+)?(?:documentos|resultados|registros)[?!. ]*", s)) {
    if (["summary", "comparison"].includes(previous.topic)) return Req("documents", previous.discipline, previous.state);
    return previous;
  }
  if (clean.startsWith("e ")) throw new Recusa("Continuidade não reconhecida. Use E de Instrumentação?, E os reprovados? ou reescreva a pergunta.");
  if (states.length || (/\b(documentos?|taxonomias?)\b/.test(s) && /\b(quantos|quantas|listar|total|mostre)\b/.test(s))) {
    if (ele && ins && states.length) return Req("comparison", "", states[0]);
    return Req("documents", ele && ins ? "" : disc, states[0] || "");
  }
  throw new Recusa("Não entendi essa pergunta. Tente com outras palavras, digite uma TAG, GRD ou NF, ou escolha uma sugestão abaixo.");
}

// ---------------- linguagem natural (assistente_nlu) ----------------
const GREETING = "(?:ola|oi|bom dia|boa tarde|boa noite|e ai|tudo bem|tudo bom|hello|hi)";
const HELP = "(?:ajuda|help|socorro|menu|exemplos?(?: de perguntas)?|comandos|o que (?:voce|vc) (?:faz|sabe(?: fazer)?|pode fazer|responde|consegue fazer)|como (?:te |o assistente |voce )?(?:usar|uso|funciona)|quem e voce)";
const PHRASES = [
  ["reprovad[oa]s? (?:mais de uma vez|mais vezes|varias vezes|repetidas vezes|de novo|novamente)|reprovacoes repetidas|reprovacoes recorrentes|reincidenc\\w*|reincident\\w*|recorrencia de reprovac\\w*", "topic", "recurrence"],
  ["(?:por ?que|porque|por qual motivo|qual o motivo|quais os motivos|motivos?|causas?|razao|razoes|comentarios?|observacoes) (?:d[eao]s? |das |dos |da |de |pelas? |pelos? )?(?:a |as |os )?(?:documentos )?(?:foram |estao |esta |foi |ser |terem sido )?(?:reprovac(?:ao|oes)|reprovad[oa]s?|reprovacoes)", "topic", "rejections"],
  ["ranking (?:de |das )?pendencias|principais (?:tipos de |categorias de )?pendencias|pendencias mais (?:comuns|frequentes|recorrentes)|tipos de pendencias|categorias de pendencias|distribuicao (?:de |das )?pendencias", "topic", "pending_rank"],
  ["(?:diagnostico|saude|integridade|confiabilidade|qualidade|consistencia) (?:da |das )?(?:base|fontes?|dados)|base (?:esta |e )?(?:confiavel|integra|ok|consistente)|fontes? (?:estao |sao )?(?:ok|confiaveis|integras)|pode(?:mos)? confiar (?:na base|nos dados)", "topic", "health"],
  ["resumo operacional|prioridades(?: da qualidade)?", "topic", "briefing"],
  ["painel executivo|relatorio executivo|resumo executivo|visao executiva|o que (?:eu )?(?:devo|preciso|tenho que|temos que) (?:fazer|priorizar|tratar|resolver)(?: primeiro| agora)?|por onde (?:comecar|comeco|devo comecar)|o que (?:e|esta) mais urgente|o que priorizar", "topic", "executive"],
  ["fila de tratamento|plano de acao|o que (?:esta )?(?:bloqueia|bloqueando|impede|impedindo|trava|travando) o envio|impedimentos?(?: de envio)?|bloqueios?(?: de envio)?|por que nao posso enviar", "topic", "action_queue"],
  ["mapa documental|cruzamento(?: documental| de fontes| grd sigem sgp)?|cruzar (?:as )?fontes|situacao integrada", "topic", "matrix"],
  ["linha do tempo|dossie|historico completo|historico detalhado|historico|tudo sobre|detalhes? (?:d[aoe]|sobre)|rastreabilidade|rastrear", "topic", "dossier"],
  ["evolucao|evoluiu|evoluindo|tendencia|progresso|historico de indicadores|como (?:variou|mudou|progrediu)", "topic", "evolution"],
  ["minhas (?:tarefas|atividades|pendencias de planejamento)|o que (?:eu )?tenho (?:para|pra) fazer|meu planejamento", "topic", "my_work"],
  ["carga (?:da equipe|de trabalho)|atividades por responsavel|tarefas da equipe|equipe", "topic", "team_work"],
  ["achados(?: da auditoria)?|auditoria|inconsistencias", "topic", "audit"],
  ["desde ontem", "periodo", "desde ontem"],
  ["(?:do dia )?(?:de )?hoje|\\bhj\\b", "periodo", "hoje"],
  ["(?:do dia )?(?:de )?ontem", "periodo", "ontem"],
  ["novos?|novas?|chegaram|chegou|entraram|entrou|recebid[oa]s?|conferid[oa]s?|mudou|mudaram|mudancas?(?: de status)?|alterad[oa]s?|alterac(?:ao|oes)|movimentac(?:ao|oes)|sairam|saiu|novidades?", "topic", "novidades"],
  ["(?:na|pela|da|segundo a|conforme a) ultima grd", "noop", null],
  ["(?:qual (?:e |foi |eh )?)?(?:a |o numero da )?ultima grd(?: emitida)?|ultimas grds|grds emitidas|quantidade de grds", "topic", "grds"],
  ["nao (?:foram |estao |esta |foi )?aprovad[oa]s?|ainda nao (?:foram |estao )?aprovad[oa]s?|falta(?:m)? (?:ser )?aprovad[oa]s?|falta(?:m)? aprovar|(?:sem|pendentes? de|aguardando) aprovacao|a aprovar", "state", "NÃO APROVADO"],
  ["notas? fisca(?:l|is)|\\bnfs?\\b|\\bnfe\\b", "topic", "nf_list"],
  ["aguardando (?:o )?(?:envio|postagem)|falta(?:m)? (?:ser )?(?:enviad|postad)[oa]s?|falta(?:m)? (?:enviar|postar)|(?:para|pra|a) postar|nao (?:foram )?postad[oa]s?|(?:para|pra|a) (?:ser )?enviad[oa]s?|(?:para|pra|a) enviar|pendentes? de envio|nao (?:foram )?enviad[oa]s?|ainda nao (?:foram )?(?:enviad|postad)\\w*|prontos? (?:para|pra) (?:envio|enviar)|na fila de envio", "sigem_state", WAIT],
  ["(?:ja )?(?:foram )?postad[oa]s?|ja (?:foram )?enviad[oa]s?|enviad[oa]s? (?:ao|para o|pro|no) sigem", "sigem_state", SENT],
  ["recusad[oa]s?|recusas?", "sigem_state", REFUSED],
  ["verificar sigem", "sigem_state", UNKNOWN],
  ["em analise|pendentes? de analise|aguardando analise|sob analise|em avaliacao", "state", "EM ANÁLISE"],
  ["a revisar|para revisar|\\brevisar\\b", "state", "REVISAR"],
  ["reprovad[oa]s?|rejeitad[oa]s?|reprovacoes", "state", "REPROVADO"],
  ["aprovad[oa]s?", "state", "APROVADO"],
  ["(?:ultima |atual )?rev(?:isao|isoes)?(?: atual)?", "topic", "revinfo"],
  ["comentarios?|observac(?:ao|oes)|motivos?", "topic", "rejections"],
  ["\\bsgp\\b", "topic", "sgp"],
  ["\\bsigem\\b", "topic", "sigem"],
  ["\\bcompar\\w*|\\bversus\\b|\\bvs\\b|entre (?:as )?(?:duas )?disciplinas|por disciplina|cada disciplina|ambas(?: as disciplinas)?|as duas disciplinas", "topic", "comparison"],
  ["\\bgrds\\b|\\bgrd\\b", "topic", "grds"],
  ["\\bpendencias?\\b|\\bpendentes?\\b", "topic", "pending"],
  ["taxa de aprovacao|percentual(?: de aprovac\\w*)?|porcentagem(?: de aprovac\\w*)?|por ?cento(?: de aprovac\\w*)?|indice de aprovac\\w*|aprovacao|resumo(?: geral)?|situacao(?: geral| atual)?|status(?: geral| atual)?|panorama|visao geral|como (?:esta|estao|anda|andam|vai|vao)|andamento|indicadores|numeros", "topic", "summary"],
  ["\\bconsultar\\b|\\bconsulta\\b|\\bpesquisar\\b|\\bbuscar\\b|\\blocalizar\\b", "topic", "lookup"],
  ["eletric[ao]s?|\\bele\\b|\\belet\\b", "disc", ELE],
  ["instrumentac\\w*|instrumentos?|\\binst\\b|\\bins\\b", "disc", INS],
  ["\\bx\\b|\\be\\b(?= (?:a |na |da )?instrumentac)", "pair", true],
  ["(?:nos |dos |nas |das )?ultim[oa]s (7|30|90) dias|(7|30|90) dias", "days", null],
  ["(?:(?:n?esta|n?essa|da|na|desta) )?(?:ultima )?semana", "days", "7"],
  ["(?:(?:n?este|n?esse|do|no|deste) )?(?:ultimo )?mes", "days", "30"],
  ["(?:(?:n?este|do|no|deste) )?(?:ultimo )?trimestre|(?:nos |dos )?ultimos 3 meses|3 meses", "days", "90"],
  ["critic[oa]s?|criticidade alta", "severity", "CRÍTICA"],
  // "quantos reprovados TEM hoje" = situação atual; "reprovados hoje" = o que mudou hoje.
  ["ate agora|neste momento|no momento|atualmente|agora|\\btem\\b|\\btemos\\b|\\bha\\b|\\bexistem?\\b|\\bestao\\b", "agora", true],
];
const FILLER = new Set(`o a os as um uma uns umas de da do das dos em na no nas nos ao aos e ou que qual quais quem me mim eu nos voce vc
 pode poderia podes consegue conseguiria por favor pf pfv gostaria quero queria preciso desejo saber ver olhar consultar
 mostre mostra mostrar exiba exibir liste listar lista traga trazer apresente apresentar gere gerar fala falar diga dizer
 conte contar informe informar busque procure procurar pesquise encontre localize veja abra abrir
 tem temos tenho ha existe existem estao esta estamos sao foi foram ja ainda atual atualmente agora momento
 neste nesse nessa nesta isso isto aqui geral todos todas tudo algum alguma alguns algumas sobre para pra pro pela pelo
 com sua seu minha meu nossa nosso informacao informacoes dados base sistema projeto obra qualidade
 quantos quantas quanto quanta quantidade total numero contagem qtd relacao
 documento documentos taxonomia taxonomias itens item registros relatorios relatorio
 disciplina disciplinas emitidas emitidos emitida emitido sendo ser estado
 como principais maiores mais detalhado detalhada listagem
 hoje todo toda ao pessoal galera gente cara ai la entao hein ne favor rapidinho mano ei oi ola volt tipo so apenas somente
 tambem pls exatamente certinho temos teve tiveram ficou ficaram fica ficam tags linha linhas tabela favorzinho atuais
 dela dele deles delas desse dessa disso nele nela cade doc docs certo`.split(/\s+/).filter(Boolean));
const VOCAB = new Set([...FILLER, ...`reprovados reprovadas reprovado reprovada aprovados aprovadas aprovado aprovada rejeitados rejeitadas analise revisar
 eletrica eletrico instrumentacao instrumentos pendencias pendentes pendencia ranking principais comentarios motivos causas reprovacao
 reprovacoes diagnostico saude integridade confiabilidade confiavel painel executivo prioridades prioridade fila tratamento mapa
 documental cruzamento dossie historico rastreabilidade evolucao tendencia progresso minhas tarefas atividades equipe carga
 auditoria achados inconsistencias sgp sigem comparar comparacao comparativo resumo situacao status panorama indicadores
 aprovacao percentual aguardando envio enviados enviadas postados postadas recusados recusadas semana trimestre ultimos
 ultimas dias criticos criticas fiscal fiscais notas nota aprovar porcentagem comentario observacao revisao
 hoje ontem novos novas chegaram entraram recebidos conferidos mudou mudaram mudancas alterados novidades`.split(/\s+/).filter(Boolean)]);
// Palavras que mudam o sentido da pergunta (período, exclusão, outra disciplina, outro filtro): se sobrarem sem
// interpretação, a pergunta não é respondida "por aproximação" (melhor recusar do que responder outra coisa).
const BLOQUEIA = new Set(`ontem amanha anteontem janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro
 ano anos dia data datas periodo desde entre antes depois ate exceto menos sem fora nao nunca nenhum nenhuma
 telecom mecanica civil tubulacao caldeiraria estrutura estruturas pintura isolamento automacao
 inspetor inspetores emitente emitentes area areas localizacao raia unidade maior menor acima abaixo primeiro primeiros
 previsao prever previsto meta metas prazo prazos`.split(/\s+/).filter(Boolean));
const NAO_APROVADO = "NÃO APROVADO";
const STATE_WORD = { APROVADO: "aprovados", REPROVADO: "reprovados", "EM ANÁLISE": "em análise", REVISAR: "a revisar", [NAO_APROVADO]: "não aprovados" };
const STATE_KEY = { APROVADO: "Aprovado", REPROVADO: "Reprovado", "EM ANÁLISE": "Em análise", REVISAR: "A revisar", [NAO_APROVADO]: "Não aprovados" };
const DISC_NAME = { [ELE]: "Elétrica", [INS]: "Instrumentação" };
const NAMES = { documents: "Documentos", summary: "Indicadores", comparison: "Comparação entre disciplinas", pending: "Pendências", pending_rank: "Ranking de pendências", rejections: "Motivos de reprovação", health: "Diagnóstico da base", briefing: "Prioridades operacionais", sgp: "Status SGP", sigem: "Envio SIGEM", audit: "Auditoria", lookup: "Consulta por identificador", grds: "GRDs emitidas", nf: "Nota fiscal", nf_list: "Notas fiscais", novidades: "Novidades na base", executive: "Painel executivo", matrix: "Mapa documental", action_queue: "Fila de tratamento", dossier: "Dossiê documental", recurrence: "Reprovações repetidas", evolution: "Evolução histórica", my_work: "Minhas atividades", team_work: "Carga da equipe" };
const PRIORITY = ["recurrence", "rejections", "pending_rank", "evolution", "my_work", "team_work", "action_queue", "matrix", "executive", "briefing", "health", "audit", "sgp", "sigem", "dossier", "lookup", "nf_list", "grds", "pending", "comparison", "summary"];
export const EXEMPLOS = ["Painel executivo", "O que mudou hoje?", "O que falta aprovar?", "Qual a última GRD?", "Notas fiscais", "O que é GRD?", "Quantos documentos reprovados de Instrumentação?", "Quantos documentos aprovados de Elétrica?", "Resumo geral", "Comparar Elétrica e Instrumentação", "Pendências", "Ranking de pendências", "Comentários de reprovação", "Aguardando envio SIGEM", "Documentos postados no SIGEM", "Resumo SGP", "Diagnóstico da base", "Fila de tratamento", "Mapa documental", "Reprovações repetidas", "Evolução últimos 30 dias", "Resumo de GRDs", "Achados da auditoria"];
const ID_GRD = /\bgrd\s*(?:n|no|nr|numero|num|#|:|=|-)?\.?\s*[:=#-]?\s*(\d{1,6})\b/g;
const ID_EXPLICIT = /\b(tag|taxonomia|documento)\s*[:=#-]?\s*([a-z0-9][\w.\-/]*\d[\w.\-/]*|[a-z0-9]+-[\w.\-/]+)/g;
const ID_NF = /\b(?:nfe|nf|notas? fiscal|nota)\s*(?:n|no|nr|numero|num|#|:|=|-)?\s*[:=#-]?\s*(\d[\d.]*\d|\d)\b/g;
const ID_BARE =/(?<![\w.\-/])([a-z]{1,8}\w*[-_./][\w.\-/]*\d[\w.\-/]*|[a-z]{2,8}\d{3,}[\w.\-/]*)(?![\w.\-/])/g;

// difflib.SequenceMatcher.ratio (Ratcliff/Obershelp)
function blocos(a, b) {
  if (!a.length || !b.length) return 0;
  let best = 0, ia = 0, ib = 0; const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0;
      if (prev[j] > best) { best = prev[j]; ia = i - best; ib = j - best; }
      diag = tmp;
    }
  }
  if (!best) return 0;
  return best + blocos(a.slice(0, ia), b.slice(0, ib)) + blocos(a.slice(ia + best), b.slice(ib + best));
}
const ratio = (a, b) => (a.length + b.length ? 2 * blocos(a, b) / (a.length + b.length) : 1);
const VOCAB_ORD = [...VOCAB].sort();
function correct(words, only) {
  const out = [], fixes = [];
  for (let w of words) {
    if ((!only || only.has(w)) && w.length >= 5 && !VOCAB.has(w) && !/\d/.test(w) && !w.includes("-")) {
      const near = VOCAB_ORD.map((v) => [ratio(w, v), v]).filter(([r]) => r >= 0.84).sort((x, y) => y[0] - x[0] || (y[1] > x[1] ? 1 : -1)).slice(0, 3).map((x) => x[1]).filter((v) => v[0] === w[0]);
      if (near.length) { fixes.push([w, near[0]]); w = near[0]; }
    }
    out.push(w);
  }
  return [out, fixes];
}
function scan(words) {
  let w = " " + words.join(" ") + " ";
  const slots = { topics: [], ids: [], state: [], sigem_state: [], disc: new Set(), days: [], severity: [], pair: false, periodo: [], agora: false };
  const take = (re, fn) => { w = w.replace(re, (...m) => { const r = fn(m); return r === undefined || r === null || r === false ? " " : r; }); };
  take(ID_GRD, (m) => { slots.ids.push(["grd", m[1]]); });
  take(ID_NF, (m) => { slots.ids.push(["nf", m[1].replace(/\./g, "")]); });
  take(ID_EXPLICIT, (m) => { slots.ids.push([m[1] !== "tag" ? "taxonomia" : "tag", m[2]]); });
  take(ID_BARE, (m) => {
    const code = m[1];
    if (!/[a-z]/.test(code) || !/\d/.test(code) || code.length < 4) return m[0];
    slots.ids.push([(code.match(/[-_./]/g) || []).length >= 3 ? "taxonomia" : "tag", code]);
  });
  w = w.replace(/\s+/g, " ");   // sem o identificador, "por que a TAG X foi reprovada" vira "por que a foi reprovada"
  for (const [pattern, slot, value] of PHRASES) {
    take(new RegExp("(?<![\\w-])(?:" + pattern + ")(?![\\w-])", "g"), (m) => {
      if (slot === "topic") slots.topics.push(value);
      else if (slot === "disc") slots.disc.add(value);
      else if (slot === "pair") slots.pair = true;
      else if (slot === "agora") slots.agora = true;
      else if (slot === "noop") { /* consumido */ }
      else if (slot === "days") slots.days.push(value || m[1] || m[2]);
      else slots[slot].push(value);
    });
  }
  if (slots.topics.includes("audit")) {
    for (const [word, sev] of [["alta", "ALTA"], ["altas", "ALTA"], ["atencao", "ATENÇÃO"], ["informativos?", "INFORMATIVA"], ["informativas?", "INFORMATIVA"]])
      take(new RegExp("(?<![\\w-])" + word + "(?![\\w-])", "g"), () => { slots.severity.push(sev); });
  }
  return [slots, w.split(/\s+/).filter((t) => t && !FILLER.has(t))];
}
function analyze(question) {
  let s = fold(question).trim().replace(/[?!,;:()[\]{}"“”‘’`´°ºª]+/g, " ").replace(/(?<!\w)\.|\.(?!\w)/g, " ");
  const words = s.split(/\s+/).filter(Boolean);
  const [slots, unknown] = scan(words);
  if (unknown.length) {
    const [fixed, fixes] = correct(words, new Set(unknown));
    if (fixes.length) { const [s2, u2] = scan(fixed); if (u2.length < unknown.length) return [s2, u2, fixes]; }
  }
  return [slots, unknown, []];
}
function resolve(slots) {
  let topics = new Set(slots.topics); const ids = slots.ids, disc = slots.disc, states = new Set(slots.state), sstates = new Set(slots.sigem_state);
  const days = new Set(slots.days), sev = new Set(slots.severity);
  if (ids.length > 1 || states.size > 1 || sstates.size > 1 || days.size > 1 || sev.size > 1) return null;
  const both = disc.size === 2, one = disc.size === 1 ? [...disc][0] : "";
  let state = [...states][0] || ""; const sstate = [...sstates][0] || "";
  const suffix = one ? ` de ${DISC_NAME[one]}` : "";
  const sub = (a, b) => [...a].every((x) => b.has(x));
  if (ids.length) {
    // Pergunta sobre um identificador ("a TAG X foi postada?", "por que a TAG X foi reprovada?", "qual a NF da GRD 357?"):
    // a resposta é o dossiê dele, que traz situação, SIGEM, SGP, NF e comentário. Só a GRD filtra pela situação.
    const [kind, term] = ids[0];
    const permitidos = ["dossier", "lookup", "summary", "grds", "sigem", "sgp", "rejections", "pending", "documents", "revinfo", "nf_list", "comparison", "novidades"];
    if (days.size || sev.size || [...topics].some((t) => !permitidos.includes(t))) return null;
    const d = both ? "" : one;
    if (kind === "nf") return Req("nf", d, "", "nf", term);
    if (kind === "grd" && !(Number(term) >= 1 && Number(term) <= 99999)) return null;
    if (kind === "grd" && state) return Req("dossier", d, state, "grd", term);
    if (topics.has("lookup") && !topics.has("dossier")) return `Consultar ${kind} ${term}` + (both ? "" : suffix);
    return `Dossiê ${kind} ${term}` + (both ? "" : suffix);
  }
  topics.delete("lookup");
  // Novidades de um período ("relatórios de hoje", "aprovados ontem", "o que mudou na semana"): a base não tem a data
  // de cada relatório; o site compara a base atual com a publicação anterior ao período (ext.mudancas).
  const periodo = (slots.periodo || [])[0] || "", novid = topics.has("novidades");
  topics.delete("novidades");
  // "hoje/ontem" sozinho com "tem/estão" é a situação atual ("quantos reprovados tem hoje"); semana/N dias com estado
  // não tem outra leitura possível (a base não guarda data), então é o que mudou no período.
  const dias = days.size > 0 && state !== "";
  if ((novid || periodo || dias) && !sstate && !sev.size && [...topics].every((t) => ["documents", "grds", "summary"].includes(t))
    && (novid || ((dias || !slots.agora) && [...topics].every((t) => t !== "summary")))) {
    return Req("novidades", both ? "" : one, state, "periodo", periodo || [...days][0] || "hoje");
  }
  if (topics.has("revinfo")) return null;   // "revisão" só faz sentido com uma TAG, taxonomia ou GRD
  if (state === NAO_APROVADO) {
    if (sstate || ![...topics].every((t) => ["documents", "summary", "comparison", "pending"].includes(t))) return null;
    return Req("documents", both ? "" : one, NAO_APROVADO);
  }
  if (topics.has("nf_list")) {
    if (state || sstate || days.size || sev.size || [...topics].some((t) => !["nf_list", "summary", "documents", "grds"].includes(t))) return null;
    return Req("nf_list", both ? "" : one);
  }
  if (days.size && !topics.size) topics = new Set(["evolution"]);
  if (sstate && sub(topics, new Set(["documents", "summary", "pending", "sigem", "grds"]))) {
    if (state && !(state === "APROVADO" && sstate === WAIT)) return null;
    topics = new Set(["sigem"]); state = "";
  }
  if ((both && sub(topics, new Set(["summary", "comparison"]))) || (topics.size === 1 && topics.has("comparison")) || (slots.pair && both && !topics.size)) topics = new Set(["comparison"]);
  let topic = PRIORITY.find((t) => topics.has(t)) || (state || !topics.size ? "documents" : null);
  if (topic === null) return null;
  if (topic === "summary" && state) topic = "documents";
  if (topic === "grds" && (state || sstate)) return null;
  if (topic === "pending" && topics.has("pending_rank")) topic = "pending_rank";
  const allowedState = ["documents", "comparison", "matrix", "action_queue"].includes(topic);
  if (state && !allowedState) return null;
  if (sstate && topic !== "sigem") return null;
  if (days.size && topic !== "evolution") return null;
  if (sev.size && topic !== "audit") return null;
  if (["health", "briefing"].includes(topic) && disc.size) return null;
  const scope = both ? "" : suffix;
  if (topic === "documents") {
    if (both) return "Comparar " + (state ? STATE_WORD[state] + " de " : "") + "Elétrica e Instrumentação";
    return "Quantos documentos" + (state ? " " + STATE_WORD[state] : "") + suffix;
  }
  if (topic === "comparison") {
    if (one) return !state ? "Resumo" + suffix : "Quantos documentos " + STATE_WORD[state] + suffix;
    return "Comparar " + (state ? STATE_WORD[state] + " de " : "") + "Elétrica e Instrumentação";
  }
  if (topic === "summary") return "Resumo" + (suffix || " geral");
  if (topic === "sigem") return ({ [WAIT]: "Aguardando envio SIGEM", [SENT]: "Documentos postados no SIGEM", [REFUSED]: "Documentos recusados no SIGEM", [UNKNOWN]: "Verificar SIGEM" }[sstate] || "Resumo SIGEM") + scope;
  if (topic === "audit") return "Achados da auditoria" + ({ "CRÍTICA": " críticos", ALTA: " alta", "ATENÇÃO": " atenção", INFORMATIVA: " informativos" }[[...sev][0] || ""] || "") + scope;
  if (topic === "matrix" || topic === "action_queue") {
    const title = topic === "matrix" ? "Mapa documental" : "Fila de tratamento";
    if (state) return `${title} | ${DISC_NAME[one] || "Geral"} | ${STATE_KEY[state]}`;
    return title + scope;
  }
  if (topic === "evolution") return `Evolução últimos ${[...days][0] || "30"} dias` + scope;
  if (topic === "dossier") return null;
  const fixed = { pending: "Pendências", pending_rank: "Ranking de pendências", rejections: "Comentários de reprovação", health: "Diagnóstico da base", briefing: "Resumo operacional", sgp: "Resumo SGP", executive: "Painel executivo", recurrence: "Reprovações repetidas", my_work: "Minhas atividades", team_work: "Carga da equipe", grds: "Resumo de GRDs" };
  return fixed[topic] + scope;
}
function follow(slots, previous) {
  // "e ontem?", "e na semana?" depois de reprovados/resumo/novidades; "e de elétrica?" depois de novidades.
  const per = (slots.periodo || [])[0] || slots.days[0] || "";
  const soPeriodo = !slots.ids.length && !slots.severity.length && !slots.sigem_state.length && slots.topics.every((t) => ["novidades", "documents", "grds"].includes(t)) && new Set(slots.state).size <= 1;
  if (soPeriodo && ["documents", "summary", "novidades", "grds"].includes(previous.topic) && (per || (previous.topic === "novidades" && (slots.disc.size || slots.state.length)))) {
    const disc = slots.disc.size === 1 ? [...slots.disc][0] : slots.disc.size ? "" : previous.discipline;
    const st = slots.state[0] || (["documents", "novidades"].includes(previous.topic) ? previous.state : "");
    return Req("novidades", disc, st, "periodo", per || previous.term || "hoje");
  }
  if (slots.ids.length || slots.days.length || slots.severity.length || slots.topics.some((t) => !["summary", "comparison"].includes(t))) return null;
  const disc = slots.disc, states = new Set(slots.state);
  if (states.size > 1) return null;
  const topic = previous.topic;
  if (!["documents", "summary", "comparison", "pending", "pending_rank", "rejections", "sgp", "sigem", "executive", "matrix", "action_queue", "recurrence"].includes(topic)) return null;
  if (!disc.size && !states.size) return null;
  const state = [...states][0] || "";
  if (state && !["documents", "summary", "comparison", "matrix", "action_queue"].includes(topic)) return null;
  const merged = {
    topics: [topic], ids: [], state: state || (previous.state && ["documents", "comparison", "matrix", "action_queue"].includes(topic)) ? [state || previous.state] : [],
    sigem_state: topic === "sigem" && previous.state ? [previous.state] : [], disc: disc.size ? new Set(disc) : previous.discipline ? new Set([previous.discipline]) : new Set(),
    days: [], severity: [], pair: false,
  };
  if (topic === "summary" && state) merged.topics = ["documents"];
  return resolve(merged);
}
function canonical(question, previous) {
  const s = fold(question).trim();
  if (s.includes("|")) return null;
  if (full(GREETING + "(?: " + HELP + ")?|" + HELP, s.replace(/[?!. ]+$/, "")))
    throw new Recusa("Olá! Sou o assistente da Qualidade. Respondo, somente com leitura da base consolidada, sobre documentos e sua situação, pendências, motivos de reprovação, envio SIGEM, status SGP, GRDs, TAGs e auditoria. Pergunte do seu jeito, por exemplo:",
      [["Painel executivo", "Painel executivo"], ["Reprovados de Instrumentação", "Quantos documentos reprovados de Instrumentação?"], ["O que falta enviar ao SIGEM", "Aguardando envio SIGEM"]]);
  if (s.startsWith("e ") && !previous) return null;
  const [slots, unknown] = analyze(question);
  if (unknown.length && !tolerado(slots, unknown)) return null;
  // "quais são?", "mostra a lista", "detalha": a mesma consulta de antes, agora com as linhas.
  if (previous && semAssunto(slots) && /\b(?:quais|qual|lista|listar|mostra|mostre|mostrar|ver|detalha|detalhe|detalhar|tabela|abre|abrir|exibe|exibir)\b/.test(s)) {
    if (["summary", "comparison"].includes(previous.topic)) return Req("documents", previous.discipline, previous.state);
    return previous;
  }
  if (s.startsWith("e ") && previous) return follow(slots, previous);
  return resolve(slots);
}
const semAssunto = (sl) => !sl.topics.length && !sl.ids.length && !sl.state.length && !sl.sigem_state.length && !sl.disc.size && !sl.days.length && !sl.severity.length && !sl.periodo.length;
// Até 3 palavras soltas são ignoradas ("pessoal", "rapidinho", um nome) desde que a pergunta tenha um assunto
// reconhecido e nenhuma delas mude o sentido (número, período, exclusão, outra disciplina). A resposta diz o que ignorou.
const tolerado = (sl, unknown) => unknown.length <= 3 && !semAssunto(sl) && !unknown.some((w) => /\d/.test(w) || BLOQUEIA.has(w) || w.length > 20);
export function describe(r) {
  const parts = [NAMES[r.topic] || r.topic];
  if (["dossier", "lookup", "nf"].includes(r.topic) && r.key) parts.push(`${r.key.toUpperCase()} ${r.term.toUpperCase()}`);
  if (r.topic === "evolution" && r.term) parts.push(`últimos ${r.term} dias`);
  if (r.topic === "novidades") parts.push(rotuloPeriodo(r.term));
  if (!["health", "briefing"].includes(r.topic)) parts.push(DISC_NAME[r.discipline] || "Todas as disciplinas");
  if (r.state && r.topic !== "evolution") parts.push(STATE_KEY[r.state] || r.state);
  return parts.join("  •  ");
}
function suggest(question) {
  const out = [];
  let slots = null, unknown = [];
  try { [slots, unknown] = analyze(question); } catch { slots = null; }
  if (slots) { let g = null; try { g = resolve(slots); } catch { g = null; } if (typeof g === "string" && g) out.push([(unknown.length ? "Sem «" + unknown.slice(0, 2).join(", ") + "»: " : "") + g, g]); }
  const words = new Set(fold(question).split(/\s+/).filter((x) => x && !FILLER.has(x)));
  const score = (ex) => { const ew = fold(ex).replace("?", "").split(/\s+/).filter((x) => x && !FILLER.has(x)); return ew.filter((x) => words.has(x)).length + ratio(fold(question), fold(ex)); };
  for (const ex of [...EXEMPLOS].sort((a, b) => score(b) - score(a))) { if (out.length >= 3) break; if (out.every(([, p]) => p !== ex)) out.push([ex, ex]); }
  return out.slice(0, 3).map(([l, p]) => [l.slice(0, 60), p]);
}

// ---------------- execução (assistente.execution / assistente_pro.execute) ----------------
function answer(md, r, text, headers, rows, o = {}) {
  return { text, headers: headers || [], rows: rows || [], source: o.source || "", request: r, metrics: o.metrics || [], bars: o.bars || [], advice: o.advice || "", unavailable: !!o.unavailable, insights: o.insights || [], actions: o.actions || [] };
}
const sgpNote = (md) => md.extra_notes.find((n) => n.startsWith("SGP: "));

export function execution(md, r) {
  if (r.topic in PRO_TOPICS) return pro(md, r);
  const m = md.m;
  let source = `Base publicada: ${m.consulta.loaded_at} | ${m.consulta.sigem_note}`;
  if (m.last_run) source += ` | Última consolidação: ${m.last_run}`;
  const disc = r.discipline, scope = disc ? DISC_NAME[disc] : "Todas as disciplinas";
  const ok = (rec) => !disc || R.disc(rec) === disc;
  const row = (rec, st) => [R.tax(rec), norm(rec.raw[1]), norm(R.grd(rec)), rec.tag, R.disc(rec), st, String(R.path(rec))];
  const result = (title, rows, headers = HEAD, metrics = [], bars = [], advice = "", unavailable = false) => {
    const integrity = ["errors", "missing", "scan_alerts"].some((k) => md.totals[k]) || md.publication_pending;
    if (integrity && !["health", "briefing"].includes(r.topic)) advice = (advice ? advice + " " : "") + "Atenção: há alertas de integridade/publicação. O resultado reflete a base carregada, não confirma fontes completas.";
    return answer(md, r, title, headers, rows, { source, metrics, bars, advice, unavailable });
  };
  const group = (rows, col) => mostCommon(counter(rows.map((x) => norm(x[col]) || "Não informado")));
  const t = md.totals;
  if (r.topic === "health") {
    const rows = [
      ["Documentos únicos", t.documents ?? Object.values(m.status_counts || {}).reduce((a, b) => a + b, 0), "Última GRD por taxonomia"],
      ["Registros consolidados", t.consolidated || 0, "Ocorrências válidas por GRD"], ["Erros de leitura", t.errors || 0, "Verificar arquivos de origem"],
      ["Arquivos ausentes pendentes", t.missing || 0, "Verificar sincronização e origem"], ["Alertas de varredura", t.scan_alerts || 0, "Revisar relatório da consolidação"],
      ["Conflitos", t.conflicts || 0, "Conferir taxonomias/GRDs conflitantes"], ["Publicação", md.publication_pending ? "PENDENTE" : "Sem pendência indicada", "Publicação do consolidado"],
      ["Consulta SIGEM", m.sigem_available ? "DISPONÍVEL" : "INDISPONÍVEL", "Consulta Geral importada, não ao vivo"],
      ["Fila SIGEM", md.send_safe ? "Candidatos sujeitos à conferência" : "BLOQUEADA", "Não autoriza postagem"],
      ["SGP", (sgpNote(md) || "SGP: Fonte não configurada").replace(/^SGP: /, ""), "Fonte consultiva independente"],
    ];
    return result("Diagnóstico da base • confiabilidade das fontes e publicação.", rows, ["Verificação", "Resultado", "Critério"],
      [["Erros de leitura", t.errors || 0], ["Ausentes", t.missing || 0], ["Conflitos", t.conflicts || 0], ["SIGEM", m.sigem_available ? "Importado" : "Indisponível"]], [],
      "O diagnóstico utiliza a última consolidação disponível. Não testa a rede nem consulta sistemas externos em tempo real.");
  }
  if (r.topic === "pending_rank") {
    const f = m.pending.filter((p) => !disc || p.discipline === disc);
    const ranked = [...counter(f.map((p) => p.category)).entries()].sort((a, b) => b[1] - a[1] || (a[0] > b[0] ? 1 : -1));
    return result(`Ranking de pendências • ${scope} • ${f.length} ocorrência(s).`, ranked.map(([n, k]) => [n, k, pctBr(k, f.length)]), ["Categoria", "Ocorrências", "Participação"],
      [["Ocorrências", f.length], ["Categorias", ranked.length]], ranked, "Categorias ordenadas por quantidade, não por criticidade. Uma taxonomia pode ter mais de uma ocorrência.");
  }
  if (r.topic === "rejections") {
    const rows = m.pending.filter((p) => p.category === "Reprovação atual" && (!disc || p.discipline === disc)).map(pendValues);
    const w = rows.filter((x) => norm(x[6])).length;
    return result(`Comentários da última GRD reprovada • ${scope}: ${rows.length} documento(s).`, rows, PH, [["Reprovados", rows.length], ["Com comentário", w], ["Sem comentário", rows.length - w]],
      [["Com comentário", w], ["Sem comentário", rows.length - w]], "Comentários originais da conferência, sem inferir a causa nem recuperar comentários de revisões antigas.");
  }
  if (r.topic === "sgp") {
    const note = sgpNote(md) || "SGP: Fonte não configurada";
    source += " | " + note;
    if (!note.startsWith("SGP: OK")) return result("SGP indisponível ou não configurado nesta base. Não há status confirmado.", [], [], [], [], "Importe a fonte SGP com Documento, Revisão e Status SGP. Não confunda com a Consulta Geral SIGEM.", true);
    const rows = [];
    for (const [, [st, rs]] of md.current) {
      if (disc && !(new Set(rs.map(R.disc)).size === 1 && R.disc(rs[0]) === disc)) continue;
      const rec = rs[0];
      const unique = new Set(rs.map((x) => rk(x.raw))).size === 1 && new Set(rs.map(R.sgp)).size === 1;
      let state, detail;
      if (!unique || st.startsWith("REVISAR")) { state = "Revisar origem / identidade"; detail = "Última GRD com conflito, ordem, revisão ou origem a verificar"; }
      else { state = R.sgp(rec); detail = R.sgpDetail(rec); }
      rows.push([...row(rec, st), state, detail]);
    }
    const counts = group(rows, 7);
    const chart = counts.length > 12 ? [...counts.slice(0, 11), ["Outras classes", counts.slice(11).reduce((a, [, n]) => a + n, 0)]] : counts;
    return result(`Status SGP • ${scope}: ${rows.length} documento(s) na última GRD.`, rows, [...HEAD, "Status SGP", "Evidência SGP"], [["Documentos", rows.length], ["Classes encontradas", counts.length]], chart,
      "Status consultivo por documento e revisão exata. Não determina aprovação, emissão ou postagem no SIGEM.");
  }
  if (r.topic === "briefing") {
    const integrity = ["errors", "missing", "scan_alerts"].reduce((a, k) => a + (t[k] || 0), 0);
    const rejected = (m.status_counts || {}).REPROVADO || 0, reviewing = (m.status_counts || {}).REVISAR || 0;
    const waiting = md.send_safe ? m.deliveries.filter((d) => d.send_allowed).length : null;
    const refused = m.sigem_available ? m.deliveries.filter((d) => d.state === REFUSED).length : null;
    const rows = [["1 • Integridade", integrity, integrity || md.publication_pending ? "Validar fontes e publicação antes de liberar fila" : "Sem alertas de origem nos indicadores"],
      ["2 • Revisar", reviewing, "Resolver conflitos e validar a última GRD"], ["3 • Reprovados", rejected, "Identificar a causa e revisar documentos"],
      ["4 • Recusas SIGEM", refused ?? "Indisponível", "Cruzar documento e REV exata"], ["5 • Fila elegível", waiting ?? "Bloqueada / indisponível", "Conferência humana antes de qualquer envio"]];
    return result("Resumo operacional da Qualidade • prioridades sugeridas por critérios verificáveis.", rows, ["Prioridade", "Quantidade / situação", "Ação recomendada"],
      [["Revisar", reviewing], ["Reprovados", rejected], ["Alertas de origem", integrity], ["Fila elegível", waiting ?? "Indisponível"]], [], "Ordem de tratamento sugerida, não prazo ou aprovação automática. " + (m.delivery_note || ""));
  }
  if (r.topic === "audit") {
    const a = md.audit;
    if (!a) return result(a === null ? "Auditoria indisponível para o seu perfil ou nesta publicação." : "Auditoria indisponível. Recarregue a base para consultar os achados.", [], [], [], [], "", true);
    source += ` | Auditoria: ${a.checked_at} | ${a.coverage}` + (a.warning ? " | " + a.warning : "");
    const rows = a.findings.filter((f) => (!disc || f.discipline === disc) && (!r.state || f.severity === r.state)).map(auditValues);
    return result(`Auditoria • ${scope} • ${r.state || "Todas as criticidades"}: ${rows.length.toLocaleString("pt-BR")} achado(s).`, rows, AH, group(rows, 0), group(rows, 0), "Abra os achados para verificar as evidências e ações recomendadas.");
  }
  if (r.topic === "sigem") {
    source += " | " + (m.delivery_note || "");
    if (!m.sigem_available) return result("Consulta Geral SIGEM indisponível ou sem correspondências confirmadas. Os estados de envio não podem ser determinados.", [], [], [], [], "", true);
    const rows = m.deliveries.filter((d) => ok(d.record) && (!r.state || d.state === r.state)).map(deliveryValues);
    const g = group(rows, 5);
    return result(`Envio SIGEM • ${scope} • ${r.state || "Todos"}: ${rows.length} documento(s).`, rows, DELIVERY_HEAD, g.length ? g : [[r.state || "Documentos", 0]], g,
      "Consulta importada, não ao vivo. A classificação não autoriza envio. " + (!md.send_safe ? "FILA BLOQUEADA: resolver os alertas de origem." : "Conferir atualização e abrangência antes de agir."));
  }
  if (r.topic === "pending") {
    const rows = m.pending.filter((p) => !disc || p.discipline === disc).map(pendValues);
    return result(`Pendências • ${scope}: ${rows.length} ocorrência(s), incluindo alertas técnicos.`, rows, PH, [["Pendências", rows.length]], group(rows, 0), "Verifique as evidências e a origem de cada pendência; ocorrências não equivalem necessariamente a documentos únicos.");
  }
  if (r.topic === "lookup") {
    const rows = md.records.filter((x) => ok(x) && (r.key === "grd" ? keyGrd(R.grd(x)) === keyGrd(r.term) : r.key === "tag" ? tagKey(x.tag) === tagKey(r.term) : fold(R.tax(x)) === r.term || fold(R.base(x)) === r.term))
      .map((x) => row(x, x.per_grd + (x.conflict ? " | CONFLITO" : "")));
    return result(`${r.key.toUpperCase()} ${r.term.toUpperCase()} • ${scope}: ${rows.length} ocorrência(s) históricas.`, rows, HEAD, [["Ocorrências", rows.length]], group(rows, 5));
  }
  if (r.topic === "grds") {
    const per = new Map();
    for (const x of md.records) {
      if (!ok(x)) continue;
      const g = keyGrd(R.grd(x)); if (!g) continue;
      const k = R.disc(x) || "Não informada";
      if (!per.has(k)) per.set(k, { grds: new Set(), docs: new Set(), records: 0 });
      const d = per.get(k); d.grds.add(g); d.docs.add(fold(R.tax(x))); d.records++;
    }
    const order = (a, b) => (isDigit(a) && isDigit(b) ? Number(a) - Number(b) : isDigit(a) ? -1 : isDigit(b) ? 1 : a < b ? -1 : 1);
    // Primeira/última: só números de GRD (um nome fora do padrão na pasta não é "a última GRD").
    const numericas = (xs) => { const ns = [...xs].sort(order), d = ns.filter(isDigit); return d.length ? d : ns; };
    const rows = [...per.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([n, d]) => { const ns = numericas(d.grds); return [n, d.grds.size, z5(ns[0]), z5(ns[ns.length - 1]), d.docs.size, d.records]; });
    const total = new Set([...per.values()].flatMap((d) => [...d.grds]));
    const lastG = total.size ? numericas(total).pop() : "—";
    return result(`GRDs emitidas • ${scope}: ${total.size} GRD(s) distintas na base consolidada.`, rows, ["Disciplina", "GRDs distintas", "Primeira GRD", "Última GRD", "Documentos", "Registros"],
      [["GRDs distintas", total.size], ["Última GRD", z5(lastG)], ["Documentos", new Set([...per.values()].flatMap((d) => [...d.docs])).size], ["Registros", [...per.values()].reduce((a, d) => a + d.records, 0)]],
      rows.map(([n, k]) => [n, k]), "Contagem pelas GRDs presentes na base consolidada. Para o conteúdo de uma GRD, pergunte: Consultar GRD 123.");
  }
  if (r.topic === "summary") {
    const counts = disc ? (m.status_by_folder || {})[disc] || {} : m.status_counts || {};
    const total = Object.values(counts).reduce((a, b) => a + b, 0), ap = counts.APROVADO || 0;
    return result(`Situação atual por documento • ${scope}.`, STATUS.filter((k) => counts[k]).map((k) => [k, counts[k]]), ["Situação", "Quantidade"],
      [["TOTAL", total], ...STATUS.map((k) => [k, counts[k] || 0]), ["Aprovação", pctBr(ap, total)]], STATUS.map((k) => [k, counts[k] || 0]),
      "A aprovação é calculada sobre documentos únicos, segundo a última GRD e os critérios de integridade vigentes.");
  }
  if (r.topic === "comparison") {
    const groups = [ELE, INS].filter((d) => !disc || d === disc).map((d) => [d, (m.status_by_folder || {})[d] || {}]);
    const rows = groups.flatMap(([d, c]) => STATUS.filter((k) => !r.state || k === r.state).map((k) => [d, k, c[k] || 0]));
    const bars = groups.map(([d, c]) => [d, c[r.state || "APROVADO"] || 0, Object.values(c).reduce((a, b) => a + b, 0)]);
    return result("Comparação por disciplina • " + (r.state || "aprovação na última GRD") + ".", rows, ["Disciplina", "Situação", "Quantidade"], [], bars, "Cada percentual utiliza como denominador o total de documentos da própria disciplina.");
  }
  if (r.topic === "documents") {
    const rows = [];
    for (const [, [st, rs]] of md.current) {
      const ds = new Set(rs.map(R.disc));
      if (disc && !(ds.size === 1 && ds.has(disc))) continue;
      const bucket = STATUS.slice(0, 3).includes(st) ? st : "REVISAR";
      if (r.state === NAO_APROVADO ? bucket === "APROVADO" : r.state && bucket !== r.state) continue;
      rows.push(row(rs[0], st));
    }
    return result(`Documentos únicos na última GRD • ${scope} • ${r.state || "Todos"}: ${rows.length} documento(s).`, rows, HEAD, [[r.state || "Documentos", rows.length]], r.state === NAO_APROVADO ? group(rows, 5) : group(rows, 4), "Para conflitos ou várias revisões na mesma GRD, consulte a rastreabilidade antes de agir.");
  }
  if (r.topic === "nf") {
    const alvo = String(r.term).replace(/\D/g, "").replace(/^0+/, "");
    const cur = atualPorRegistro(md);
    const sel = md.records.filter((x) => ok(x) && nfRec(md, x).replace(/^0+/, "") === alvo)
      .sort((a, b) => Number(keyGrd(R.grd(a))) - Number(keyGrd(R.grd(b))) || (R.tax(a) < R.tax(b) ? -1 : 1));
    const rows = sel.map((x) => [z5(keyGrd(R.grd(x))), nfRec(md, x), R.tax(x), norm(x.raw[1]), x.tag, R.disc(x), x.per_grd, cur.get(x) || "HISTÓRICO (há GRD mais nova)", norm(x.raw[5]), String(R.path(x))]);
    const grds = [...new Set(rows.map((x) => x[0]))], st = mostCommon(counter(sel.map((x) => x.per_grd)));
    if (!sel.length) return { ...result(`Não encontrei a NF ${alvo} no nome das pastas das GRDs${disc ? " de " + scope : ""}.`, [], [], [], [], "A nota fiscal vem do nome da pasta da GRD (ex.: “GRD 00357 - NF 49111”). Pastas sem NF no nome não entram.", true), actions: [["Ver as notas fiscais", "Notas fiscais"]] };
    return result(`A NF ${alvo} tem ${fmtN(sel.length)} documento(s) em ${grds.length} GRD(s) (${lista(grds.slice(0, 6))}${grds.length > 6 ? "…" : ""}): ${lista(st.map(([k, n]) => `${fmtN(n)} ${(STATE_WORD[k] || k.toLowerCase())}`))} naquela GRD.`,
      rows, ["GRD", "Nota fiscal", "Taxonomia", "REV", "TAG", "Disciplina", "Status desta GRD", "Situação atual", "Comentário GRD", "Arquivo original"],
      [["Documentos", sel.length], ["GRDs", grds.length], ...st.map(([k, n]) => [k, n])], st,
      "A NF vem do nome da pasta da GRD. “Situação atual” considera a última GRD de cada documento (pode ser outra GRD, sem NF).");
  }
  if (r.topic === "novidades") {
    const mu = md.mudancas, quando = rotuloPeriodo(r.term);
    if (!mu) return result(mu === null ? `Não consegui comparar as publicações para ver o que mudou ${quando}: precisa da área Rastreabilidade e de conexão com a nuvem.`
      : `Não tenho as publicações anteriores para ver o que mudou ${quando}.`, [], [], [], [], "A base não guarda a data de cada relatório; o que mudou num período sai da comparação entre publicações da base.", true);
    const quer = (x) => x.tipo !== "Saiu da base" && (r.state === NAO_APROVADO ? bucket(x.para) !== "APROVADO" : bucket(x.para) === r.state);
    const itens = mu.itens.filter((x) => (!disc || x.pasta === disc) && (!r.state || quer(x)));
    const ORDEM = ["Novo na base", "Mudou de status", "Nova GRD, mesmo status", "Saiu da base"];
    const rows = [...itens].sort((a, b) => ORDEM.indexOf(a.tipo) - ORDEM.indexOf(b.tipo) || (a.grdPara < b.grdPara ? 1 : -1))
      .map((x) => [x.tipo, x.tag, x.tax, x.rev, DISC_NAME[x.pasta] || x.disc, x.de || "—", x.para || "—", x.grdDe || "—", x.grdPara || "—", x.comentario]);
    const n = (t) => itens.filter((x) => x.tipo === t).length;
    const comp = `a base de ${fmtData(mu.ate)} com a de ${fmtData(mu.desde)}`;
    const onde = disc ? " em " + scope : "";
    let txt;
    const UM = { APROVADO: "aprovado", REPROVADO: "reprovado", "EM ANÁLISE": "em análise", REVISAR: "a revisar", [NAO_APROVADO]: "sem aprovação" };
    if (!itens.length) txt = `${r.state ? "Nenhum documento ficou " + (UM[r.state] || STATE_WORD[r.state]) : "Nada entrou nem mudou"}${onde} ${quando} (comparei ${comp}).`;
    else {
      const novos = itens.filter((x) => x.tipo === "Novo na base"), mud = itens.filter((x) => x.tipo === "Mudou de status");
      const partes = [];
      if (novos.length) partes.push(`${fmtN(novos.length)} documento(s) novo(s) na base`);
      if (mud.length) partes.push(`${fmtN(mud.length)} mudaram de status (${lista(mostCommon(counter(mud.map((x) => bucket(x.para)))).map(([k, c]) => `${fmtN(c)} para ${k.toLowerCase()}`))})`);
      if (n("Nova GRD, mesmo status")) partes.push(`${fmtN(n("Nova GRD, mesmo status"))} entraram numa GRD nova com o mesmo status`);
      if (n("Saiu da base")) partes.push(`${fmtN(n("Saiu da base"))} saíram da base`);
      const grds = [...new Set(itens.filter((x) => x.tipo !== "Saiu da base").flatMap((x) => String(x.grdPara).split(", ")).filter((g) => g && g !== "—"))].sort();
      txt = `${cap(quando)}${onde}${r.state ? `, ${fmtN(itens.length)} documento(s) ficaram ${STATE_WORD[r.state]}` : ""}: ${lista(partes)}.${grds.length ? ` GRD(s) envolvida(s): ${grds.length > 8 ? grds.slice(0, 8).join(", ") + " e mais " + (grds.length - 8) : lista(grds)}.` : ""}`;
    }
    return { ...result(txt, rows, ["Mudança", "TAG", "Taxonomia", "REV", "Disciplina", "Antes", "Agora", "GRD antes", "GRD agora", "Comentário"],
      ORDEM.map((t) => [t, n(t)]).filter(([, c]) => c), ORDEM.map((t) => [t, n(t)]).filter(([, c]) => c),
      `A base não guarda a data de cada relatório: comparei ${comp}${mu.nota ? ". " + mu.nota : ""}.`), actions: [["Abrir Mudanças de status", "#ir:Rastreabilidade|Mudanças de status"]] };
  }
  if (r.topic === "nf_list") {
    const per = new Map();
    for (const x of md.records) {
      if (!ok(x)) continue;
      const nf = nfRec(md, x); if (!nf) continue;
      if (!per.has(nf)) per.set(nf, { grds: new Set(), discs: new Set(), n: 0, ap: 0, rp: 0 });
      const p = per.get(nf); p.grds.add(z5(keyGrd(R.grd(x)))); p.discs.add(DISC_NAME[R.disc(x)] || R.disc(x)); p.n++;
      if (x.per_grd === "APROVADO") p.ap++; else if (x.per_grd === "REPROVADO") p.rp++;
    }
    const ord = (a) => (a === NF_SEM ? Infinity : Number(a));
    const rows = [...per.entries()].sort((a, b) => ord(a[0]) - ord(b[0])).map(([nf, p]) => [nf, [...p.grds].sort().join(", "), [...p.discs].join(" | "), p.n, p.ap, p.rp, p.n - p.ap - p.rp]);
    if (!rows.length) return result(`Não encontrei nota fiscal no nome das pastas das GRDs${disc ? " de " + scope : ""}.`, [], [], [], [], "", true);
    const top = [...rows].sort((a, b) => b[3] - a[3])[0], total = rows.reduce((a, x) => a + x[3], 0);
    const nums = rows.filter((x) => x[0] !== NF_SEM).length;
    return { ...result(`Encontrei ${fmtN(nums)} nota(s) fiscal(is) no nome das pastas${disc ? " de " + scope : ""}, somando ${fmtN(total)} registro(s). A com mais documentos é a ${top[0] === NF_SEM ? "pasta “NF” sem número" : "NF " + top[0]} (${fmtN(top[3])}).`,
      rows, ["Nota fiscal", "GRDs", "Disciplina", "Documentos", "Aprovados (na GRD)", "Reprovados (na GRD)", "Outros"],
      [["Notas fiscais", nums], ["Registros com NF", total]], [...rows].sort((a, b) => b[3] - a[3]).slice(0, 12).map((x) => ["NF " + x[0], x[3]]),
      "A NF vem do nome da pasta da GRD (ex.: “GRD 00357 - NF 49111”). Para os itens de uma nota, pergunte: NF 49111."), actions: top[0] !== NF_SEM ? [[`Itens da NF ${top[0]}`, `NF ${top[0]}`]] : [] };
  }
  throw new Recusa("Consulta não suportada.");
}

// ---------------- análises profissionais (assistente_pro) ----------------
const distinct = (xs) => [...new Set(xs.map(norm).filter(Boolean))].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join(" | ");
const bucket = (st) => (["APROVADO", "REPROVADO", "EM ANÁLISE"].includes(st) ? st : "REVISAR");
function* scopeGroups(md, disc) { for (const [b, [st, rs]] of md.current) { const f = new Set(rs.map(R.disc)); if (disc && !(f.size === 1 && f.has(disc))) continue; yield [b, st, rs]; } }
function statusSgp(rs) { const s = new Set(rs.map(R.sgp)); if (s.size !== 1 || new Set(rs.map((x) => rk(x.raw))).size !== 1) return "REVISAR IDENTIDADE"; return [...s][0] || "Sem informação"; }
function evidenceSigem(md, rs) {
  const bases = new Set(rs.map((x) => rk(x.raw)));
  if (!md.m.sigem_available) return ["INDISPONÍVEL", "—", "—", "—"];
  if (bases.size !== 1 || rs.some((x) => x.conflict || R.state(x) !== "OK")) return ["REVISAR ORIGEM", "—", "—", "—"];
  const [b, rev] = [...bases][0].split("\u0000");
  const entry = md.exact.get(b + "\u0000" + rev), last = md.last.get(b);
  const exact = entry ? (statusValid(entry[2]) ? entry[2] : "STATUS VAZIO/INVÁLIDO") : !revKey(rev) ? "REV NÃO INFORMADA" : "REV NÃO LOCALIZADA";
  return [exact, entry ? entry[0] : "—", last ? last[1] || "—" : "—", last ? last[2] || "STATUS VAZIO" : "—"];
}
const ACTIONS = {
  "01 • Sanear base": "Resolver conflito de GRD, revisão, disciplina ou fonte antes de utilizar o registro.",
  "02 • Tratar reprovação": "Conferir comentário original e corrigir a não conformidade.",
  "03 • Tratar recusa SIGEM": "Conferir o status da revisão exata e a causa da recusa na fonte autorizada.",
  "04 • Fila bloqueada": "Resolver a integridade/publicação ou validar a abrangência da Consulta Geral.",
  "05 • Verificar SIGEM": "Revisar a consulta importada, documento e REV; consultar o sistema oficial.",
  "06 • Acompanhar análise": "Solicitar conclusão da conferência; não confundir análise com aprovação.",
  "07 • Conferir para envio": "Candidato consultivo; conferir no SIGEM ao vivo e confirmar autorização humana.",
  "08 • Monitorar postado": "Localizado na revisão exata da consulta importada; acompanhar sem reemitir automaticamente.",
};
const MATRIX_HEAD = ["Prioridade / ação", "TAG", "Taxonomia", "REV", "GRD", "Disciplina", "Situação", "Classificação SIGEM", "Controle de envio", "SIGEM • REV exata", "Linha SIGEM", "REV última SIGEM", "Status última linha SIGEM", "Status SGP", "Motivo / evidência", "Comentário GRD", "Arquivo original", "Linha de origem"];
function classify(md, b, st, rs, dmap) {
  const folders = new Set(rs.map(R.disc)), entry = dmap.get(b);
  let act;
  if (!["APROVADO", "REPROVADO", "EM ANÁLISE"].includes(st) || folders.size !== 1) act = "01 • Sanear base";
  else if (st === "REPROVADO") act = "02 • Tratar reprovação";
  else if (st === "EM ANÁLISE") act = "06 • Acompanhar análise";
  else if (!entry || !md.m.sigem_available) act = "05 • Verificar SIGEM";
  else if (entry.state === REFUSED) act = "03 • Tratar recusa SIGEM";
  else if (entry.state === WAIT && !entry.send_allowed) act = "04 • Fila bloqueada";
  else if (entry.state === WAIT && entry.send_allowed) act = "07 • Conferir para envio";
  else if (entry.state === SENT) act = "08 • Monitorar postado";
  else act = "05 • Verificar SIGEM";
  const [exact, line, lastRev, lastStatus] = evidenceSigem(md, rs);
  const sigemState = entry && md.m.sigem_available ? entry.state : !md.m.sigem_available ? "INDISPONÍVEL" : "NÃO APLICÁVEL";
  let rel = entry && folders.size === 1 && st === "APROVADO" ? release(entry) : "NÃO APLICÁVEL";
  if (entry && act.startsWith("01")) rel = "BLOQUEADO";
  const reason = (entry ? entry.reason + " | " : "") + ACTIONS[act];
  const sgp = act !== "01 • Sanear base" ? statusSgp(rs) : "REVISAR ORIGEM";
  return [act, distinct(rs.map((x) => x.tag)), b, distinct(rs.map((x) => x.raw[1])), distinct(rs.map(R.grd)), distinct(rs.map(R.disc)), st, sigemState, rel, exact, line, lastRev, lastStatus, sgp, reason, distinct(rs.map((x) => x.raw[5])), distinct(rs.map(R.path)), distinct(rs.map(R.line))];
}
function make(md, r, title, headers, rows, o = {}) {
  const m = md.m;
  let source = `Base publicada: ${m.consulta.loaded_at} | Última consolidação: ${m.last_run || "não identificada"}`;
  if (["executive", "matrix", "action_queue", "dossier"].includes(r.topic)) source += " | " + (m.delivery_note || "") + " | " + (sgpNote(md) || "SGP: fonte não configurada");
  if (o.extra) source += " | " + o.extra;
  let insights = o.insights || [];
  if (["errors", "missing", "scan_alerts", "conflicts"].some((k) => md.totals[k]) || md.publication_pending) insights = [["warning", "Integridade da base", "Há alertas de origem, conflitos ou publicação. Confira antes de decisões operacionais."], ...insights];
  return answer(md, r, title, headers, rows, { ...o, source, insights });
}
const chartCounts = (c) => { const v = [...c.entries()].sort((a, b) => b[1] - a[1] || (a[0] > b[0] ? 1 : -1)); return v.length > 12 ? [...v.slice(0, 11), ["Outras classes", v.slice(11).reduce((a, [, n]) => a + n, 0)]] : v; };

function pro(md, r) {
  const scope = DISC_NAME[r.discipline] || "Geral", suffix = r.discipline ? " de " + DISC_NAME[r.discipline] : "";
  const m = md.m;
  if (["executive", "matrix", "action_queue"].includes(r.topic)) {
    const dmap = new Map(m.deliveries.map((d) => [revisionKey(d.record.raw)[0], d]));
    let rows = [...scopeGroups(md, r.discipline)].map(([b, st, rs]) => classify(md, b, st, rs, dmap)).sort((a, b) => (a[0] + "\u0000" + a[1] + "\u0000" + a[2] < b[0] + "\u0000" + b[1] + "\u0000" + b[2] ? -1 : 1));
    if (r.topic !== "executive") {
      if (r.state) rows = rows.filter((x) => bucket(x[6]) === r.state);
      if (r.topic === "action_queue") rows = rows.filter((x) => !x[0].startsWith("08"));
      const counts = counter(rows.map((x) => x[0]));
      const needs = [...counts].filter(([k]) => /^(01|04|05)/.test(k)).reduce((a, [, n]) => a + n, 0);
      const cand = [...counts].filter(([k]) => k.startsWith("07")).reduce((a, [, n]) => a + n, 0);
      return make(md, r, `${PRO_TOPICS[r.topic]} • ${scope}: ${rows.length} documento(s).`, MATRIX_HEAD, rows, {
        metrics: [["Documentos", rows.length], ["Validar origem/SIGEM", needs], ["Candidatos a conferir", cand]], bars: chartCounts(counts),
        insights: [["info", "Escopo documental", "Uma linha por taxonomia sem revisão, segundo a última GRD; histórico no dossiê."], ["warning", "Ações consultivas", `${needs} item(ns) requerem validação de origem/SIGEM. ${cand} candidato(s) à conferência; não são autorização de postagem.`]],
        actions: [["Painel executivo", "Painel executivo" + suffix], ["Diagnóstico", "Diagnóstico da base"]],
        advice: "SGP é consultivo. SIGEM é consulta importada, não ao vivo; a REV da última linha pode diferir da REV exata.",
      });
    }
    const counts = counter(rows.map((x) => x[0])), stats = counter(rows.map((x) => bucket(x[6]))), total = rows.length;
    const ap = stats.get("APROVADO") || 0, pend = total - ap, rate = pctBr(ap, total);
    const alerts = ["errors", "missing", "scan_alerts"].reduce((a, k) => a + (md.totals[k] || 0), 0);
    const active = Object.keys(ACTIONS).filter((k) => counts.get(k) && !k.startsWith("08"));
    const insights = [["info", "Leitura executiva", `${ap} de ${total} documento(s) aprovados (${rate}); ${pend} ainda não aprovados. O escopo usa a pasta da última GRD.`],
      [alerts || md.publication_pending ? "warning" : "info", "Fontes e publicação", `${alerts} alerta(s) globais de leitura/ausência/varredura; publicação ` + (md.publication_pending ? "pendente." : "sem pendência indicada.")],
      [!m.sigem_available ? "warning" : "info", "Confiabilidade SIGEM", !m.sigem_available ? "Consulta indisponível; não interprete como zero postagens." : "Consulta importada disponível. Ausência da REV não prova ausência ao vivo."]];
    insights.push(active.length ? ["warning", "Próxima prioridade", `${active[0]} • ${counts.get(active[0])} documento(s). ${ACTIONS[active[0]]}`] : ["info", "Próxima prioridade", total ? "Não há itens na fila deste recorte." : "Não há documentos no recorte."]);
    return make(md, r, `Painel executivo da Qualidade • ${scope}`, ["Prioridade / ação", "Documentos", "% do escopo", "Próxima ação"], Object.keys(ACTIONS).map((k) => [k, counts.get(k) || 0, pctBr(counts.get(k) || 0, total), ACTIONS[k]]), {
      metrics: [["Documentos", total], ["Aprovação", rate], ["Não aprovados", pend], ["Em tratamento", active.reduce((a, k) => a + counts.get(k), 0)], ["Candidatos SIGEM", m.sigem_available ? counts.get("07 • Conferir para envio") || 0 : "Indisponível"], ["Alertas globais", alerts]],
      bars: chartCounts(counts), insights, actions: [["Abrir fila", "Fila de tratamento" + suffix], ["Cruzar fontes", "Mapa documental" + suffix], ["Evolução", "Evolução últimos 30 dias" + suffix]],
      advice: "Ordenação por regra de negócio, não prazo previsto, criticidade técnica automática ou autorização de envio.",
    });
  }
  if (r.topic === "dossier") {
    const match = (x) => (r.key === "tag" ? tagKey(x.tag) === tagKey(r.term) : r.key === "grd" ? keyGrd(R.grd(x)) === keyGrd(r.term) : fold(R.tax(x)) === r.term || fold(R.base(x)) === r.term);
    // GRD com situação ("quais estão reprovadas na GRD 12"): só as conferências daquela GRD com esse status.
    const naSituacao = (x) => !r.state || (r.state === NAO_APROVADO ? x.per_grd !== "APROVADO" : bucket(x.per_grd) === r.state);
    const chosen = md.records.filter((x) => (!r.discipline || R.disc(x) === r.discipline) && match(x) && naSituacao(x));
    const current = new Map(); for (const [, [st, rs]] of md.current) for (const x of rs) current.set(x, st);
    const sortKey = (x) => { const g = keyGrd(R.grd(x)); return [revisionKey(x.raw)[0], isDigit(g) ? 0 : 1, isDigit(g) ? Number(g) : 0, norm(x.raw[1]), String(R.path(x)), norm(R.line(x))]; };
    const cmp = (a, b) => { const A = sortKey(a), B = sortKey(b); for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return A[i] < B[i] ? -1 : 1; return 0; };
    const rows = [], states = new Map();
    for (const x of [...chosen].sort(cmp)) {
      const [exact, line, lastRev, lastStatus] = evidenceSigem(md, [x]);
      const position = current.has(x) ? "ATUAL" : "HISTÓRICO";
      let st = current.get(x) ?? x.per_grd;
      if (x.conflict || R.state(x) !== "OK") st = "REVISAR • " + (x.conflict ? "CONFLITO" : R.state(x));
      states.set(position, (states.get(position) || 0) + 1);
      rows.push([position, x.tag, R.tax(x), norm(x.raw[1]), norm(R.grd(x)), nfRec(md, x), R.disc(x), st, x.per_grd, exact, line, lastRev, lastStatus, R.sgp(x), norm(x.raw[5]), String(R.path(x)), R.line(x)]);
    }
    const docs = new Set(chosen.map((x) => revisionKey(x.raw)[0])).size, grds = new Set(chosen.map((x) => keyGrd(R.grd(x)))).size;
    const insights = [["info", "Identidade e ordem", `${docs} taxonomia(s) lógica(s). Ordem por número da GRD; não é uma data de emissão. ATUAL refere-se à última GRD global da taxonomia.`]];
    if (r.key === "tag" && docs > 1) insights.push(["warning", "TAG com múltiplos documentos", "A TAG normalizada corresponde a várias taxonomias. Não trate como um único relatório."]);
    if (!rows.length) insights.push(["warning", "Identificador não localizado", "Nenhuma ocorrência no recorte atual. Confira o código e a abrangência das fontes."]);
    return make(md, r, `Dossiê ${r.key.toUpperCase()} ${r.term.toUpperCase()} • ${rows.length} ocorrência(s) em ${grds} GRD(s)`,
      ["Posição", "TAG", "Taxonomia", "REV", "GRD", "Nota fiscal", "Disciplina", "Situação", "Status desta GRD", "SIGEM • REV exata", "Linha SIGEM", "REV última SIGEM", "Status última linha SIGEM", "Status SGP", "Comentário GRD", "Arquivo original", "Linha de origem"], rows, {
        metrics: [["Taxonomias", docs], ["GRDs", grds], ["Ocorrências", rows.length], ["Registros atuais", states.get("ATUAL") || 0]], bars: [...states.entries()], insights,
        actions: [["Mapa documental", "Mapa documental" + suffix], ["Reprovações repetidas", "Reprovações repetidas" + suffix]],
        advice: "Status de revisão no SIGEM e SGP vêm das fontes importadas atuais, não de uma consulta feita na data da GRD. Conflitos permanecem visíveis.",
      });
  }
  if (r.topic === "recurrence") {
    const per = new Map();
    for (const x of md.records) { const k = revisionKey(x.raw)[0] + "\u0000" + keyGrd(R.grd(x)); if (!per.has(k)) per.set(k, []); per.get(k).push(x); }
    const by = new Map(); let excluded = 0;
    for (const [k, rs] of per) {
      const [b, g] = k.split("\u0000");
      if (!isDigit(g) || rs.some((x) => x.conflict || R.state(x) !== "OK") || new Set(rs.map((x) => rk(x.raw))).size !== 1 || new Set(rs.map((x) => x.per_grd)).size !== 1 || new Set(rs.map(R.disc)).size !== 1) { excluded++; continue; }
      if (rs[0].per_grd === "REPROVADO") { if (!by.has(b)) by.set(b, []); by.get(b).push([Number(g), R.disc(rs[0])]); }
    }
    const rows = [];
    for (const [b, st, rs] of scopeGroups(md, r.discipline)) {
      let e = [...(by.get(b) || [])].sort((x, y) => x[0] - y[0]);
      if (r.discipline) e = e.filter((x) => x[1] === r.discipline);
      if (e.length < 2) continue;
      rows.push([distinct(rs.map((x) => x.tag)), b, distinct(rs.map(R.disc)), e.length, e.map((x) => String(x[0]).padStart(5, "0")).join(", "), st, distinct(rs.map(R.grd)), distinct(rs.map((x) => x.raw[5])), distinct(rs.map(R.path))]);
    }
    rows.sort((a, b) => b[3] - a[3] || (a[1] < b[1] ? -1 : 1));
    return make(md, r, `Reprovações repetidas • ${scope}: ${rows.length} taxonomia(s).`, ["TAG", "Taxonomia", "Disciplina", "GRDs reprovadas", "Lista de GRDs reprovadas", "Situação atual", "Última GRD", "Comentário atual", "Arquivo original"], rows, {
      metrics: [["Taxonomias reincidentes", rows.length], ["GRDs reprovadas", rows.reduce((a, x) => a + x[3], 0)], ["Grupos ambíguos excluídos (global)", excluded]],
      insights: [["info", "Critério de reincidência", "Duas ou mais GRDs numéricas distintas com reprovação confirmada; não se presume retrabalho, prazo ou causa."]],
      actions: [["Fila de tratamento", "Fila de tratamento" + suffix], ["Comentários atuais", "Comentários de reprovação" + suffix]],
      advice: "Uma taxonomia já aprovada pode aparecer por histórico de reprovações. O comentário mostrado é da GRD atual.",
    });
  }
  if (r.topic === "evolution") {
    const h = md.history;
    if (!h) return make(md, r, "Histórico indisponível para este período.", [], [], { unavailable: true, advice: "Carregue os indicadores históricos. Nenhum ponto é fabricado." });
    const hoje = new Date(); const today = new Date(hoje.getTime() - hoje.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    const floor = new Date(Date.parse(today) - (Number(r.term) - 1) * 864e5).toISOString().slice(0, 10);
    const obs = h.observations.filter((o) => floor <= o.day && o.day <= today);
    if (!obs.length) return make(md, r, "Sem observações reais no período.", [], [], { unavailable: true, advice: "Recarregue a base em datas distintas para obter observações." });
    const key = r.discipline || "Geral";
    const rows = obs.map((o) => { const c = o.scopes[key]; return [o.day, o.base_time, o.reliable ? "CONFIÁVEL" : "ATENÇÃO", c.total, c.approved, c.denied, c.analysis, c.review, c.total ? (100 * c.approved / c.total).toFixed(1) + "%" : "—", c.sent, c.wait, c.refused, o.note]; });
    const dayOf = (v) => String(v || "").slice(0, 10);
    const cutoff = [h.restoration_day || "", ...obs.filter((o) => !o.reliable).map((o) => o.day), ...h.executions.filter((e) => e.problem_runs && e.day <= today).map((e) => e.day)].sort().pop();
    const valid = obs.filter((o) => o.reliable && o.day > cutoff && dayOf(o.base_time) > cutoff);
    const uniq = new Map(); for (const o of valid) if (o.base_run) uniq.set(o.base_run, o);
    const points = [...uniq.values()].sort((a, b) => (a.base_time < b.base_time ? -1 : 1));
    let delta = "Indisponível", desc = "São necessárias pelo menos duas consolidações confiáveis distintas no recorte, sem atravessar alertas ou restaurações.";
    if (points.length >= 2) {
      const first = points[0], lastP = points[points.length - 1], a = first.scopes[key], b = lastP.scopes[key];
      if (new Set(points.map((x) => dayOf(x.base_time))).size >= 2) { const d = b.approved - a.approved; delta = (d >= 0 ? "+" : "") + d; }
      if (delta !== "Indisponível") desc = `Entre ${first.day} e ${lastP.day}: saldo líquido de aprovados ${delta}; total ${a.total} → ${b.total}. Mudanças de escopo podem explicar a diferença; não é produtividade individual.`;
    }
    return make(md, r, `Evolução observada • ${scope} • últimos ${r.term} dias`, ["Observação", "Base confirmada", "Qualidade", "Total", "Aprovadas", "Reprovadas", "Em análise", "Revisar", "Aprovação", "Postadas", "Aguardando envio", "Recusadas", "Nota"], rows, {
      metrics: [["Datas observadas", rows.length], ["Consolidações confiáveis", points.length], ["Saldo líquido aprovados", delta]], insights: [["info", "Comparação temporal", desc]],
      actions: [["Painel executivo", "Painel executivo" + suffix], ["Diagnóstico da base", "Diagnóstico da base"]],
      advice: "Uma observação por dia; valores SIGEM indisponíveis aparecem em branco. Não estima prazo automaticamente.", extra: "Histórico diário de indicadores • " + h.recorded_at,
    });
  }
  if (r.topic === "my_work" || r.topic === "team_work") {
    const data = md.work;
    if (!data) return make(md, r, "Planejamento central não disponível.", [], [], { unavailable: true, advice: "Sem a área Planejamento ou sem cópia do quadro enviada pelo notebook." });
    const items = data.items.filter((i) => (!r.discipline || i.discipline === r.discipline) && (r.topic !== "my_work" || i.owner === md.user));
    const opened = items.filter((i) => i.status !== "Concluída"), today = data.today;
    const late = opened.filter((i) => i.due && i.due < today), lateIds = new Set(late.map((i) => i.id));
    const counts = counter(opened.map((i) => i.owner)), lateC = counter(late.map((i) => i.owner)), closedC = counter(items.filter((i) => i.status === "Concluída").map((i) => i.owner));
    let rows, headers;
    if (r.topic === "my_work") {
      rows = [...opened].sort((a, b) => ((a.due || "9999") + String(a.id).padStart(9, "0") < (b.due || "9999") + String(b.id).padStart(9, "0") ? -1 : 1)).map((i) => [i.id, i.title, i.tag, i.discipline, i.priority, i.due, i.status, lateIds.has(i.id) ? "VENCIDA" : "EM ABERTO", i.owner]);
      headers = ["ID", "Atividade", "TAG", "Disciplina", "Prioridade", "Prazo", "Status", "Prazo / situação", "Responsável"];
    } else {
      rows = [...new Set([...counts.keys(), ...closedC.keys()])].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || (a < b ? -1 : 1)).map((o) => [o, counts.get(o) || 0, lateC.get(o) || 0, closedC.get(o) || 0]);
      headers = ["Responsável", "Em aberto", "Vencidas", "Concluídas"];
    }
    return make(md, r, `${PRO_TOPICS[r.topic]} • ${scope}`, headers, rows, {
      metrics: [["Em aberto", opened.length], ["Vencidas", late.length], ["Concluídas", items.filter((i) => i.status === "Concluída").length]], bars: chartCounts(counter(opened.map((i) => i.status))),
      insights: [[late.length ? "warning" : "info", "Prazos", `${late.length} atividade(s) aberta(s) com vencimento anterior a ${today}. Não equivale a falha de inspeção.`]],
      actions: [["Painel executivo", "Painel executivo" + suffix]], advice: "Quadro central de planejamento, sem alterar tarefas ou notificações.", extra: "Planejamento central • " + today,
    });
  }
  throw new Recusa("Análise profissional não suportada.");
}

// ---------------- camada de conversa: frases diretas, TAG em qualquer formato, NF e respostas prontas ----------------
const fmtN = (v) => (typeof v === "number" ? v.toLocaleString("pt-BR") : String(v));
const lista = (xs) => (xs.length <= 1 ? xs.join("") : xs.slice(0, -1).join(", ") + " e " + xs[xs.length - 1]);
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const corta = (s, n) => { s = norm(s).replace(/\s+/g, " ").replace(/^["“”']+|["“”']+$/g, "").trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s; };
const fmtData = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? norm(v) || "—" : new Date(t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }); };
function rotuloPeriodo(t) { return t === "hoje" || t === "ontem" || t === "desde ontem" ? t : `nos últimos ${t} dias`; }
const somaObj = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const fonteBase = (md) => `Base publicada: ${md.m.consulta.loaded_at}` + (md.m.last_run ? ` | Última consolidação: ${md.m.last_run}` : "");

// Nota fiscal: a mesma regra das telas do site (nome da pasta mais próxima da planilha que cita NF).
const RE_NF = /(?<![A-Za-z0-9])NF(?![A-Za-z])\s*[-–:.]?\s*(\d[\d.]*\d|\d)?/i;
const NF_SEM = "Sem número";
const nfCache = new Map();
function nfDoCaminho(md, c) {
  c = String(c ?? "");
  if (!c) return "";
  if (nfCache.has(c)) return nfCache.get(c);
  const raiz = String(md.m.consulta.root ?? "").replace(/[\\/]+$/, "");
  const rel = raiz && c.toLowerCase().startsWith(raiz.toLowerCase() + "\\") ? c.slice(raiz.length + 1) : c;
  let nf = "";
  for (const p of rel.split(/[\\/]/).filter(Boolean).slice(0, -1).reverse()) {
    const m = RE_NF.exec(p);
    if (m) { nf = m[1] ? m[1].replace(/\./g, "") : NF_SEM; break; }
  }
  nfCache.set(c, nf);
  return nf;
}
const nfRec = (md, x) => nfDoCaminho(md, R.path(x));
const ATUAIS = new WeakMap();
function atualPorRegistro(md) {
  let m = ATUAIS.get(md.records);
  if (!m) { m = new Map(); for (const [, [st, rs]] of md.current) for (const x of rs) m.set(x, st); ATUAIS.set(md.records, m); }
  return m;
}

// TAGs da base em qualquer formato: "mce 19 0002", "MCE190002" e "mce-19-0002" viram "TAG MCE-19-0002".
const TAGS = new WeakMap();
function indiceTags(md) {
  let ix = TAGS.get(md.records);
  if (!ix) { ix = new Map(); for (const x of md.records) { const k = tagKey(x.tag); if (k && !ix.has(k)) ix.set(k, norm(x.tag)); } TAGS.set(md.records, ix); }
  return ix;
}
const pontaLimpa = (t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
// Taxonomia digitada, às vezes com espaços no lugar dos pontos ("c1n_rnest_u12_6 17 33 1_ins_rifmi_ast-120033"):
// vira "taxonomia C1N_RNEST_U12_6.17.33.1_INS_RIFMI_AST-120033" quando existe na base; se não, a TAG do fim dela.
const TAXS = new WeakMap();
const taxKey = (t) => fold(String(t || "")).replace(/[^a-z0-9]/g, "");
function indiceTax(md) {
  let ix = TAXS.get(md.records);
  if (!ix) { ix = new Map(); for (const x of md.records) for (const t of [x.raw[0], x.raw[6]]) { const k = taxKey(t); if (k && !ix.has(k)) ix.set(k, norm(t)); } TAXS.set(md.records, ix); }
  return ix;
}
function marcarTaxonomia(toks, md) {
  const j = toks.findIndex((t) => /[a-z0-9]_[a-z0-9]/i.test(t));
  if (j < 0) return null;
  let f = j;
  while (f + 1 < toks.length && (/_/.test(toks[f + 1]) || /^\d+(?:[.,]\d+)*$/.test(toks[f + 1]))) f++;
  while (f > j && !/_/.test(toks[f])) f--;   // não engole números soltos depois da taxonomia
  const pedaco = toks.slice(j, f + 1).map(pontaLimpa).join(" ");
  const tax = indiceTax(md).get(taxKey(pedaco));
  const antes = j ? fold(pontaLimpa(toks[j - 1])) : "";
  if (tax) return [...toks.slice(0, j), ...(antes === "taxonomia" ? [] : ["taxonomia"]), tax, ...toks.slice(f + 1)];
  if (antes === "taxonomia") return null;
  const seg = pontaLimpa(toks[f].split("_").pop()), tag = indiceTags(md).get(tagKey(seg));
  return tag ? [...toks.slice(0, j), "TAG", tag, ...toks.slice(f + 1)] : null;
}
export function marcarTags(question, md) {
  const ixT = (() => { try { return marcarTaxonomia(String(question).split(/\s+/).filter(Boolean), md); } catch { return null; } })();
  if (ixT) return ixT.join(" ");
  const ix = indiceTags(md), toks = String(question).split(/\s+/).filter(Boolean), out = [];
  let mudou = false;
  for (let i = 0; i < toks.length;) {
    let achou = null;
    for (let n = Math.min(4, toks.length - i); n >= 1 && !achou; n--) {
      const partes = toks.slice(i, i + n).map(pontaLimpa);
      if (partes.some((p) => !p)) continue;
      const k = tagKey(partes.join(""));
      if (k.length >= 4 && /\d/.test(k) && /\p{L}/u.test(k) && ix.has(k)) achou = [n, ix.get(k)];
    }
    if (!achou) { out.push(toks[i]); i++; continue; }
    const antes = out.length ? fold(pontaLimpa(out[out.length - 1])) : "";
    if (["taxonomia", "grd", "nf"].includes(antes)) { out.push(...toks.slice(i, i + achou[0])); i += achou[0]; continue; }
    out.push((antes === "tag" ? "" : "TAG ") + achou[1]);
    mudou = true; i += achou[0];
  }
  return mudou ? out.join(" ") : question;
}
function tagsParecidas(md, termo, max = 3) {
  const k = tagKey(termo);
  if (k.length < 4 || !/\d/.test(k)) return [];
  const out = [];
  for (const [kk, t] of indiceTags(md)) if (kk !== k && kk.includes(k)) { out.push(t); if (out.length >= max) break; }
  return out;
}
function parecidasNaPergunta(md, q) {
  const toks = fold(q).split(/\s+/).map(pontaLimpa).filter(Boolean), out = [];
  toks.forEach((t, i) => { if (t.length >= 4 && /\d/.test(t) && !["grd", "nf", "nota", "fiscal"].includes(toks[i - 1])) for (const s of tagsParecidas(md, t)) if (!out.includes(s)) out.push(s); });
  return out.slice(0, 3);
}

// Frase que responde a pergunta em português (vai no lugar do título da resposta).
const ROT_SIGEM = { [SENT]: "postados", [WAIT]: "aguardando envio", [REFUSED]: "recusados", [UNKNOWN]: "a verificar" };
// Variação desde a última observação diária dos Indicadores (dia anterior a hoje, até 10 dias atrás): " (+12 desde 16/12)".
// Só quem tem a área Indicadores recebe md.history; sem observação recente, não mostra nada (nenhum número é inventado).
const CHAVE_OBS = { APROVADO: "approved", REPROVADO: "denied", "EM ANÁLISE": "analysis", REVISAR: "review", [WAIT]: "wait", [SENT]: "sent", [REFUSED]: "refused", total: "total" };
function obsAnterior(md) {
  const h = md.history;
  if (!h || !Array.isArray(h.observations)) return null;
  const agora = new Date(), hoje = new Date(agora.getTime() - agora.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const limite = new Date(Date.parse(hoje) - 10 * 864e5).toISOString().slice(0, 10);
  return h.observations.filter((o) => o.day < hoje && o.day >= limite && o.scopes).sort((a, b) => (a.day < b.day ? -1 : 1)).pop() || null;
}
function variacao(md, d, estado, agora) {
  const o = obsAnterior(md), k = CHAVE_OBS[estado];
  const c = o && k ? o.scopes[d || "Geral"] : null;
  if (!c || typeof c[k] !== "number") return "";
  const dif = agora - c[k], dia = `${o.day.slice(8, 10)}/${o.day.slice(5, 7)}`;
  return dif ? ` (${dif > 0 ? "+" : "−"}${fmtN(Math.abs(dif))} desde ${dia})` : ` (igual a ${dia})`;
}
function frase(md, r, a) {
  const m = md.m, d = r.discipline, em = d ? `em ${DISC_NAME[d]}` : "na base (Elétrica e Instrumentação)", N = a.rows.length;
  const vr = (estado, n) => { try { return variacao(md, d, estado, n); } catch { return ""; } };
  const contagem = (pares) => lista(pares.map(([k, n]) => `${fmtN(n)} ${STATE_WORD[k] || String(k).toLowerCase()}`));
  switch (r.topic) {
    case "summary": {
      const c = d ? (m.status_by_folder || {})[d] || {} : m.status_counts || {};
      const tot = somaObj(c), ap = c.APROVADO || 0, partes = [`${fmtN(ap)} aprovados (${pctBr(ap, tot)}${vr("APROVADO", ap).replace(" (", "; ").replace(/\)$/, "")})`];
      for (const [k, w] of [["REPROVADO", "reprovados"], ["EM ANÁLISE", "em análise"], ["REVISAR", "a revisar"]]) if (c[k]) partes.push(`${fmtN(c[k])} ${w}${k === "REPROVADO" ? vr(k, c[k]) : ""}`);
      return `${d ? DISC_NAME[d] + " tem" : "A base tem"} ${fmtN(tot)} documentos${vr("total", tot)}: ${lista(partes)}.`;
    }
    case "documents":
      if (r.state === NAO_APROVADO) return `${fmtN(N)} documento(s) ${em} ainda não estão aprovados: ${contagem(mostCommon(counter(a.rows.map((x) => bucket(x[5])))))}.`;
      return `Há ${fmtN(N)} documento(s)${r.state ? " " + STATE_WORD[r.state] : ""} ${em}${vr(r.state || "total", N)}, pela última GRD de cada um.`;
    case "comparison": {
      const k = r.state || "APROVADO";
      const ps = [ELE, INS].filter((x) => !d || x === d).map((x) => { const c = (m.status_by_folder || {})[x] || {}, t = somaObj(c), v = c[k] || 0; return `${DISC_NAME[x]} tem ${fmtN(v)} de ${fmtN(t)} (${pctBr(v, t)})`; });
      return `${cap(STATE_WORD[k])} por disciplina: ${lista(ps)}.`;
    }
    case "sigem": {
      if (!r.state) return `Situação no SIGEM ${em} (consulta importada): ${lista(mostCommon(counter(a.rows.map((x) => x[5]))).map(([k, n]) => `${fmtN(n)} ${ROT_SIGEM[k] || String(k).toLowerCase()}`))}.`;
      const verbo = { [WAIT]: "estão aguardando envio ao SIGEM", [SENT]: "já estão postados no SIGEM (REV exata na consulta importada)", [REFUSED]: "foram recusados no SIGEM", [UNKNOWN]: "precisam ser verificados no SIGEM" };
      let s = `${fmtN(N)} documento(s) ${em} ${verbo[r.state] || "com estado " + r.state}${vr(r.state, N)}.`;
      if (r.state === WAIT && N) {
        const cand = a.rows.filter((x) => x[9] === "CANDIDATO • CONFERIR").length;
        s += cand === N ? " Todos estão liberados para conferência antes do envio." : !cand ? " Nenhum está liberado para conferência agora." : ` ${fmtN(cand)} estão liberados para conferência e ${fmtN(N - cand)} estão bloqueados.`;
        if (!md.send_safe) {
          const t = md.totals, motivos = [];
          if (t.errors) motivos.push(`${fmtN(t.errors)} erro(s) de leitura`);
          if (t.missing) motivos.push(`${fmtN(t.missing)} planilha(s) ausente(s)`);
          if (t.scan_alerts) motivos.push(`${fmtN(t.scan_alerts)} alerta(s) de varredura`);
          if (md.publication_pending) motivos.push("publicação pendente");
          if (!m.sigem_available) motivos.push("consulta SIGEM indisponível");
          s += ` A fila fica bloqueada enquanto a base tiver alertas de origem${motivos.length ? ": hoje, " + lista(motivos) : ""}.`;
        }
      }
      return s;
    }
    case "pending": return `Há ${fmtN(N)} pendência(s) ${em}. As mais comuns: ${lista(mostCommon(counter(a.rows.map((x) => norm(x[0]) || "Não informado"))).slice(0, 3).map(([k, n]) => `${k} (${fmtN(n)})`))}.`;
    case "pending_rank": {
      if (!N) return "";
      const tot = a.rows.reduce((s, x) => s + x[1], 0), [k, n, p] = a.rows[0];
      return `A pendência mais comum ${em} é “${k}”: ${fmtN(n)} de ${fmtN(tot)} ocorrências (${p}).`;
    }
    case "rejections": {
      const com = a.rows.map((x) => norm(x[6]).replace(/\s+/g, " ")).filter(Boolean);
      let s = `${fmtN(N)} documento(s) ${em} estão reprovados na última GRD; ${fmtN(com.length)} têm comentário da conferência.`;
      const top = mostCommon(counter(com.map((c) => c.toLowerCase())))[0];
      if (top && top[1] >= 2) s += ` O comentário mais repetido (${fmtN(top[1])} documentos): “${corta(com.find((c) => c.toLowerCase() === top[0]), 160)}”`;
      return s;
    }
    case "grds": {
      const met = (k) => (a.metrics.find((x) => x[0] === k) || [])[1];
      const lastG = met("Última GRD"), dono = a.rows.find((x) => x[3] === lastG);
      const por = a.rows.length > 1 ? ` — ${lista(a.rows.map((x) => `${DISC_NAME[x[0]] || x[0]}: ${fmtN(x[1])} (da ${x[2]} à ${x[3]})`))}` : "";
      return `A última GRD na base é a ${lastG}${dono && a.rows.length > 1 ? ` (${DISC_NAME[dono[0]] || dono[0]})` : ""}. São ${fmtN(met("GRDs distintas") || 0)} GRDs distintas${por}.`;
    }
    case "health": {
      const t = md.totals;
      return `Diagnóstico: ${fmtN(t.errors || 0)} erro(s) de leitura, ${fmtN(t.missing || 0)} planilha(s) ausente(s) e ${fmtN(t.conflicts || 0)} conflito(s); publicação ${md.publication_pending ? "PENDENTE" : "em dia"}; consulta SIGEM ${m.sigem_available ? "disponível" : "indisponível"}.`;
    }
    case "dossier": case "lookup": return fraseId(md, r, a);
    case "executive": {
      const met = (k) => (a.metrics.find((x) => x[0] === k) || [])[1], prox = a.insights.find((i) => i[1] === "Próxima prioridade");
      return `${fmtN(met("Documentos") - met("Não aprovados"))} de ${fmtN(met("Documentos"))} documentos aprovados (${met("Aprovação")})${d ? " em " + DISC_NAME[d] : ""}.${prox ? " Próxima prioridade: " + prox[2] : ""}`;
    }
    case "matrix": case "action_queue": {
      const top = mostCommon(counter(a.rows.map((x) => x[0])))[0];
      return `${PRO_TOPICS[r.topic]}${d ? " de " + DISC_NAME[d] : ""}: ${fmtN(N)} documento(s)${r.state ? " " + STATE_WORD[r.state] : ""}.${top ? ` O grupo maior é “${top[0]}”, com ${fmtN(top[1])}.` : ""}`;
    }
    case "recurrence": {
      if (!N) return `Nenhum documento${d ? " de " + DISC_NAME[d] : ""} foi reprovado em duas ou mais GRDs.`;
      const [tag, , , n, lst, st] = a.rows[0];
      return `${fmtN(N)} documento(s)${d ? " de " + DISC_NAME[d] : ""} foram reprovados em duas ou mais GRDs. O que mais voltou foi a TAG ${tag}: ${fmtN(n)} reprovações (GRDs ${lst}); hoje está ${st}.`;
    }
  }
  return "";
}
function fraseId(md, r, a) {
  const d = r.discipline, ondeD = d ? ` em ${DISC_NAME[d]}` : "";
  const match = (x) => (r.key === "tag" ? tagKey(x.tag) === tagKey(r.term) : r.key === "grd" ? keyGrd(R.grd(x)) === keyGrd(r.term) : fold(R.tax(x)) === r.term || fold(R.base(x)) === r.term);
  const todos = md.records.filter((x) => (!d || R.disc(x) === d) && match(x));
  if (r.key === "grd") {
    const g = z5(keyGrd(r.term));
    if (!todos.length) return `Não encontrei a GRD ${g} na base${ondeD}.`;
    const discs = [...new Set(todos.map((x) => DISC_NAME[R.disc(x)] || R.disc(x)))].join(" e ");
    const nfs = [...new Set(todos.map((x) => nfRec(md, x)).filter(Boolean))];
    let s = `A GRD ${g} (${discs}${nfs.length ? ", NF " + lista(nfs) : ", sem NF no nome da pasta"}) tem ${fmtN(todos.length)} documento(s): ${lista(mostCommon(counter(todos.map((x) => x.per_grd))).map(([k, n]) => `${fmtN(n)} ${STATE_WORD[k] || k.toLowerCase()}`))}.`;
    if (r.state) s += a.rows.length ? ` Mostrando ${a.rows.length === 1 ? "o 1" : "os " + fmtN(a.rows.length)} ${STATE_WORD[r.state]}.` : ` Nenhum ${STATE_WORD[r.state].replace(/s$/, "")} nela.`;
    const cur = atualPorRegistro(md), vig = todos.filter((x) => cur.has(x)).length;
    if (vig < todos.length) s += ` ${fmtN(todos.length - vig)} deles já têm uma GRD mais nova.`;
    return s;
  }
  const rotulo = r.key === "tag" ? `a TAG ${indiceTags(md).get(tagKey(r.term)) || r.term.toUpperCase()}` : `a taxonomia ${r.term.toUpperCase()}`;
  if (!todos.length) return `Não encontrei ${rotulo}${ondeD} na base.`;
  const bases = [...new Set(todos.map((x) => revisionKey(x.raw)[0]))];
  const desc = (b) => {
    const [st, rs0] = md.current.get(b) || ["—", []];
    const rs = rs0.length ? rs0 : todos.filter((x) => revisionKey(x.raw)[0] === b), rec = rs[0];
    // Última reprovação antiga (numa GRD anterior à atual): responde "por que foi reprovada?" mesmo já aprovada.
    const antes = todos.filter((y) => revisionKey(y.raw)[0] === b && y.per_grd === "REPROVADO" && !rs.includes(y)).sort((p, q) => Number(keyGrd(R.grd(q))) - Number(keyGrd(R.grd(p))))[0];
    return { st, g: z5(keyGrd(R.grd(rec))), rev: norm(rec.raw[1]), nf: nfRec(md, rec), exato: evidenceSigem(md, rs)[0], sgp: statusSgp(rs), com: norm(rec.raw[5]), disc: DISC_NAME[R.disc(rec)] || R.disc(rec),
      antes: antes ? { g: z5(keyGrd(R.grd(antes))), rev: norm(antes.raw[1]), com: norm(antes.raw[5]) } : null };
  };
  if (bases.length === 1) {
    const x = desc(bases[0]), grds = new Set(todos.map((y) => keyGrd(R.grd(y)))).size;
    let s = `${cap(rotulo)} (${x.disc}) está ${x.st} na última GRD: ${x.g}, REV ${x.rev}${x.nf ? ", NF " + x.nf : ""}. SIGEM (REV ${x.rev}): ${x.exato}. SGP: ${x.sgp}.`;
    if (x.com && x.st !== "APROVADO") s += ` Comentário da conferência: “${corta(x.com, 220)}”`;
    else if (x.antes) s += ` Antes foi reprovado na GRD ${x.antes.g} (REV ${x.antes.rev})${x.antes.com ? `: “${corta(x.antes.com, 180)}”` : "."}`;
    if (grds > 1) s += ` Já passou por ${grds} GRDs (o histórico está na tabela).`;
    return s;
  }
  const seg = bases.map((b) => b.split("_"));
  let k = 0; while (seg.every((s) => s.length > k + 1 && s[k] === seg[0][k])) k++;
  const partes = bases.slice(0, 3).map((b, i) => {
    const x = desc(b);
    let p = `${seg[i].slice(k).join("_") || b}: ${x.st} (GRD ${x.g}, REV ${x.rev})`;
    if (x.com && x.st !== "APROVADO") p += ` — “${corta(x.com, 120)}”`;
    else if (x.antes) p += ` — reprovado antes na GRD ${x.antes.g}${x.antes.com ? ": “" + corta(x.antes.com, 100) + "”" : ""}`;
    return p;
  });
  return `${cap(rotulo)} tem ${bases.length} documentos — ${partes.join("; ")}${bases.length > 3 ? "; …" : ""}.`;
}
// Próximas perguntas: botões com o passo natural depois de cada resposta (mesma disciplina; a outra disciplina; o que mudou hoje).
function proximas(md, r) {
  const d = r.discipline, de = d ? " de " + DISC_NAME[d] : "", outra = d === ELE ? INS : d === INS ? ELE : "";
  const out = [];
  const add = (l, p) => out.push([l, p]);
  const tema = (l, p) => { if (outra) add(`E ${DISC_NAME[outra]}?`, p + " de " + DISC_NAME[outra]); };
  const st = r.state;
  switch (r.topic) {
    case "documents":
      if (st === "REPROVADO") { add("Motivos de reprovação", "Comentários de reprovação" + de); add("Reprovados hoje", "Reprovados hoje" + de); tema("", "Reprovados"); }
      else if (st === "APROVADO") { add("Falta enviar ao SIGEM", "Aguardando envio SIGEM" + de); add("Aprovados hoje", "Aprovados hoje" + de); tema("", "Aprovados"); }
      else if (st === "EM ANÁLISE") { add("O que falta aprovar?", "O que falta aprovar" + de); tema("", "Em análise"); }
      else if (st === NAO_APROVADO) { add("Motivos de reprovação", "Comentários de reprovação" + de); add("Ranking de pendências", "Ranking de pendências" + de); tema("", "O que falta aprovar"); }
      else { add("Resumo" + de, "Resumo" + de); add("O que mudou hoje?", "O que mudou hoje" + de); }
      break;
    case "summary":
      add("O que falta aprovar?", "O que falta aprovar" + de); add("O que mudou hoje?", "O que mudou hoje" + de);
      if (outra) tema("", "Resumo"); else add("Comparar disciplinas", "Comparar disciplinas");
      break;
    case "comparison": add("O que falta aprovar?", "O que falta aprovar"); add("O que mudou hoje?", "O que mudou hoje"); break;
    case "sigem": add("Aprovados hoje", "Aprovados hoje" + de); if (st !== REFUSED) add("Recusados no SIGEM", "Documentos recusados no SIGEM" + de); tema("", "Aguardando envio SIGEM"); break;
    case "rejections": add("Reprovações repetidas", "Reprovações repetidas" + de); add("Reprovados hoje", "Reprovados hoje" + de); tema("", "Comentários de reprovação"); break;
    case "grds": add("O que mudou hoje?", "O que mudou hoje" + de); add("Notas fiscais", "Notas fiscais" + de); break;
    case "pending": case "pending_rank": add("Fila de tratamento", "Fila de tratamento" + de); add("Motivos de reprovação", "Comentários de reprovação" + de); break;
    case "novidades":
      {
        const dia = ["hoje", "ontem", "desde ontem"].includes(r.term);
        const q = (s) => (dia ? `${s} ${r.term}` : `${s} que mudaram nos últimos ${r.term} dias`) + de;
        const rot = (s) => `${s} ${dia ? r.term : "no período"}`;
        if (st !== "APROVADO") add(rot("Aprovados"), q("Aprovados"));
        if (st !== "REPROVADO") add(rot("Reprovados"), q("Reprovados"));
        if (r.term === "hoje") add("E ontem?", "O que mudou ontem" + de);
        if (outra) add(`E ${DISC_NAME[outra]}?`, (st ? q(STATE_WORD[st] ? cap(STATE_WORD[st]) : "O que mudou").replace(de, "") : `O que mudou ${dia ? r.term : `nos últimos ${r.term} dias`}`) + " de " + DISC_NAME[outra]);
      }
      break;
    case "dossier": case "lookup":
      if (r.key === "grd" && !st) add("Reprovados nesta GRD", `Reprovados na GRD ${r.term}`);
      add("O que mudou hoje?", "O que mudou hoje");
      break;
  }
  return out;
}
function completar(md, r, a) {
  if (a.unavailable) return a;
  let f = "";
  try { f = frase(md, r, a); } catch { f = ""; }
  const out = f ? { ...a, text: f } : { ...a };
  if (["dossier", "lookup"].includes(r.topic) && !a.rows.length) {
    if (r.state) out.insights = out.insights.filter((i) => i[1] !== "Identificador não localizado");
    else if (r.key !== "grd") { const sim = tagsParecidas(md, r.term); if (sim.length) out.actions = [...sim.map((t) => [`TAG ${t}`, `TAG ${t}`]), ...out.actions].slice(0, 4); }
  }
  // Até 4 botões: os da própria resposta primeiro, depois as próximas perguntas (sem repetir).
  try {
    const k = (p) => norm(p).toLowerCase();
    const vistos = new Set(out.actions.map(([, p]) => k(p)));
    const extras = proximas(md, r).filter(([, p]) => !vistos.has(k(p)) && vistos.add(k(p)));
    out.actions = [...out.actions, ...extras].slice(0, Math.max(4, out.actions.length));
  } catch { /* só os botões da resposta */ }
  return out;
}

// ---------------- respostas prontas: conversa, conceitos do GRD, "como faço" e dados da base ----------------
// Só valem para perguntas sem número e sem TAG (essas vão sempre para a base). Botões "#ir:Área|aba" abrem telas.
const pronta = (md, text, o = {}) => ({ ...answer(md, null, text, [], [], { source: o.source || "Resposta pronta do Volt", insights: o.insights || [], actions: o.actions || [], advice: o.advice || "" }), auto: true });
const nomeDe = (u) => { const p = String(u || "").split(/[._\-\s]/)[0]; return p ? p[0].toUpperCase() + p.slice(1) : ""; };
const saudacao = () => { const h = new Date().getHours(); return h >= 5 && h < 12 ? "Bom dia" : h >= 12 && h < 18 ? "Boa tarde" : "Boa noite"; };
function limparPergunta(q) {
  let c = fold(q).replace(/[?!,;:()[\]{}"“”‘’`´°ºª.…]+/g, " ").replace(/\s+/g, " ").trim();
  c = c.replace(/^(?:(?:ei|oi|ola|opa|e ai|volt|hey)\s+)+(?=\S)/, "").replace(/^(?:por favor|pf|pfv)\s+/, "");
  c = c.replace(/^(?:(?:voce|vc)\s+)?(?:(?:sabe|saberia|pode|poderia|consegue|conseguiria)\s+(?:me\s+)?(?:dizer|falar|informar|responder)\s+|(?:sabe|saberia)\s+(?=(?:o que|oque|qual|quais|quando|como|onde|quem|quantos|quantas)\s))/, "");
  c = c.replace(/^(?:me |nos )?(?:diz|diga|fala|fale|conta|conte|informa|informe|responde)\s+/, "");
  c = c.replace(/^(?:me |nos )?(?:explica|explique|defina|define)(?: (?:pra|para) (?:mim|nos))?(?: o que (?:e|significa|sao))?\s+/, "o que e ");
  return c.replace(/(?:\s+(?:por favor|pf|pfv|volt|ai|hein|rs|k{2,}|haha\w*))+$/, "").trim();
}
const ajuda = (md, texto) => {
  const tag = md.records.find((x) => /\d/.test(x.tag || ""))?.tag || "FE-120942";
  return pronta(md, texto, {
    insights: [["info", "Situação dos documentos", "“quantos reprovados na instrumentação?”, “o que falta aprovar?”, “taxa de aprovação da elétrica”"],
      ["info", "Um documento, GRD ou nota", `digite a TAG (ex.: ${tag}), a GRD (“GRD 357”) ou a nota fiscal (“NF 49111”). Também respondo “a TAG ${tag} foi postada?” ou “por que foi reprovada?”`],
      ["info", "SIGEM, SGP e pendências", "“o que falta enviar ao SIGEM?”, “recusados no SIGEM”, “motivos de reprovação”, “ranking de pendências”"],
      ["info", "Análises", "painel executivo, fila de tratamento, mapa documental, reprovações repetidas, evolução dos últimos 30 dias"],
      ["info", "Dúvidas", "“o que é AP/RP?”, “o que significa REVISAR?”, “como exportar?”, “quando a base foi atualizada?”"]],
    actions: [["Painel executivo", "Painel executivo"], ["O que falta aprovar?", "O que falta aprovar?"], ["Notas fiscais", "Notas fiscais"]],
  });
};
const OQUE = "(?:o que (?:e|eh|sao|significa|significam|quer dizer|seria|seriam)|oque (?:e|significa)|que e|qual (?:e )?o significado (?:de|da|do|dos|das)|significado (?:de|da|do|dos|das)|definicao (?:de|da|do)|pra que serve|para que serve|como funciona|como funcionam)";
const conceito = (termo) => new RegExp(`^(?:${OQUE}) (?:(?:o|a|os|as|um|uma|esse|essa|esse tal de|essa tal de) )?(?:(?:status|situacao|estado|termo|sigla|coluna|campo) )?(?:${termo})$|^(?:${termo}) (?:e o que|significa o que|quer dizer o que|o que e|o que significa)$`);
const ultimaGrd = (md) => { let mx = 0; for (const x of md.records) { const g = Number(keyGrd(R.grd(x))); if (g > mx) mx = g; } return z5(String(mx)); };
const CONCEITOS = [
  ["grds?|guias? de remessa(?: de documentos)?", (md) => pronta(md, `GRD é a Guia de Remessa de Documentos: o lote numerado (ex.: GRD 00357) em que os relatórios vão para conferência. Na conferência cada documento recebe AP (aprovado) ou RP (reprovado), com comentário quando há problema. A situação atual de um documento é sempre a da última GRD em que ele aparece. Hoje a base tem ${fmtN(md.totals.grds || 0)} GRDs; a última é a ${ultimaGrd(md)}.`,
    { source: fonteBase(md), actions: [["Resumo de GRDs", "Resumo de GRDs"], ["O que é AP/RP?", "O que é AP/RP?"]] })],
  ["ap ?/? ?rp|ap e rp|ap|rp|aprovacao e reprovacao", (md) => pronta(md, "AP e RP são as duas colunas da conferência na GRD: AP marcado = APROVADO; RP marcado = REPROVADO; nenhum dos dois = EM ANÁLISE; os dois marcados (ou valor inválido) = REVISAR AP/RP.",
    { actions: [["O que significa REVISAR?", "O que significa REVISAR?"]] })],
  ["sigem", (md) => pronta(md, "O SIGEM é o sistema oficial onde os documentos aprovados são postados. O GRD não consulta o SIGEM ao vivo: lê a Consulta Geral importada e classifica cada documento e REV em POSTADO, AGUARDANDO ENVIO, RECUSADO SIGEM ou VERIFICAR SIGEM. Essa classificação é consultiva e não autoriza envio.",
    { actions: [["O que falta enviar", "Aguardando envio SIGEM"], ["Recusados no SIGEM", "Documentos recusados no SIGEM"]] })],
  ["sgp", (md) => pronta(md, "O SGP é uma fonte consultiva com o status dos aprovadores (relatório Status e Aprovadores), por documento e REV exata. Ajuda a acompanhar o andamento, mas não define a aprovação na GRD nem a postagem no SIGEM.", { actions: [["Resumo SGP", "Resumo SGP"]] })],
  ["taxonomias?", (md) => { const ex = md.records[0] ? R.tax(md.records[0]) : ""; return pronta(md, `Taxonomia é o código completo do documento${ex ? ", por exemplo " + ex : ""}. Sem o sufixo da revisão (_0, _A, _B…) ela identifica o documento; o último trecho é a TAG.`); }],
  ["tags?", (md) => { const t = md.records.find((x) => /\d/.test(x.tag || ""))?.tag || ""; return pronta(md, `TAG é o identificador do equipamento ou item inspecionado${t ? " (ex.: " + t + ")" : ""}. Ela fica no fim da taxonomia, e uma mesma TAG pode ter mais de um documento. Para ver tudo de uma TAG, é só digitá-la aqui.`); }],
  ["rev|revisao|revisoes", (md) => pronta(md, "REV é a revisão do documento. A primeira emissão é a REV 0; a cada reemissão ela sobe: 0 → A → B → C… Um documento reprovado volta corrigido em uma GRD nova, com a revisão seguinte.")],
  ["aprovad[oa]s?", (md) => pronta(md, "APROVADO: na última GRD do documento, a conferência marcou AP. O próximo passo é o envio ao SIGEM.", { actions: [["O que falta enviar", "Aguardando envio SIGEM"]] })],
  ["reprovad[oa]s?|reprovacao", (md) => pronta(md, "REPROVADO: na última GRD do documento, a conferência marcou RP, normalmente com um comentário do motivo. O documento precisa ser corrigido e reenviado numa GRD nova.", { actions: [["Motivos de reprovação", "Comentários de reprovação"]] })],
  ["em analise", (md) => pronta(md, "EM ANÁLISE: o documento está na última GRD, mas a conferência ainda não marcou AP nem RP.")],
  ["revisar|a revisar", (md) => pronta(md, "REVISAR: a base não consegue afirmar a situação com segurança. Acontece com conflito entre conferências, GRD fora de ordem, duas REVs na mesma GRD, fonte com pendência de leitura ou AP/RP inconsistente. Precisa de conferência manual.",
    { actions: [["Documentos a revisar", "Quantos documentos a revisar"]] })],
  ["postad[oa]s?|aguardando envio|recusad[oa]s?(?: (?:no )?sigem)?|recusa(?: sigem)?|verificar sigem|estados? (?:do |de envio )?(?:ao |no )?sigem", (md) => pronta(md, "Estados de envio ao SIGEM, pela Consulta Geral importada: POSTADO = a REV exata já aparece no SIGEM; AGUARDANDO ENVIO = aprovado e ainda não postado; RECUSADO SIGEM = a postagem foi recusada; VERIFICAR SIGEM = não dá para afirmar, é preciso conferir no sistema oficial.",
    { actions: [["Resumo SIGEM", "Resumo SIGEM"]] })],
  ["pendencias?", (md) => { const c = Object.entries(md.m.categories || {}).sort((a, b) => b[1] - a[1]); return pronta(md, `Pendência é tudo o que pede ação na base. Uma taxonomia pode ter mais de uma. Hoje: ${lista(c.map(([k, n]) => `${k} (${fmtN(n)})`)) || "nenhuma"}.`, { source: fonteBase(md), actions: [["Ranking de pendências", "Ranking de pendências"], ["Abrir Pendências", "#ir:Pendências"]] }); }],
  ["pre ?alocacao|pre ?alocado|prealocacao", (md) => pronta(md, "Pré-alocação é o cadastro prévio do documento no SIGEM (a lista de documentos previstos no projeto). O GRD mostra essa marcação por DOCUMENTO; ela não confirma a pré-alocação de uma REV específica.")],
  ["e ?grdt|comprovantes?(?: e ?grdt)?", (md) => pronta(md, "eGRDT é o comprovante de envio registrado no controle de envio eGRDT. O GRD mostra os comprovantes de cada documento e REV, mas eles não confirmam aceite nem mudam a fila de envio.")],
  ["nf|nfe|nota fiscal|notas fiscais", (md) => pronta(md, "A nota fiscal vem do nome da pasta da GRD (uma pasta com “NF 49111” no nome, por exemplo). Pergunte “NF 49111” para ver os itens de uma nota, ou “notas fiscais” para a lista.", { actions: [["Notas fiscais", "Notas fiscais"]] })],
  ["consolidacao|consolidar", (md) => pronta(md, `Consolidação é a leitura de todas as conferências das pastas das GRDs para montar a base única, que depois é publicada na nuvem. Roda sozinha a cada 30 minutos em dias úteis; quem tem a área Consolidação pode rodar na hora. A última foi em ${fmtData(md.m.last_run)}.`, { source: fonteBase(md), actions: [["Abrir Consolidação", "#ir:Consolidação"]] })],
  ["auditoria", (md) => pronta(md, "A Auditoria aponta achados técnicos na base (revisão, GRD, disciplina, fontes), cada um com criticidade, evidência e ação recomendada.", { actions: [["Achados da auditoria", "Achados da auditoria"]] })],
  ["volt|voce", (md) => ajuda(md, "Eu sou o Volt ⚡, o assistente do GRD. Leio a base publicada, sem alterar nada, e respondo do seu jeito. Por exemplo:")],
];
const COMO = /^(?:como (?:(?:eu|que eu|a gente|que|se|e que) )?(?:faco|faz|posso|consigo|devo|exporto|baixo|vejo|consulto|acho|encontro|pesquiso|busco|uso|troco|mudo|emito|envio|posto|gero|abro|crio|tiro|puxo|\w+(?:ar|er|ir))\b|onde (?:(?:eu|que|a gente) )?(?:vejo|acho|encontro|fica|ficam|esta|estao|consigo|posso|tem|tenho|\w+(?:ar|er|ir))\b|de que (?:jeito|forma|maneira)\b|(?:qual|em qual|em que|que) (?:a )?(?:tela|area|aba|lugar|menu)\b|tem como\b|da (?:pra|para)\b|e possivel\b|(?:eu )?(?:consigo|posso) )/;
const LOTE = "Para várias TAGs ou taxonomias de uma vez, use a Consulta em lote (Central de consulta › Consulta em lote): cole a lista ou envie uma planilha e exporte o resultado com a situação de cada uma. Aqui no Volt, mande uma TAG por pergunta (ex.: “TAG FE-120942”).";
const COMO_FAZ = [
  [/\b(?:ausent\w*|pasta renomeada|planilhas? (?:que )?sum\w*)\b/, "Planilhas que sumiram da pasta aparecem em Consolidação › Planilhas ausentes. Lá você decide: confirmar a exclusão, manter os registros ou marcar “Pasta renomeada, verificar”. O programa nunca apaga sozinho.", [["Abrir Consolidação", "#ir:Consolidação"]]],
  [/\b(?:mudanc\w*|mudou|mudaram|alterac\w*)\b/, "As mudanças de status entre uma base e a anterior ficam em Rastreabilidade › Mudanças de status.", [["Abrir Mudanças de status", "#ir:Rastreabilidade|Mudanças de status"]]],
  [/\b(?:lote|varias tags|lista de tags|muitas tags)\b/, LOTE, [["Abrir Consulta em lote", "#ir:Central de consulta|Consulta em lote"]]],
  [/\b(?:export\w*|baix\w*|download|planilhas?|excel|xlsx)\b/, "Em Exportações você baixa as planilhas por disciplina (Elétrica e Instrumentação) e a consulta completa. Em qualquer tabela (Central de consulta, Pendências, Envio SIGEM e aqui no Volt) o botão Exportar leva exatamente o que está na tela.", [["Abrir Exportações", "#ir:Exportações"]]],
  [/\b(?:senha)\b/, "Para trocar a senha, abra Minha conta.", [["Abrir Minha conta", "#ir:Minha conta"]]],
  [/\b(?:emit\w*|emissao|numer\w*|nova grd|criar (?:uma )?grd|gerar (?:uma )?grd)\b/, "A numeração das GRDs fica em Emissões (Registro de GRDs, numerações e histórico).", [["Abrir Emissões", "#ir:Emissões"]]],
  [/\b(?:consolid\w*|atualiz\w*|publicar)\b/, "A base é consolidada e publicada sozinha a cada 30 minutos em dias úteis. Para rodar na hora, use Consolidação › “Consolidar e publicar agora” (Supervisor ou Administrador com a área Consolidação).", [["Abrir Consolidação", "#ir:Consolidação"]]],
  [/\b(?:historico|linha do tempo|rastre\w*)\b/, "A Rastreabilidade mostra a linha do tempo de cada TAG: todas as GRDs, revisões, status e comentários. Aqui você também pode digitar a TAG para ver o dossiê.", [["Abrir Rastreabilidade", "#ir:Rastreabilidade"]]],
  [/\b(?:envi\w*|post\w*|sigem)\b/, "Eu só consulto: não envio nem posto nada. A tela Envio SIGEM lista os aprovados e a situação de cada um na Consulta Geral importada; a postagem é feita no SIGEM, com conferência humana.", [["O que falta enviar", "Aguardando envio SIGEM"], ["Abrir Envio SIGEM", "#ir:Envio SIGEM"]]],
  [/\b(?:pendenc\w*)\b/, "A tela Pendências lista reprovações, documentos em análise e alertas técnicos, com filtros e exportação. Aqui você pode perguntar “pendências de Elétrica” ou “ranking de pendências”.", [["Ranking de pendências", "Ranking de pendências"], ["Abrir Pendências", "#ir:Pendências"]]],
  [/\b(?:tarefa\w*|atividade\w*|planejamento)\b/, "Atividades, inspeções e metas ficam em Planejamento. Aqui você pode perguntar “minhas atividades” ou “carga da equipe”.", [["Minhas atividades", "Minhas atividades"], ["Abrir Planejamento", "#ir:Planejamento"]]],
  [/\b(?:grafico\w*|indicador\w*|dashboard|painel)\b/, "Os gráficos da situação atual estão na Visão geral; o histórico diário fica em Indicadores. Aqui você pode pedir “painel executivo” ou “evolução últimos 30 dias”.", [["Abrir Visão geral", "#ir:Visão geral"], ["Abrir Indicadores", "#ir:Indicadores"]]],
  [/\b(?:consult\w*|pesquis\w*|busc\w*|procur\w*|localiz\w*|achar|acho|encontr\w*)\b/, "Pode perguntar direto aqui: digite a TAG, a GRD (“GRD 357”) ou a NF (“NF 49111”). Para filtrar e exportar, use a Central de consulta; para muitas TAGs de uma vez, a Consulta em lote dela.", [["Abrir Central de consulta", "#ir:Central de consulta"]]],
];
const RESPOSTAS = [
  // "status de tags em lote", "o status de alguns tags", "verificar várias taxonomias"
  [/\bem lote\b|\b(?:status|situac\w*|verific\w*|consult\w*|chec\w*|confer\w*|pesquis\w*)\b.*\b(?:varias|varios|algumas|alguns|muitas|muitos|lista de|diversas|diversos) (?:tags?|taxonomias?|documentos|relatorios)\b|\b(?:varias|varios|algumas|alguns|muitas|muitos|lista de|diversas|diversos) (?:tags?|taxonomias?)\b/,
    (md, m) => pronta(md, (/\bone ?drive\b/.test(m.input) ? "Eu não leio o OneDrive: consulto a base publicada, que vem das conferências das pastas das GRDs. " : "") + LOTE,
      { actions: [["Abrir Consulta em lote", "#ir:Central de consulta|Consulta em lote"]] })],
  [new RegExp(`^(?:${GREETING})(?: (?:volt|tudo (?:bem|bom|certo|joia|tranquilo)|como (?:vai|voce esta|vc esta|esta|vai voce)|beleza|blz|e ai))*$`), (md) => {
    const nome = nomeDe(md.user);
    return pronta(md, `${saudacao()}${nome ? ", " + nome : ""}! Tudo certo por aqui ⚡ Pergunte do seu jeito sobre a base, por exemplo:`, { actions: [["Painel executivo", "Painel executivo"], ["Resumo geral", "Resumo geral"], ["O que falta enviar ao SIGEM?", "Aguardando envio SIGEM"]] });
  }],
  [/^(?:muito )?(?:obrigad[oa]|obg|brigad[oa]|valeu|vlw|agradec\w*|thanks|tmj|show(?: de bola)?|top|perfeito|otimo|excelente|massa|legal|beleza|blz|ok|okay|certo|entendi|entendido|ah ta|ta bom|ta|joia|boa|parabens|bom trabalho|muito bom|mandou bem)(?: (?:volt|demais|mesmo|muito|ajudou|pela ajuda|cara|ta|valeu|obrigad[oa]))*$/,
    (md) => pronta(md, "De nada! 😊 Se precisar de mais alguma coisa, é só perguntar.")],
  [/^(?:tchau|ate (?:mais|logo|amanha|depois)|falou|flw|bye|fui)\b/, (md) => pronta(md, `Até mais${nomeDe(md.user) ? ", " + nomeDe(md.user) : ""}! ⚡`)],
  [/\b(?:burr[oa]|inutil|ignorante|idiota|lerd[oa]|nao (?:sabe|entende) nada|nao serve (?:pra|para) nada)\b/, (md) => ajuda(md, "Poxa! 😅 Ainda estou aprendendo. Tente de outro jeito. Estes são os assuntos que eu já sei responder:")],
  [new RegExp(`^(?:${GREETING} )?(?:${HELP}|o que (?:eu )?(?:posso|consigo) (?:te )?perguntar|que perguntas (?:eu )?(?:posso|consigo) fazer|me ajuda|preciso de ajuda|o que voce sabe|qual (?:e )?(?:o )?seu nome|como (?:voce|vc) se chama|(?:voce|vc) e (?:um |uma )?(?:robo|ia|bot|humano|pessoa|inteligencia artificial|chatgpt|gpt|inteligente))$`),
    (md) => ajuda(md, "Eu sou o Volt ⚡, o assistente do GRD. Não uso IA externa: calculo as respostas aqui no navegador, lendo a base publicada, sem alterar nada. Pergunte do seu jeito, por exemplo:")],
  [/(?:^| )piadas?(?: |$)/, (md) => pronta(md, "Sou melhor com relatórios do que com piadas 😅 Mas posso te mostrar como está a base agora.", { actions: [["Resumo geral", "Resumo geral"]] })],
  [/^(?:que|qual) (?:dia|data) (?:e )?(?:hoje)?$|^(?:que|quantas) horas (?:sao|e)$|^hoje e que dia$|^que dia e hoje$/, (md) => { const d = new Date(); return pronta(md, `Hoje é ${d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}, ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.`); }],
  // "de quando é a planilha do SIGEM?", "a consulta geral está atualizada?", "data da planilha"
  [/^(?!.*\b(?:export\w*|baix\w*|download)\b)(?:(?=.*\b(?:planilhas?|consulta geral)\b)(?=.*\b(?:de quando|quando|data|hora|atualizad\w*|atualizac\w*|de hoje)\b)|.*\b(?:(?:data|atualizacao) (?:do|da) sigem|sigem (?:esta|ta|foi|e) (?:atualizad\w*|de quando|de hoje)|sigem (?:atualizad\w*|de quando))\b)/,
    (md) => {
      const l = md.planilhas, hoje = (iso) => new Date(iso).toDateString() === new Date().toDateString();
      const ref = (p) => p.extraida || p.modificada;   // a Consulta Geral traz a hora em que foi extraída do SIGEM
      const quandoP = (p) => (ref(p) ? fmtData(ref(p)) + (hoje(ref(p)) ? " (hoje)" : " (não é de hoje)") : "data indisponível");
      if (!l || !l.length) return pronta(md, "Esta base foi publicada antes de o notebook passar a registrar a data das planilhas. Na próxima publicação a data aparece aqui e no rodapé do site (“Planilha SIGEM de …”).", { source: fonteBase(md) });
      const sg = l.find((p) => p.fonte === "Consulta Geral SIGEM"), outras = l.filter((p) => p !== sg);
      const txt = (sg ? (sg.extraida ? `A planilha Consulta Geral SIGEM usada nesta base foi extraída do SIGEM em ${quandoP(sg)}${sg.modificada ? " e salva na pasta em " + fmtData(sg.modificada) : ""}.` : `A planilha Consulta Geral SIGEM usada nesta base foi salva em ${quandoP(sg)}.`) : "Esta base não usa a planilha Consulta Geral SIGEM.") +
        (outras.length ? " As outras planilhas: " + outras.map((p) => `${p.fonte}, ${quandoP(p)}`).join("; ") + "." : "") +
        (outras.length ? " Para as outras, é a data em que o arquivo foi salvo na pasta." : "") + " As datas também aparecem no rodapé do site.";
      const velha = sg && (!ref(sg) || !hoje(ref(sg)));
      return pronta(md, txt, { source: fonteBase(md), insights: velha ? [["warning", "Planilha do SIGEM", "A Consulta Geral SIGEM desta base não é de hoje: a situação SIGEM pode estar desatualizada."]] : [],
        actions: [["O que falta enviar ao SIGEM?", "Aguardando envio SIGEM"]] });
    }],
  [/\b(?:quando|que horas|que dia|data|hora)\b.*\b(?:base|dados|consolid\w*|publica\w*|atualiz\w*)\b|\b(?:base|dados|informac\w*)\b.*\b(?:de quando|atualizad\w*|recentes?)\b|^(?:ultima|ultimo) (?:atualizacao|consolidacao|publicacao)$|^(?:ta|esta|estao|sao) atualizad\w*/,
    (md) => pronta(md, `Os dados que eu uso são da consolidação de ${fmtData(md.m.last_run || md.m.consulta.loaded_at)}. A consolidação roda sozinha a cada 30 minutos em dias úteis; quando sai uma base mais nova, aparece “Base nova disponível” no alto do Assistente.`, {
      source: fonteBase(md), insights: md.publication_pending ? [["warning", "Publicação", "A última consolidação indicou publicação pendente. Confira o Diagnóstico da base."]] : [],
      actions: [["Diagnóstico da base", "Diagnóstico da base"]] })],
  [/^(?:o que|oque) (?:mudou|foi alterado|alterou|tem de novo|ha de novo)$|^(?:teve|houve|tem) (?:alguma )?(?:mudanca|alteracao|novidade)s?$/,
    (md) => pronta(md, "Posso ver o que mudou hoje, ontem ou nos últimos dias comparando as publicações da base. A comparação completa, com escolha da publicação, fica em Rastreabilidade › Mudanças de status.", { actions: [["O que mudou hoje", "O que mudou hoje?"], ["O que mudou ontem", "O que mudou ontem?"], ["Abrir Mudanças de status", "#ir:Rastreabilidade|Mudanças de status"]] })],
  [/^quant[ao]s (?:tags|equipamentos)(?: (?:distint[ao]s|diferentes|unic[ao]s))?(?: (?:tem|existem|ha|temos|possui))?(?: (?:na|no) (?:base|sistema|projeto))?(?: (?:de|da|na|em) (eletrica|instrumentacao))?$/, (md, m) => {
    const disc = m[1] === "eletrica" ? ELE : m[1] === "instrumentacao" ? INS : "";
    const rs = md.records.filter((x) => !disc || R.disc(x) === disc), tags = new Set(rs.map((x) => tagKey(x.tag)).filter(Boolean));
    const docs = disc ? somaObj((md.m.status_by_folder || {})[disc]) : md.totals.documents || somaObj(md.m.status_counts);
    return pronta(md, `Há ${fmtN(tags.size)} TAGs distintas${disc ? " em " + DISC_NAME[disc] : " na base"}, em ${fmtN(docs)} documentos (última GRD de cada um) e ${fmtN(rs.length)} registros de conferência.`, { source: fonteBase(md), actions: [["Resumo geral", "Resumo geral"]] });
  }],
];
function automatica(md, question) {
  const c = limparPergunta(question);
  if (!c || /\d/.test(c)) return null;
  for (const [re, fn] of RESPOSTAS) { const m = re.exec(c); if (m) return fn(md, m); }
  for (const [termo, fn] of CONCEITOS) if (conceito(termo).test(c)) return fn(md);
  if (COMO.test(c) || /^(?:quero |preciso |gostaria de )?(?:exportar|baixar)\b/.test(c)) {
    for (const [re, texto, acoes] of COMO_FAZ) if (re.test(c)) return pronta(md, texto, { actions: acoes });
  }
  return null;
}

// ---------------- resposta completa (assistente.answer) ----------------
export function responder(md, question, previous) {
  const auto = automatica(md, question);
  if (auto) return auto;
  const q = marcarTags(question, md);
  let r;
  try { r = parse(q, previous); } catch (e) {
    if (!(e instanceof Recusa)) throw e;
    const sim = parecidasNaPergunta(md, q);
    const sug = [...sim.map((t) => [`TAG ${t}`, `TAG ${t}`]), ...(e.sugestoes.length ? e.sugestoes : suggest(q))].slice(0, sim.length ? 4 : 3);
    const unknown = (() => { try { return analyze(q)[1]; } catch { return []; } })();
    let advice = "Escolha uma das sugestões abaixo ou reformule a pergunta.";
    if (unknown.length && !e.sugestoes.length) advice = `Termos não interpretados com segurança: ${unknown.slice(0, 4).join(", ")}. ` + advice;
    const texto = sim.length && !e.sugestoes.length ? `Não encontrei esse código exatamente como TAG. Você quis dizer ${lista(sim.map((t) => "“" + t + "”"))}?` : e.message;
    return answer(md, null, texto, [], [], { source: `Base publicada: ${md.m.consulta.loaded_at}`, advice, unavailable: true, actions: sug });
  }
  return interpretar(completar(md, r, execution(md, r)), q);
}
export function interpretar(a, question) {
  if (!a.request || a.unavailable) return a;
  let detail = describe(a.request), fixes = [], ignorados = [];
  try { const [sl, unknown, fx] = analyze(question); fixes = fx; if (unknown.length && tolerado(sl, unknown)) ignorados = unknown; } catch { /* só o resumo */ }
  if (fixes.length) detail += "  •  corrigido: " + fixes.slice(0, 3).map(([w, c]) => `${w} → ${c}`).join(", ");
  if (ignorados.length) detail += "  •  ignorei: " + ignorados.join(", ");
  return { ...a, insights: [["interpret", "Entendi como", detail], ...a.insights] };
}
export const CATALOGO = [
  ["Painel executivo", "KPIs, prioridades e próximas ações", "Painel executivo"],
  ["Mapa documental", "Última GRD × SIGEM/REV × SGP", "Mapa documental"],
  ["Fila de tratamento", "Impedimentos e classificação do próximo passo", "Fila de tratamento"],
  ["Dossiê por TAG", "Histórico, revisões, status e origem", "Dossiê TAG "],
  ["Reprovações repetidas", "Histórico de reprovações em GRDs distintas", "Reprovações repetidas"],
  ["Evolução histórica", "Observações de 7, 30 ou 90 dias", "Evolução últimos 30 dias"],
  ["Minhas atividades", "Pendências e prazos do meu planejamento", "Minhas atividades"],
  ["Carga da equipe", "Atividades abertas por responsável", "Carga da equipe"],
];
