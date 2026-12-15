// Tutorial guiado do site: destaca cada parte da tela e explica o que ela faz.
// Abre sozinho no primeiro acesso deste aparelho e pelo botão "Tutorial" a qualquer momento.
const VISTO = "grd-web-tutorial-visto";

// alvo: seletor CSS do elemento destacado (sem alvo = balão no centro).
// area: área a abrir antes do passo. acao: função opcional executada antes de destacar.
// se: condição opcional (recebe as opções do tutorial); sem ela, o passo nem entra na conta.
const PASSOS = [
  { titulo: "Bem-vindo ao GRD na web", texto: "Este tutorial mostra, em poucos passos, como consultar a base do GRD pelo navegador ou pelo celular. Os dados são os mesmos do app e da nuvem. Consultas não alteram nada; ações (consolidar, planejamento, automações, backup) viram <b>pedidos</b> que o notebook executa com as regras do servidor. Use <b>Próximo</b> ou as setas do teclado; <b>Esc</b> fecha." },
  { area: "Início", alvo: "#lateral", titulo: "Barra de navegação", texto: "As mesmas áreas do app, nos mesmos grupos. <b>Clique no nome de um grupo</b> (a seta) para recolher ou abrir. Áreas <b>acesas</b> abrem aqui; as <b>apagadas</b> ou não fazem parte do seu perfil ou existem só no app instalado. Passe o mouse sobre uma área apagada para ver o motivo. O botão <b>Navegação</b> recolhe a barra." },
  { area: "Início", alvo: "#busca-global", titulo: "Pesquisa rápida", texto: "Digite uma TAG, um número de GRD ou parte da taxonomia e tecle <b>Enter</b>: a Central de consulta abre já filtrada. No computador, <b>Ctrl+K</b> leva direto para cá, de qualquer tela." },
  { area: "Início", alvo: ".conta", titulo: "Conta", texto: "Mostra seu usuário e perfil. Daqui você <b>recarrega a base</b> (para pegar a publicação mais recente), reabre este <b>tutorial</b> e <b>sai</b>. Sair também apaga o acesso lembrado neste aparelho." },
  { area: "Início", alvo: "[data-tour=inicio-estado]", titulo: "Situação da base", texto: "Quando a base foi consolidada e quando foi publicada na nuvem. A publicação automática roda a cada 30 minutos no expediente, só quando há mudança. O site confere sozinho, a cada 2 minutos, se saiu base nova e avisa aqui; o botão <b>⟳</b> confere na hora." },
  { area: "Início", alvo: "[data-tour=inicio-cartoes]", titulo: "Cartões clicáveis", texto: "Os números principais e, embaixo, a <b>variação desde o dia anterior</b> (▲ subiu, ▼ caiu), tirada dos Indicadores. <b>Clique num cartão</b> para abrir os registros correspondentes, por exemplo as reprovações atuais em Pendências." },
  { area: "Início", alvo: "[data-tour=inicio-modulos]", titulo: "Módulos do sistema", texto: "Atalhos para cada área, com uma linha do que ela faz; os de <b>Operação diária</b>, os mais usados, ficam maiores. Passe o mouse num módulo e clique na <b>estrela</b> para fixá-lo no <b>acesso rápido</b>, no alto da tela." },
  { area: "Início", alvo: "#rodape", titulo: "Barra de status", texto: "Embaixo de todas as telas: se a nuvem está respondendo (e em quanto tempo), se o <b>notebook está ligado</b> para executar os pedidos e qual base você está vendo. Quando sai base nova, ela avisa aqui; clique para carregar." },
  { area: "Início", alvo: "#volt-fab", se: (o) => o.comVolt, titulo: "Volt, o assistente", texto: "Este botão redondo abre o <b>Volt</b>, o assistente do GRD, por cima de qualquer tela: pergunte em português sobre a base publicada (por exemplo, <i>quantos reprovados tem na instrumentação?</i>) sem sair de onde está. A conversa é a mesma da área <b>Assistente Inteligente</b>, onde ela abre em tela cheia. No celular, o botão leva direto para lá." },
  { area: "Visão geral", alvo: "[data-tour=filtros]", titulo: "Visão geral: filtros", texto: "Escolha pasta, disciplina da taxonomia, situação atual, GRD ou um texto. <b>Todos os cartões e gráficos são recalculados</b> só com o que passa no filtro. Uma faixa âmbar avisa quando há filtro ativo; <b>Limpar filtros</b> volta ao total." },
  { area: "Visão geral", alvo: "[data-tour=visao-cartoes]", titulo: "Indicadores", texto: "Registros consolidados, taxonomias, GRDs e a situação na última GRD de cada taxonomia, com o percentual. Clique para abrir os registros." },
  { area: "Visão geral", alvo: ".rosca", titulo: "Gráficos que filtram", texto: "Passe o mouse para ver as quantidades. <b>Clique numa fatia ou na legenda</b> (por exemplo, Reprovadas) para filtrar a página inteira; clique de novo para tirar o filtro." },
  { area: "Visão geral", alvo: "[data-tour=saude]", titulo: "Saúde do sistema", texto: "Alertas, conflitos, erros de leitura e arquivos ausentes. Cada quadro abre a categoria correspondente em Pendências." },
  { area: "Central de consulta", alvo: "[data-tour=filtros]", titulo: "Central de consulta", texto: "Pesquise por taxonomia, TAG ou comentário, ou pela GRD exata, e combine com disciplina e status. Por padrão, os registros em conflito ficam de fora, como no app; marque <b>Incluir conflitantes</b> para vê-los." },
  { area: "Central de consulta", alvo: "#caixa", titulo: "Resultados", texto: "As mesmas colunas do app. <b>Clique numa linha</b> para ver o detalhe completo logo abaixo. Na tela do celular, arraste a tabela para o lado para ver todas as colunas." },
  { area: "Central de consulta", alvo: "[data-tour=contagem]", titulo: "Contagem e páginas", texto: "Quantos registros passam no filtro. Resultados grandes são mostrados em páginas de 200: use <b>Anterior</b> e <b>Próxima</b>." },
  { area: "Pendências", alvo: "[data-tour=filtros]", titulo: "Central de pendências", texto: "Começa em <b>Operacionais</b>: reprovações, itens em análise e status a revisar. Troque a categoria para ver alertas técnicos, como conflitos ou arquivos ausentes, e filtre por disciplina ou texto." },
  { area: "Pendências", alvo: "#caixa", titulo: "Detalhe da pendência", texto: "Clique numa pendência para ver a situação, a GRD e o comentário completo." },
  { titulo: "Pronto!", texto: "Na tela de entrada, a opção <b>Lembrar meu acesso neste aparelho</b> evita digitar a senha toda vez. Use-a só no seu celular ou computador pessoal. Você pode rever este tutorial quando quiser pelo botão <b>Tutorial</b> no topo." },
];

