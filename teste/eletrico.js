// GRD | Centro de Controle — efeito elétrico no logotipo, em JavaScript puro + WebGL2 (sem bibliotecas).
// Reescrito a partir do funcionamento do ElectricLogo (React Bits), com os mesmos parâmetros do exemplo
// pedido: o desenho do logotipo vira um campo de distância (calculado uma vez); a cada quadro um
// shader desenha "fios" de energia que seguem o contorno deformado por ruído, com brilho, cintilação,
// arcos que saltam entre pontos da borda e mais energia perto do cursor. Sem WebGL2 não faz nada: o
// logotipo fica como está. Pausa sozinho fora da tela e com a aba em segundo plano.

// Valores do exemplo, suavizados: mais lento, menos estalo, cintilação, brilho e arcos.
// (Originais: estalo 1.5, arcos 1, velocidade 2.5, intensidade 1, brilho 1, cintilar 0.6, cursorIntensidade 0.75.)
// Cores no âmbar do site (--amber #F5A524; o núcleo é o mesmo tom clareado). O exemplo usava lilás #ecc7ff/#ad6dff.
const PADRAO = {
  cor: "#FBD79D", brilhoCor: "#F5A524", fios: 4, curva: 0.6, estalo: 1.1, arcos: 0.6, velocidade: 1.8, interativo: true,
  intensidade: 0.85, brilho: 0.85, espessura: 1.5, cintilar: 0.35, cursorIntensidade: 0.6, cursorRaio: 100, margem: 24,
};
const RASTER = 256, MAX_ARCOS = 5, INF = 1e20, PERIODO = 4096;

const VERTICES = `#version 300 es
in vec2 pos;
void main() { gl_Position = vec4(pos, 0.0, 1.0); }`;

