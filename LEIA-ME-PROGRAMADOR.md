# LPJ Tournament Desk — guia para quem vai programar

Plataforma de gestão de torneios da LPJ Sports (Luís Jasmins), feita a partir da app de reservas do Madeira Ladies Open 2026.
Cada torneio liga os módulos que quer: campos de treino, avisos, fotografias, equipa, caixa, shuttle, contas, desafio,
opiniões e, nos torneios sociais, a competição (quadros, ordem de jogos e resultados) e o Circuito Social de Níveis.

## Endereços

| O quê | Endereço |
| --- | --- |
| Página inicial (planos e checkout) | https://lpj-tournament-desk-teste.lpj-sports.workers.dev/ |
| Gestor da plataforma | https://lpj-tournament-desk-teste.lpj-sports.workers.dev/gestor |
| Torneio (jogadores/as) | https://lpj-tournament-desk-teste.lpj-sports.workers.dev/t/&lt;endereço&gt;/ |
| Painel do diretor | …/t/&lt;endereço&gt;/staff |
| Equipa | …/t/&lt;endereço&gt;/equipa |
| Página pública da competição | …/t/&lt;endereço&gt;/prova (com `?embed=1` aparece dentro do site) |
| Arbitragem (torneios sociais) | …/t/&lt;endereço&gt;/arbitragem |
| Dados do circuito para o site | …/api/circuito/&lt;época&gt; (ex.: 2027), lidos por https://www.lpjsports.pt/pages/circuito-social-de-niveis |
| App antiga do MLO 2026 | https://mlo-reservas.lpj-sports.workers.dev (ramo `main`) |

Torneios atuais: `madeiraladiesopen2026`, `lousadaindooropen2026` e `ccn` (Circuito Social de Níveis).
Os códigos de acesso não estão aqui: o Luís dá-os à parte.

## Código e publicação

- Repositório privado: https://github.com/luispjasmins-boop/mlo-reservas
  - ramo **`plataforma`** = LPJ Tournament Desk. Cada push publica o Worker **lpj-tournament-desk-teste** (ambiente `teste` do `wrangler.jsonc`).
  - ramo **`main`** = app do MLO 2026, Worker **mlo-reservas**. **Não se mexe** (regra do Luís).
- A publicação é feita pela Cloudflare ligada ao GitHub (as definições de build de cada Worker estão na Cloudflare, em Settings → Build).
- Alojamento: Cloudflare Workers + Durable Objects com SQLite (plano grátis). Atenção aos limites diários de leituras e escritas.
- `public/app.js` e `public/faturas-pdf.js` são gerados a partir de `client/` e **vão no commit**. Depois de mexer em `client/`, corre `node build.js` antes do commit.

## Correr no próprio computador

Precisa de Node 22.13 ou mais recente (usa `node:sqlite`).

```bash
npm install --no-save esbuild@0.28 react@19 react-dom@19 pdf-lib@1.17   # só para gerar o public/app.js
node build.js                                                          # client/ → public/app.js
npm test                                                               # testes (node:test)
GESTOR_CODE=teste-local node scripts/dev-plataforma.mjs                 # http://localhost:3999/gestor
```

Em http://localhost:3999/ fica a página dos planos; sem `STRIPE_SECRET_KEY` o checkout é de demonstração
(com `STRIPE_SECRET_KEY=sk_test_…` usa o Stripe em modo de teste).
O `scripts/dev-plataforma.mjs` imita o worker com tudo em memória (ao parar, os dados de ensaio desaparecem).
`npm start` (server/index.js) é o servidor antigo da app do MLO.

## Como está organizado

- `worker/index.js` — entrada na Cloudflare. `/gestor` e `/api/gestor/*` vão para o Durable Object **Plataforma**;
  `/t/<endereço>/…` vai para um Durable Object **Reservas** com o nome `t:<endereço>` (um por torneio);
  os endereços antigos do MLO vão para o Durable Object `mlo-2026` (modo «legacy»). `worker/sql-do.js` adapta o SQLite da Cloudflare.