let indice = 0, irPara = null, camada = null, passos = PASSOS;

export function iniciarTutorial(navegar, opcoes = {}) {
  if (opcoes.automatico && localStorage.getItem(VISTO)) return;
  irPara = navegar;
  passos = PASSOS.filter((p) => !p.se || p.se(opcoes));
  indice = 0;
  montar();
  mostrar();
}

function montar() {
  fechar(false);
  camada = document.createElement("div");
  camada.className = "tour";
  camada.innerHTML = `<div class="tour-foco"></div>
    <div class="tour-balao" role="dialog" aria-modal="true" aria-labelledby="tour-tit">
      <div class="tour-topo"><span class="tour-passo"></span><button class="tour-x" title="Fechar (Esc)" aria-label="Fechar">×</button></div>
      <h3 id="tour-tit"></h3><p></p>
      <div class="tour-pontos"></div>
      <div class="tour-botoes"><button class="btn tour-pular">Pular tutorial</button><span class="esp"></span>
        <button class="btn tour-ant">Anterior</button><button class="btn primario tour-prox">Próximo</button></div>
    </div>`;
  document.body.appendChild(camada);
  camada.querySelector(".tour-x").onclick = () => fechar(true);
  camada.querySelector(".tour-pular").onclick = () => fechar(true);
  camada.querySelector(".tour-ant").onclick = () => ir(-1);
  camada.querySelector(".tour-prox").onclick = () => (indice >= passos.length - 1 ? fechar(true) : ir(1));
  addEventListener("keydown", teclas);
  addEventListener("resize", posicionar);
}