const FRAGMENTOS = `#version 300 es
precision highp float;
uniform vec2 uTam;          // canvas em px CSS
uniform float uDpr, uTempo, uPresenca, uRespira;
uniform sampler2D uCampo;   // distância assinada em px do raster (negativa dentro)
uniform vec2 uCampoTam, uOrigem, uEscala;
uniform float uUnid;        // 1% do maior lado do logotipo, em px CSS
uniform vec3 uCor, uBrilhoCor;
uniform float uIntens, uBrilho, uEsp, uFios, uCurva, uEstalo, uTinta;
uniform vec3 uCursor;       // x, y (px CSS), força
uniform float uCursorRaio;
uniform vec4 uFio[6];       // por fio: inchaço, visibilidade, faísca
uniform vec4 uArcoAB[5];    // A.xy, B.xy (px CSS)
uniform vec4 uArcoInfo[5];  // curvatura (px), semente, intensidade
out vec4 saida;

uint mistura(uint x) {
  x ^= x >> 16u; x *= 0x7feb352du;
  x ^= x >> 15u; x *= 0x846ca68bu;
  x ^= x >> 16u; return x;
}
vec2 gradiente(vec2 c) {
  uvec2 k = uvec2(c);
  uint h = mistura(k.x * 1597334677u ^ mistura(k.y + 0x9E3779B9u));
  return vec2(float(h & 0xffffu), float(h >> 16u)) / 32767.5 - 1.0;
}
// Ruído de gradiente com interpolação de quinto grau, aproximadamente entre -1 e 1.
float ruido(vec2 p) {
  p += 16384.0;
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(gradiente(i), f);
  float b = dot(gradiente(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(gradiente(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(gradiente(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return 1.2 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Distância ao contorno em px CSS; fora da textura, soma a distância até a borda dela.
float campo(vec2 p) {
  vec2 q = (p - uOrigem) / uEscala;
  vec2 qc = clamp(q, vec2(0.5), uCampoTam - 0.5);
  float d = texture(uCampo, qc / uCampoTam).r;
  return (d + length(q - qc)) * 0.5 * (uEscala.x + uEscala.y);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uTam.y * uDpr - gl_FragCoord.y) / uDpr;
  float t = uTempo;
  float base = campo(p), borda = abs(base);
  float dc = length(p - uCursor.xy);
  float calor = min(uCursor.z * exp(-dc * dc / (uCursorRaio * uCursorRaio)), 2.0);
  float alcance = (uUnid * uCurva * 16.0 + 3.0 * uEstalo) * (1.0 + 0.9 * min(calor, 1.0)) + 20.0 * uEsp + 8.0;
  float some = smoothstep(alcance, 0.55 * alcance, borda);
  float qtd = min(uFios + 2.5 * calor, 6.0);
  float neblina = uBrilho * (1.0 + calor) * (1.0 - 0.7 * uTinta);
  vec2 qn = p / uUnid;
  vec3 luz = vec3(0.0);
  float energia = 0.0, quente = 0.0;

  // Fios: o contorno deslocado por um balanço largo (curva) e um enrugado fino (estalo).
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec4 fio = uFio[i];
    float presente = clamp(qtd - fi, 0.0, 1.0);
    float lider = i == 0 ? 1.0 : 0.0;
    vec2 s = vec2(fi * 17.31 + 3.7, fi * 9.73 + 1.3);
    float a = ruido(qn * 0.028 + t * vec2(0.29, 0.21) + s);
    float b = ruido(qn * 0.085 + 0.4 * a + t * vec2(0.83, 0.61) + s * 1.7);
    float c = ruido(p / 9.0 + 0.6 * b + t * vec2(1.9, 1.3) + s * 2.3);
    float d = ruido(p / 4.1 + t * vec2(2.7, 2.2) + s * 3.1);
    float balanco = (a * uCurva * 8.0 + b * uCurva * 3.2) * uUnid;
    float f = base + balanco + (c + 0.35 * d) * uEstalo * 1.5;
    float g = max(length(vec2(dFdx(f), dFdy(f))) * uDpr, 0.3);
    float linha = f / g;
    float espalha = base + balanco;
    float w = uEsp * mix(0.5, 1.0, lider) * (0.5 + fio.x);
    float peso = max(fio.y, 0.85 * calor) * fio.z * some * presente * (0.7 + 0.6 * fio.x);
    float nucleo = exp(-linha * linha / (0.5 * w * w)) + 0.6 * exp(-abs(espalha) / (2.2 * w));
    float halo = 0.5 * exp(-abs(espalha) / (4.5 * w));
    vec3 traco = mix(uCor, uBrilhoCor, 0.65 * uTinta * (1.0 - lider));
    luz += (traco * nucleo + uBrilhoCor * halo * neblina) * peso;
    energia += (nucleo + halo * neblina) * peso;
    quente += exp(-linha * linha / (0.16 * w * w)) * lider * peso;
  }

  // Brilho difuso em volta do desenho.
  float aura = (0.16 * exp(-borda / (3.0 * uUnid + 3.0)) + 0.08 * exp(-borda / (12.0 * uUnid + 8.0)))
             * (1.0 - 0.65 * uTinta) * uBrilho * (1.0 + 1.2 * calor);
  luz += uBrilhoCor * aura;
  energia += aura;

  // Arcos: saltos curtos entre dois pontos da borda, com zigue-zague em três oitavas.
  for (int k = 0; k < 5; k++) {
    vec4 inf = uArcoInfo[k];
    if (inf.z <= 0.0) continue;
    vec4 ab = uArcoAB[k];
    vec2 e = ab.zw - ab.xy;
    float len = max(length(e), 0.001);
    vec2 dir = e / len, nrm = vec2(-dir.y, dir.x), r = p - ab.xy;
    float s = dot(r, dir), h = dot(r, nrm);
    float afina = sin(3.14159265 * clamp(s / len, 0.0, 1.0));
    float jag = 0.0, amp = uEstalo * (1.5 + 0.05 * len), onda = max(0.3 * len, 14.0);
    for (int o = 0; o < 3; o++) {
      jag += amp * ruido(vec2(s / onda + inf.y * 13.0 + t * 1.7, inf.y * 7.0 + float(o) * 3.3));
      onda *= 0.42; amp *= 0.4;
    }
    float alem = max(-s, 0.0) + max(s - len, 0.0);
    for (int passo = 0; passo < 2; passo++) {
      float w = passo == 0 ? 0.9 * uEsp : 0.6 * uEsp;
      float forca = (passo == 0 ? 1.0 : 0.45) * inf.z;
      float gap = length(vec2(alem, h - (inf.x + jag * (passo == 0 ? 1.0 : 1.5)) * afina));
      float nucleo = exp(-gap * gap / (0.5 * w * w)) + 0.6 * exp(-gap / (2.2 * w));
      float halo = 0.5 * exp(-gap / (4.5 * w));
      luz += (uCor * nucleo + uBrilhoCor * halo * neblina) * forca;
      energia += (nucleo + halo * neblina) * forca;
    }
  }

  // Ganho menor no fundo escuro: num logotipo pequeno os fios ficam juntos e a luz somada estouraria em branco.
  float ganho = uIntens * uRespira * (1.0 + 0.45 * calor) * mix(0.82, 1.4, uTinta);
  luz *= uPresenca; energia *= uPresenca;
  float alfa = 1.0 - exp(-energia * ganho);
  // Fundo escuro: luz somada (vira branco no centro). Fundo claro ("tinta"): cor sólida do traço.
  vec3 cor = mix(1.0 - exp(-luz * ganho), alfa * luz / max(energia, 0.0001), uTinta);
  cor = mix(cor, vec3(alfa), clamp(0.85 * quente * uPresenca * uTinta, 0.0, 1.0));
  vec2 mb = min(p, uTam - p);
  float bordaCanvas = smoothstep(0.0, 10.0, min(mb.x, mb.y));
  saida = vec4(min(cor, vec3(alfa)), alfa) * bordaCanvas;
}`;

