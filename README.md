# GRD | Centro de Controle — consulta web

Site estático, somente leitura, que mostra a base publicada do GRD (Visão geral, Central de consulta e Pendências).

- Sem login, nada é exibido. Os dados ficam no Supabase, protegidos por login e por regras de acesso por papel.
- Este repositório **não contém dados** nem chaves secretas. `config.js` tem apenas o endereço do projeto e a chave **pública** (`sb_publishable_...`), feita para ser exposta em sites.
- Publicação: GitHub Pages (branch `main`, pasta raiz). As atualizações são enviadas por um script de publicação, num registro só por vez: antes de enviar, ele procura chaves e endereços internos nos arquivos e, se achar algum, não envia nada; depois, confere arquivo por arquivo no GitHub e no site no ar. O script nunca apaga arquivos do site.

Arquivos: `index.html`, `style.css`, `app.js` (telas e acesso), `esquema.js` (formato da base publicada), `config.js` (endereço público).
