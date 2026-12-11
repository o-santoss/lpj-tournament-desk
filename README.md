# Reservas de campos de treino — Madeira Ladies Open 2026

Quinta Magnólia, Funchal · 14 a 22 de novembro de 2026 (treinos desde sexta, dia 13) · hora da Madeira · português e inglês.
Desenvolvido por LPJSPORTS.PT.

- `/` — jogadoras: entram com o código individual, veem os dias publicados, reservam e veem as suas reservas.
- `/equipa` — equipa do torneio: entra com o código da equipa e vê o horário (welcome desk, juízes de linha, apanha-bolas, staff fora).
- `/staff` — organização: código próprio (variável `STAFF_CODE`); horários por campo, «Só 1.º treino», jogos,
  fechados, rascunho/online por dia, todas as reservas (alterar, cancelar, aquecimento com treinador) e jogadoras/códigos.

## Regras (validadas no servidor)
4 campos, blocos de 30 min, 2 duplas por campo e bloco; até 60 min por jogadora e dia (conta para as duas);
30 min com parceira obrigatória; 2.ª reserva em separado só depois de terminar o 1.º treino;
60 min = 2 blocos seguidos no mesmo campo, confirmados em conjunto (pode mudar a parceira na 2.ª meia hora);
«Só 1.º treino» só para duplas sem treino nesse dia; nunca a mesma jogadora em dois sítios ao mesmo tempo.

## Técnica
- Ecrã em React (`client/`), gerado em `public/app.js` com `npm run build`.
- Servidor em JavaScript (`server/`): o núcleo (`core.js`, `rules.js`) é o mesmo no Node e na Cloudflare.
- Base de dados SQL (SQLite): na Cloudflare, um Durable Object com SQLite (`worker/`); no computador, o SQLite do Node 22.
- Alojamento grátis na Cloudflare (`wrangler.jsonc`): o código do staff fica na variável secreta `STAFF_CODE`.
- Testes: `npm test` (44 testes: regras, os três casos pedidos e o adaptador da Cloudflare).
- No computador: `npm start` (Node 22), abre em http://localhost:3000.