const hexRgb = (h) => { const n = parseInt(String(h).replace("#", ""), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const suave = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const acaso = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
// Ruído 1D suave (entre -1 e 1) para os valores que são iguais na tela toda (um por fio).
const ruido1 = (x) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return (acaso(i) + (acaso(i + 1) - acaso(i)) * u) * 2 - 1; };

// Distância euclidiana exata (Felzenszwalb e Huttenlocher), uma linha ou coluna por vez.
function edt1d(grade, inicio, passo, n, f, v, z) {
  v[0] = 0; z[0] = -INF; z[1] = INF; f[0] = grade[inicio];
  for (let q = 1, k = 0, s = 0; q < n; q++) {
    f[q] = grade[inicio + q * passo];
    const q2 = q * q;
    do { const r = v[k]; s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grade[inicio + q * passo] = f[r] + (q - r) * (q - r);
  }
}
function edt(grade, w, h) {
  const n = Math.max(w, h), f = new Float64Array(n), v = new Uint16Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) edt1d(grade, x, w, h, f, v, z);
  for (let y = 0; y < h; y++) edt1d(grade, y * w, 1, w, f, v, z);
}

// Desenha a máscara num canvas e calcula o campo de distância assinado (px do raster) e os pontos da borda.
function tracar(mascara) {
  const k = RASTER / Math.max(mascara.largura, mascara.altura);
  const rw = Math.round(mascara.largura * k), rh = Math.round(mascara.altura * k);
  const pad = Math.ceil(Math.max(rw, rh) * 0.25) + 2, W = rw + 2 * pad, H = rh + 2 * pad;
  const tela = document.createElement("canvas");
  tela.width = W; tela.height = H;
  const ctx = tela.getContext("2d", { willReadFrequently: true });
  ctx.setTransform(k, 0, 0, k, pad, pad);
  ctx.fillStyle = ctx.strokeStyle = "#fff";
  mascara.desenhar(ctx);
  const px = ctx.getImageData(0, 0, W, H).data;
  const fora = new Float64Array(W * H), dentro = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const a = px[i * 4 + 3] / 255;
    if (a >= 1) { fora[i] = 0; dentro[i] = INF; }
    else if (a <= 0) { fora[i] = INF; dentro[i] = 0; }
    else { const d = 0.5 - a; fora[i] = d > 0 ? d * d : 0; dentro[i] = d < 0 ? d * d : 0; }
  }
  edt(fora, W, H); edt(dentro, W, H);
  const campo = new Float32Array(W * H), pontos = [];
  for (let i = 0; i < W * H; i++) {
    const d = Math.sqrt(fora[i]) - Math.sqrt(dentro[i]);
    campo[i] = d;
    if (Math.abs(d) < 0.7) pontos.push(i % W + 0.5, Math.floor(i / W) + 0.5);
  }
  // No máximo ~2000 pontos para sortear os arcos.
  const passo = Math.max(1, Math.ceil(pontos.length / 2 / 2000)), poucos = [];
  for (let i = 0; i < pontos.length; i += 2 * passo) poucos.push(pontos[i], pontos[i + 1]);
  return { campo, W, H, rw, rh, pad, pontos: poucos };
}

