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
    extra_notes: m.consulta.extra_notes || [], audit: ext.audit ?? undefined, history: ext.history || null, work: ext.work || null, user: ext.user || "",
    _cur: null, get current() { return this._cur || (this._cur = currentDocuments(this.records)); },
  };
}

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
      try { return legacy(fold(c), previous); } catch { throw first; }
    }
  }
  const c = canonical(question, previous);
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
  throw new Recusa("Pergunta não reconhecida. Escolha uma sugestão ou informe TAG, taxonomia, GRD, disciplina ou situação.");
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
  ["(?:qual (?:e |foi )?)?(?:a |o numero da )?ultima grd emitida|ultimas grds|grds emitidas|quantidade de grds", "topic", "grds"],
  ["(?:na |pela |da |segundo a |conforme a )?ultima grd", "noop", null],
  ["aguardando (?:o )?envio|falta(?:m)? (?:ser )?enviad[oa]s?|falta(?:m)? enviar|(?:para|pra|a) (?:ser )?enviad[oa]s?|(?:para|pra|a) enviar|pendentes? de envio|nao (?:foram )?enviad[oa]s?|ainda nao (?:foram )?(?:enviad|postad)\\w*|prontos? (?:para|pra) (?:envio|enviar)|na fila de envio", "sigem_state", WAIT],
  ["(?:ja )?(?:foram )?postad[oa]s?|ja (?:foram )?enviad[oa]s?|enviad[oa]s? (?:ao|para o|pro|no) sigem", "sigem_state", SENT],
  ["recusad[oa]s?|recusas?", "sigem_state", REFUSED],
  ["verificar sigem", "sigem_state", UNKNOWN],
  ["em analise|pendentes? de analise|aguardando analise|sob analise|em avaliacao", "state", "EM ANÁLISE"],
  ["a revisar|para revisar|\\brevisar\\b", "state", "REVISAR"],
  ["reprovad[oa]s?|rejeitad[oa]s?|reprovacoes", "state", "REPROVADO"],
  ["aprovad[oa]s?", "state", "APROVADO"],
  ["\\bsgp\\b", "topic", "sgp"],
  ["\\bsigem\\b", "topic", "sigem"],
  ["\\bcompar\\w*|\\bversus\\b|\\bvs\\b|entre (?:as )?(?:duas )?disciplinas|por disciplina|cada disciplina|ambas(?: as disciplinas)?|as duas disciplinas", "topic", "comparison"],
  ["\\bgrds\\b|\\bgrd\\b", "topic", "grds"],
  ["\\bpendencias?\\b|\\bpendentes?\\b", "topic", "pending"],
  ["taxa de aprovacao|percentual(?: de aprovac\\w*)?|indice de aprovac\\w*|aprovacao|resumo(?: geral)?|situacao(?: geral| atual)?|status(?: geral| atual)?|panorama|visao geral|como (?:esta|estao|anda|andam|vai|vao)|andamento|indicadores|numeros", "topic", "summary"],
  ["\\bconsultar\\b|\\bconsulta\\b|\\bpesquisar\\b|\\bbuscar\\b|\\blocalizar\\b", "topic", "lookup"],
  ["eletric[ao]s?|\\bele\\b|\\belet\\b", "disc", ELE],
  ["instrumentac\\w*|instrumentos?|\\binst\\b|\\bins\\b", "disc", INS],
  ["\\bx\\b|\\be\\b(?= (?:a |na |da )?instrumentac)", "pair", true],
  ["(?:nos |dos |nas |das )?ultim[oa]s (7|30|90) dias|(7|30|90) dias", "days", null],
  ["(?:(?:n?esta|n?essa|da|na|desta) )?(?:ultima )?semana", "days", "7"],
  ["(?:(?:n?este|n?esse|do|no|deste) )?(?:ultimo )?mes", "days", "30"],
  ["(?:(?:n?este|do|no|deste) )?(?:ultimo )?trimestre|(?:nos |dos )?ultimos 3 meses|3 meses", "days", "90"],
  ["critic[oa]s?|criticidade alta", "severity", "CRÍTICA"],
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
 como principais maiores mais detalhado detalhada listagem`.split(/\s+/).filter(Boolean));
const VOCAB = new Set([...FILLER, ...`reprovados reprovadas reprovado reprovada aprovados aprovadas aprovado aprovada rejeitados rejeitadas analise revisar
 eletrica eletrico instrumentacao instrumentos pendencias pendentes pendencia ranking principais comentarios motivos causas reprovacao
 reprovacoes diagnostico saude integridade confiabilidade confiavel painel executivo prioridades prioridade fila tratamento mapa
 documental cruzamento dossie historico rastreabilidade evolucao tendencia progresso minhas tarefas atividades equipe carga
 auditoria achados inconsistencias sgp sigem comparar comparacao comparativo resumo situacao status panorama indicadores
 aprovacao percentual aguardando envio enviados enviadas postados postadas recusados recusadas semana trimestre ultimos
 ultimas dias criticos criticas`.split(/\s+/).filter(Boolean)]);
const STATE_WORD = { APROVADO: "aprovados", REPROVADO: "reprovados", "EM ANÁLISE": "em análise", REVISAR: "a revisar" };
const STATE_KEY = { APROVADO: "Aprovado", REPROVADO: "Reprovado", "EM ANÁLISE": "Em análise", REVISAR: "A revisar" };
const DISC_NAME = { [ELE]: "Elétrica", [INS]: "Instrumentação" };
const NAMES = { documents: "Documentos", summary: "Indicadores", comparison: "Comparação entre disciplinas", pending: "Pendências", pending_rank: "Ranking de pendências", rejections: "Motivos de reprovação", health: "Diagnóstico da base", briefing: "Prioridades operacionais", sgp: "Status SGP", sigem: "Envio SIGEM", audit: "Auditoria", lookup: "Consulta por identificador", grds: "GRDs emitidas", executive: "Painel executivo", matrix: "Mapa documental", action_queue: "Fila de tratamento", dossier: "Dossiê documental", recurrence: "Reprovações repetidas", evolution: "Evolução histórica", my_work: "Minhas atividades", team_work: "Carga da equipe" };
const PRIORITY = ["recurrence", "rejections", "pending_rank", "evolution", "my_work", "team_work", "action_queue", "matrix", "executive", "briefing", "health", "audit", "sgp", "sigem", "dossier", "lookup", "grds", "pending", "comparison", "summary"];
export const EXEMPLOS = ["Painel executivo", "Quantos documentos reprovados de Instrumentação?", "Quantos documentos aprovados de Elétrica?", "Resumo geral", "Comparar Elétrica e Instrumentação", "Pendências", "Ranking de pendências", "Comentários de reprovação", "Aguardando envio SIGEM", "Documentos postados no SIGEM", "Resumo SGP", "Diagnóstico da base", "Fila de tratamento", "Mapa documental", "Reprovações repetidas", "Evolução últimos 30 dias", "Resumo de GRDs", "Achados da auditoria"];
const ID_GRD = /\bgrd\s*(?:n|no|nr|numero|num|#|:|=|-)?\.?\s*[:=#-]?\s*(\d{1,6})\b/g;
const ID_EXPLICIT = /\b(tag|taxonomia|documento)\s*[:=#-]?\s*([a-z0-9][\w.\-/]*\d[\w.\-/]*|[a-z0-9]+-[\w.\-/]+)/g;
const ID_BARE = /(?<![\w.\-/])([a-z]{1,8}\w*[-_./][\w.\-/]*\d[\w.\-/]*|[a-z]{2,8}\d{3,}[\w.\-/]*)(?![\w.\-/])/g;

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
  const slots = { topics: [], ids: [], state: [], sigem_state: [], disc: new Set(), days: [], severity: [], pair: false };
  const take = (re, fn) => { w = w.replace(re, (...m) => { const r = fn(m); return r === undefined || r === null || r === false ? " " : r; }); };
  take(ID_GRD, (m) => { slots.ids.push(["grd", m[1]]); });
  take(ID_EXPLICIT, (m) => { slots.ids.push([m[1] !== "tag" ? "taxonomia" : "tag", m[2]]); });
  take(ID_BARE, (m) => {
    const code = m[1];
    if (!/[a-z]/.test(code) || !/\d/.test(code) || code.length < 4) return m[0];
    slots.ids.push([(code.match(/[-_./]/g) || []).length >= 3 ? "taxonomia" : "tag", code]);
  });
  for (const [pattern, slot, value] of PHRASES) {
    take(new RegExp("(?<![\\w-])(?:" + pattern + ")(?![\\w-])", "g"), (m) => {
      if (slot === "topic") slots.topics.push(value);
      else if (slot === "disc") slots.disc.add(value);
      else if (slot === "pair") slots.pair = true;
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
    const [kind, term] = ids[0];
    if (state || sstate || days.size || sev.size || [...topics].some((t) => !["dossier", "lookup", "summary", "grds"].includes(t))) return null;
    if (topics.has("lookup") && !topics.has("dossier")) return `Consultar ${kind} ${term}` + (both ? "" : suffix);
    return `Dossiê ${kind} ${term}` + (both ? "" : suffix);
  }
  topics.delete("lookup");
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
  if (unknown.length) return null;
  if (s.startsWith("e ") && previous) return follow(slots, previous);
  return resolve(slots);
}
export function describe(r) {
  const parts = [NAMES[r.topic] || r.topic];
  if (["dossier", "lookup"].includes(r.topic) && r.key) parts.push(`${r.key.toUpperCase()} ${r.term.toUpperCase()}`);
  if (r.topic === "evolution" && r.term) parts.push(`últimos ${r.term} dias`);
  if (!["health", "briefing"].includes(r.topic)) parts.push(DISC_NAME[r.discipline] || "Todas as disciplinas");
  if (r.state && r.topic !== "evolution") parts.push(STATE_KEY[r.state] || r.state);
  return parts.join("  •  ");
}
function suggest(question) {
  const out = [];
  let slots = null, unknown = [];
  try { [slots, unknown] = analyze(question); } catch { slots = null; }
  if (slots) { let g = null; try { g = resolve(slots); } catch { g = null; } if (g) out.push([(unknown.length ? "Sem «" + unknown.slice(0, 2).join(", ") + "»: " : "") + g, g]); }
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
    const rows = [...per.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([n, d]) => { const ns = [...d.grds].sort(order); return [n, ns.length, z5(ns[0]), z5(ns[ns.length - 1]), d.docs.size, d.records]; });
    const total = new Set([...per.values()].flatMap((d) => [...d.grds]));
    const lastG = total.size ? [...total].sort(order).pop() : "—";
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
      if (r.state && bucket !== r.state) continue;
      rows.push(row(rs[0], st));
    }
    return result(`Documentos únicos na última GRD • ${scope} • ${r.state || "Todos"}: ${rows.length} documento(s).`, rows, HEAD, [[r.state || "Documentos", rows.length]], group(rows, 4), "Para conflitos ou várias revisões na mesma GRD, consulte a rastreabilidade antes de agir.");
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
    const chosen = md.records.filter((x) => (!r.discipline || R.disc(x) === r.discipline) && match(x));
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
      rows.push([position, x.tag, R.tax(x), norm(x.raw[1]), norm(R.grd(x)), R.disc(x), st, x.per_grd, exact, line, lastRev, lastStatus, R.sgp(x), norm(x.raw[5]), String(R.path(x)), R.line(x)]);
    }
    const docs = new Set(chosen.map((x) => revisionKey(x.raw)[0])).size, grds = new Set(chosen.map((x) => keyGrd(R.grd(x)))).size;
    const insights = [["info", "Identidade e ordem", `${docs} taxonomia(s) lógica(s). Ordem por número da GRD; não é uma data de emissão. ATUAL refere-se à última GRD global da taxonomia.`]];
    if (r.key === "tag" && docs > 1) insights.push(["warning", "TAG com múltiplos documentos", "A TAG normalizada corresponde a várias taxonomias. Não trate como um único relatório."]);
    if (!rows.length) insights.push(["warning", "Identificador não localizado", "Nenhuma ocorrência no recorte atual. Confira o código e a abrangência das fontes."]);
    return make(md, r, `Dossiê ${r.key.toUpperCase()} ${r.term.toUpperCase()} • ${rows.length} ocorrência(s) em ${grds} GRD(s)`,
      ["Posição", "TAG", "Taxonomia", "REV", "GRD", "Disciplina", "Situação", "Status desta GRD", "SIGEM • REV exata", "Linha SIGEM", "REV última SIGEM", "Status última linha SIGEM", "Status SGP", "Comentário GRD", "Arquivo original", "Linha de origem"], rows, {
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

// ---------------- resposta completa (assistente.answer) ----------------
export function responder(md, question, previous) {
  let r;
  try { r = parse(question, previous); } catch (e) {
    if (!(e instanceof Recusa)) throw e;
    const sug = e.sugestoes.length ? e.sugestoes : suggest(question);
    const unknown = (() => { try { return analyze(question)[1]; } catch { return []; } })();
    let advice = "Escolha uma das sugestões abaixo ou reformule a pergunta.";
    if (unknown.length && !e.sugestoes.length) advice = `Termos não interpretados com segurança: ${unknown.slice(0, 4).join(", ")}. ` + advice;
    return answer(md, null, e.message, [], [], { source: `Base publicada: ${md.m.consulta.loaded_at}`, advice, unavailable: true, actions: sug.slice(0, 3) });
  }
  return interpretar(execution(md, r), question);
}
export function interpretar(a, question) {
  if (!a.request || a.unavailable) return a;
  let detail = describe(a.request);
  const fixes = (() => { try { return analyze(question)[2]; } catch { return []; } })();
  if (fixes.length) detail += "  •  corrigido: " + fixes.slice(0, 3).map(([w, c]) => `${w} → ${c}`).join(", ");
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
