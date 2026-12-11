// Configuração do torneio: Madeira Ladies Open 2026, Quinta Magnólia (Funchal).
export const TZ = 'Atlantic/Madeira';
export const DAYS = [
  '2026-11-13', // sexta-feira antes do torneio: já há campos de treino
  '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18',
  '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22',
];
export const COURTS = [1, 2, 3, 4];
export const BLOCK = 30; // minutos por bloco
export const PAIRS_PER_BLOCK = 2; // duas duplas por campo e bloco (até 4 jogadoras)
export const DAILY_MAX = 60; // minutos de treino por jogadora e dia
export const EARLIEST = 6 * 60; // primeiro bloco possível (06:00)
export const LATEST = 23 * 60; // último fim possível (23:00)
export const SLOT_TYPES = ['open', 'first', 'match', 'closed'];
export const SESSION_DAYS = 21;

// Shuttle: dias em que pode haver viagens (chegadas antes do torneio e partidas depois da final)
export const SHUTTLE_DAYS = Array.from({ length: 15 }, (_, i) => `2026-11-${String(10 + i).padStart(2, '0')}`); // 10 a 24 nov
export const SHUTTLE_DEFAULT = { driver: 'Cindi Neves', phone: '+351 912 898 858', note: '' };
export const SHUTTLE_SEATS = 4; // lugares por carro (o staff pode mudar em cada viagem)
export const SHUTTLE_MAX_PENDING = 3; // pedidos de viagem extra por responder, por jogadora