function teclas(e) {
  if (!camada) return;
  if (e.key === "Escape") fechar(true);
  else if (e.key === "ArrowRight") indice >= passos.length - 1 ? fechar(true) : ir(1);
  else if (e.key === "ArrowLeft") ir(-1);
}

function ir(delta) {
  indice = Math.max(0, Math.min(passos.length - 1, indice + delta));
  mostrar();
}

function mostrar() {
  const p = passos[indice];
  const atual = document.getElementById("trilha")?.textContent || "";
  if (p.area && !atual.endsWith(p.area.toUpperCase())) irPara(p.area);
  const balao = camada.querySelector(".tour-balao");
  camada.querySelector(".tour-passo").textContent = `TUTORIAL • PASSO ${indice + 1} DE ${passos.length}`;
  camada.querySelector("h3").textContent = p.titulo;
  camada.querySelector("p").innerHTML = p.texto;
  camada.querySelector(".tour-pontos").innerHTML = passos.map((_, i) => `<i class="${i === indice ? "on" : i < indice ? "feito" : ""}"></i>`).join("");
  camada.querySelector(".tour-ant").disabled = indice === 0;
  camada.querySelector(".tour-prox").textContent = indice === passos.length - 1 ? "Concluir" : "Próximo";
  // Visível = tem caixa na tela (vale também para o que fica fixo no canto, como o botão do Volt).
  const alvo = p.alvo && [...document.querySelectorAll(p.alvo)].find((el) => el.getClientRects().length > 0);
  camada.classList.toggle("sem-alvo", !alvo);
  camada._alvo = alvo || null;
  if (alvo) alvo.scrollIntoView({ block: "nearest", inline: "nearest" });
  requestAnimationFrame(posicionar);
  balao.querySelector(".tour-prox").focus();
}

function posicionar() {
  if (!camada) return;
  const foco = camada.querySelector(".tour-foco"), balao = camada.querySelector(".tour-balao");
  const alvo = camada._alvo, vw = innerWidth, vh = innerHeight, m = 12;
  if (!alvo) {
    foco.style.cssText = "left:50%;top:50%;width:0;height:0";
    balao.style.left = Math.max(m, (vw - balao.offsetWidth) / 2) + "px";
    balao.style.top = Math.max(m, (vh - balao.offsetHeight) / 2) + "px";
    return;
  }
  const r = alvo.getBoundingClientRect();
  const x = Math.max(4, r.left - 6), y = Math.max(4, r.top - 6);
  const w = Math.min(vw - 8, r.right + 6) - x, h = Math.min(vh - 8, r.bottom + 6) - y;
  foco.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
  const bw = balao.offsetWidth, bh = balao.offsetHeight;
  let left, top;
  if (vh - (y + h) >= bh + m) { top = y + h + m; left = x; }                 // abaixo
  else if (y >= bh + m) { top = y - bh - m; left = x; }                      // acima
  else if (vw - (x + w) >= bw + m) { left = x + w + m; top = y; }            // à direita
  else if (x >= bw + m) { left = x - bw - m; top = y; }                      // à esquerda
  else { left = (vw - bw) / 2; top = vh - bh - m; }                         // sobreposto, no rodapé
  balao.style.left = Math.min(Math.max(m, left), vw - bw - m) + "px";
  balao.style.top = Math.min(Math.max(m, top), vh - bh - m) + "px";
}

function fechar(marcarVisto) {
  if (marcarVisto) localStorage.setItem(VISTO, "1");
  removeEventListener("keydown", teclas);
  removeEventListener("resize", posicionar);
  camada?.remove();
  camada = null;
}