- `server/plataforma.js` — gestor: criar, configurar, importar, mudar o endereço, arquivar torneios e gerar códigos de diretor.
- `server/torneio.js` — um torneio (configuração em `server/ctx.js`) e as rotas internas `/__plataforma/*`.
- Módulos do torneio (servidor → cliente):
  - `core.js` → `player.jsx`, `staff.jsx`: jogadores/as, campos e reservas, shuttle, avisos e fotografias (regras em `rules.js`);
  - `team.js` → `team.jsx`, `teamcampos.jsx`: equipa, turnos, caixa e desafio;
  - `acc.js` → `acc.jsx`, `faturas-pdf.js`: contas (faturas com fotografia ou PDF);
  - `feedback.js` (opiniões), `coaches.js` (treinadores), `custom.js` (módulos próprios), `lfp.js` («Procuro parceiro/a», com chat entre os dois);
  - `comp.js` → `comp.jsx`, `comp-print.js`: competição dos torneios sociais;
  - `circuito.js`: pontos e classificação do Circuito Social de Níveis (tabela da ATMAD);
  - `importar.js` + `tools/exportar-mlo.js`: passar uma prova da app do MLO para a Desk.
- Loja (página inicial): `server/planos.js` (os 3 planos: preço, módulos, máximo de campos — mudar um plano é só aqui),
  `server/loja.js` (pedidos, Stripe Checkout, aviso do Stripe e criação do torneio depois de pago) → `client/saas-v3.jsx`
  (planos) e `client/saas-v2.jsx` (checkout e página final com o endereço e o código do diretor). Testes: `test/loja.test.js`.
- Contas dos clubes (quem compra): `server/contas.js` → `client/conta.jsx` (página `/conta`). Sem palavra-passe: entra-se com
  um link enviado por email (15 minutos, uma vez só). A conta é o email: mostra os torneios e pagamentos da loja com esse
  email (também os de antes das contas), o código do diretor (com botão para um novo) e a identidade do clube para
  reutilizar. Os links e as sessões só se guardam como hash. Testes: `test/contas.test.js`.
- `client/gestor.jsx` — página do gestor. Textos em português e inglês em `client/i18n.js` e `client/comp-i18n.js`.
- `public/app.css` — estilos (cores da LPJ Sports).
- `test/` — testes de tudo o que está acima (`npm test`).
- `contas/`, `scripts/contas_turismo.py`, `server/acc-seed.js` — contas reais do MLO 2026 (faturas): **dados reais, não partilhar**.

## Segredos e variáveis (na Cloudflare, nunca no código)

- `PLATFORM_CODE` — código do gestor da plataforma (só o Luís o muda).
- `STAFF_CODE` — código do diretor na app antiga do MLO.
- Emails (se estiverem configurados): `RESEND_API_KEY`, `MAIL_FROM`, `MAIL_TO`, `MAIL_WEBHOOK_URL`, `MAIL_WEBHOOK_SECRET`.
- Loja: `STRIPE_SECRET_KEY` (segredo; no ambiente de teste, a chave `sk_test_…`) e `STRIPE_WEBHOOK_SECRET` (segredo do
  webhook do Stripe para `…/api/loja/webhook`, evento `checkout.session.completed`). `CHECKOUT_DEMO=1` (variável) liga um
  pagamento de demonstração sem Stripe, só para ensaios. Sem nenhum dos dois, a loja não aceita pedidos.
- Contas dos clubes: `RESEND_API_KEY` (o mesmo segredo dos emails) e `MAIL_FROM` (remetente de um domínio verificado no
  Resend, p. ex. `LPJ Tournament Desk <contas@lpjsports.pt>`). Sem `RESEND_API_KEY`, com `CHECKOUT_DEMO=1` e sem Stripe, o
  link de entrada aparece no ecrã (só para ensaios: assim qualquer pessoa entra em qualquer conta). Com o Stripe ligado isso
  nunca acontece: sem `RESEND_API_KEY` não há entrada na conta.
- `DEFAULT_TOURNAMENT` (variável) e `MLO_NOW` (só para testes de hora).

## Regras do Luís (valem sempre)

- Não mexer na app do MLO (ramo `main`).
- **Nada se apaga de vez**: reservas, turnos e viagens ficam anulados, pessoas ficam inativas e torneios ficam arquivados.
- Testar antes de publicar (`npm test` e ver as páginas no browser).
- Em todas as páginas e apps, **sempre**: a página usa a largura toda do ecrã, com colunas do mesmo tamanho; com menos zoom no browser aparecem mais colunas. No telemóvel fica numa coluna.
- Diz-se sempre «jogadores/as» («jogador/a», «parceiro/a», «vencedor/a»). Português de Portugal e inglês.
- Logótipo oficial da LPJ Sports e cores da LPJ Sports.
- Os códigos de acesso nunca se escrevem no código, nos ficheiros nem nas mensagens.