function compilar(gl, tipo, fonte) {
  const s = gl.createShader(tipo);
  gl.shaderSource(s, fonte);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
  return s;
}

// alvo: elemento onde o logotipo está desenhado. mascara: { largura, altura, desenhar(ctx) } nas unidades do
// desenho (o que é pintado vira a forma contornada). opcoes: os parâmetros do PADRAO, mais "palco" (elemento
// posicionado que recebe o canvas; padrão: o pai do alvo). Devolve { parar() } ou null sem WebGL2.
export function eletrizar(alvo, mascara, opcoes = {}) {
  const op = { ...PADRAO, ...opcoes };
  const palco = op.palco || alvo.parentElement;
  const canvas = document.createElement("canvas");
  canvas.className = "eletrico";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return null;
  let prog, forma;
  try {
    forma = tracar(mascara);
    prog = gl.createProgram();
    gl.attachShader(prog, compilar(gl, gl.VERTEX_SHADER, VERTICES));
    gl.attachShader(prog, compilar(gl, gl.FRAGMENT_SHADER, FRAGMENTOS));
    gl.bindAttribLocation(prog, 0, "pos");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "programa");
  } catch (e) {
    console.warn("Efeito elétrico desativado:", e?.message || e);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, forma.W, forma.H, 0, gl.RED, gl.FLOAT, forma.campo);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.disable(gl.DEPTH_TEST);
  const U = {};
  for (const n of ["uTam", "uDpr", "uTempo", "uPresenca", "uRespira", "uCampo", "uCampoTam", "uOrigem", "uEscala", "uUnid", "uCor", "uBrilhoCor",
    "uIntens", "uBrilho", "uEsp", "uFios", "uCurva", "uEstalo", "uTinta", "uCursor", "uCursorRaio", "uFio", "uArcoAB", "uArcoInfo"]) U[n] = gl.getUniformLocation(prog, n);
  gl.uniform1i(U.uCampo, 0);
  gl.uniform2f(U.uCampoTam, forma.W, forma.H);
  gl.uniform3fv(U.uCor, hexRgb(op.cor));
  gl.uniform3fv(U.uBrilhoCor, hexRgb(op.brilhoCor));
  gl.uniform1f(U.uIntens, op.intensidade);
  gl.uniform1f(U.uBrilho, op.brilho);
  gl.uniform1f(U.uEsp, op.espessura);
  gl.uniform1f(U.uFios, Math.min(6, Math.max(1, Math.round(op.fios))));
  gl.uniform1f(U.uCurva, op.curva);
  gl.uniform1f(U.uEstalo, op.estalo);
  gl.uniform1f(U.uCursorRaio, op.cursorRaio);
  palco.appendChild(canvas);

  const lento = matchMedia("(prefers-reduced-motion: reduce)");
  let largura = 0, altura = 0, dpr = 1, origem = [0, 0], escala = [1, 1], tamLogo = 1;
  let tempo = 0, real = 0, ultimo = 0, progresso = 0, quadro = 0, visivel = true, vivo = true;
  let tinta = document.documentElement.dataset.tema === "claro" ? 1 : 0, tintaAlvo = tinta;
  const cursor = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, dentro: false, pot: 0 };
  const arcos = [], fio = new Float32Array(24), ab = new Float32Array(20), info = new Float32Array(20);

  function posicionar() {
    const rp = palco.getBoundingClientRect(), ra = alvo.getBoundingClientRect();
    if (!ra.width || !ra.height) return;
    const m = op.margem;
    largura = ra.width + 2 * m; altura = ra.height + 2 * m;
    Object.assign(canvas.style, {
      left: `${ra.left - rp.left - palco.clientLeft + palco.scrollLeft - m}px`, top: `${ra.top - rp.top - palco.clientTop + palco.scrollTop - m}px`,
      width: `${largura}px`, height: `${altura}px`,
    });
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(largura * dpr));
    canvas.height = Math.max(1, Math.round(altura * dpr));
    escala = [ra.width / forma.rw, ra.height / forma.rh];
    origem = [m - forma.pad * escala[0], m - forma.pad * escala[1]];
    tamLogo = Math.max(ra.width, ra.height);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.uTam, largura, altura);
    gl.uniform1f(U.uDpr, canvas.width / largura);
    gl.uniform2f(U.uOrigem, origem[0], origem[1]);
    gl.uniform2f(U.uEscala, escala[0], escala[1]);
    gl.uniform1f(U.uUnid, tamLogo / 100);
  }
  const campoEm = (x, y) => {
    const qx = (x - origem[0]) / escala[0], qy = (y - origem[1]) / escala[1];
    const cx = Math.min(forma.W - 1, Math.max(0, Math.floor(qx))), cy = Math.min(forma.H - 1, Math.max(0, Math.floor(qy)));
    return forma.campo[cy * forma.W + cx] + Math.hypot(qx - cx - 0.5, qy - cy - 0.5) * (cx === Math.floor(qx) && cy === Math.floor(qy) ? 0 : 1);
  };
  const pontoAoAcaso = () => { const i = (Math.random() * forma.pontos.length / 2 | 0) * 2; return [origem[0] + forma.pontos[i] * escala[0], origem[1] + forma.pontos[i + 1] * escala[1]]; };
  function novoArco(foco) {
    if (arcos.length >= MAX_ARCOS || !forma.pontos.length) return;
    let A = null;
    for (let k = 0; k < (foco ? 40 : 1) && !A; k++) { const c = pontoAoAcaso(); if (!foco || Math.hypot(c[0] - foco[0], c[1] - foco[1]) < op.cursorRaio) A = c; }
    if (!A) return;
    let B = null;
    for (let k = 0; k < 24 && !B; k++) { const c = pontoAoAcaso(), d = Math.hypot(c[0] - A[0], c[1] - A[1]); if (d >= 0.08 * tamLogo && d <= 0.3 * tamLogo) B = c; }
    if (!B) return;
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]), nx = -(B[1] - A[1]) / len, ny = (B[0] - A[0]) / len;
    const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, o = len * 0.35;
    const lado = Math.abs(campoEm(mx + nx * o, my + ny * o)) >= Math.abs(campoEm(mx - nx * o, my - ny * o)) ? 1 : -1;
    arcos.push({ A, B, curva: lado * len * (0.2 + 0.3 * Math.random()), semente: Math.random(), nasce: real, vida: 0.35 + 0.45 * Math.random() });
  }

  function desenhar(agora) {
    if (!vivo) return;
    quadro = visivel ? requestAnimationFrame(desenhar) : 0;
    const dt = ultimo ? Math.min(0.05, (agora - ultimo) / 1000) : 0;
    ultimo = agora;
    if (!largura) { posicionar(); if (!largura) return; }
    real += dt;
    progresso = Math.min(1, progresso + dt / 1.4);
    const presenca = suave(0, 1, progresso);
    const reduzido = lento.matches, cintilar = reduzido ? 0 : op.cintilar;
    tempo += dt * op.velocidade * (reduzido ? 0.2 : 1);
    if (tempo > PERIODO) tempo -= PERIODO;
    // Cursor: mola até a posição do ponteiro; a força sobe em ~0,3 s e cai em ~0,55 s.
    cursor.vx += ((cursor.ax - cursor.x) * 120 - cursor.vx * 19) * dt; cursor.x += cursor.vx * dt;
    cursor.vy += ((cursor.ay - cursor.y) * 120 - cursor.vy * 19) * dt; cursor.y += cursor.vy * dt;
    const ligado = cursor.dentro && op.interativo;
    cursor.pot += ((ligado ? 1 : 0) - cursor.pot) * (1 - Math.exp(-dt / (ligado ? 0.3 : 0.55)));
    tinta += (tintaAlvo - tinta) * (1 - Math.exp(-dt / 0.25));
    // Arcos: nascem ao acaso (e mais perto do cursor) e vivem de 0,35 a 0,8 s.
    for (let i = arcos.length - 1; i >= 0; i--) if (real - arcos[i].nasce > arcos[i].vida) arcos.splice(i, 1);
    if (presenca > 0.8) {
      const taxa = dt * op.velocidade * op.arcos;
      if (Math.random() < taxa * 2.2) novoArco(null);
      if (op.interativo && !reduzido && cursor.pot > 0.01 && Math.random() < taxa * 6 * cursor.pot * op.cursorIntensidade) novoArco([cursor.x, cursor.y]);
    }
    info.fill(0);
    arcos.forEach((a, i) => {
      ab.set([a.A[0], a.A[1], a.B[0], a.B[1]], i * 4);
      info.set([a.curva, a.semente, Math.sin(Math.PI * (real - a.nasce) / a.vida) * presenca, 0], i * 4);
    });
    for (let i = 0; i < 6; i++) {
      const incha = 0.5 + 0.5 * ruido1(tempo * 1.3 + i * 3.1 + 11);
      const vis = i === 0 ? 1 : 0.3 + 0.45 * suave(-0.3, 0.6, ruido1(tempo * 0.9 + i * 4.3 + 37));
      const faisca = 1 - 0.3 * cintilar * (0.5 + 0.5 * ruido1(tempo * 6 + i * 11 + 71));
      fio.set([incha, vis, faisca, 0], i * 4);
    }
    gl.uniform1f(U.uTempo, tempo);
    gl.uniform1f(U.uPresenca, presenca);
    gl.uniform1f(U.uRespira, 1 + 0.6 * cintilar * ruido1(tempo * 2.1 + 7));
    gl.uniform1f(U.uTinta, tinta);
    gl.uniform3f(U.uCursor, cursor.x, cursor.y, cursor.pot * op.cursorIntensidade);
    gl.uniform4fv(U.uFio, fio);
    gl.uniform4fv(U.uArcoAB, ab);
    gl.uniform4fv(U.uArcoInfo, info);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const retomar = () => { if (vivo && visivel && !quadro) { ultimo = 0; quadro = requestAnimationFrame(desenhar); } };

  const aoMover = (e) => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const dentro = x > -40 && y > -40 && x < r.width + 40 && y < r.height + 40;
    if (dentro && cursor.pot < 0.02) { cursor.x = x; cursor.y = y; cursor.vx = cursor.vy = 0; }
    cursor.ax = x; cursor.ay = y; cursor.dentro = dentro;
  };
  const aoSair = () => { cursor.dentro = false; };
  const aoTema = (e) => { tintaAlvo = e.detail === "claro" ? 1 : 0; };
  addEventListener("pointermove", aoMover, { passive: true });
  document.documentElement.addEventListener("pointerleave", aoSair);
  document.addEventListener("grd-tema", aoTema);
  const ro = new ResizeObserver(() => posicionar());
  ro.observe(palco); ro.observe(alvo);
  const io = new IntersectionObserver((es) => { visivel = es[es.length - 1].isIntersecting; if (visivel) { posicionar(); retomar(); } });
  io.observe(canvas);
  canvas.addEventListener("webglcontextlost", () => parar());
  posicionar();
  retomar();

  function parar() {
    vivo = false;
    cancelAnimationFrame(quadro);
    ro.disconnect(); io.disconnect();
    removeEventListener("pointermove", aoMover);
    document.documentElement.removeEventListener("pointerleave", aoSair);
    document.removeEventListener("grd-tema", aoTema);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
  }
  return { parar };
}
