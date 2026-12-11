import { makeApp } from './app.js';

const port = Number(process.env.PORT || 3000);
const { server } = makeApp();
server.listen(port, () => console.log(`[mlo] Reservas Madeira Ladies Open em http://localhost:${port}`));
