// Hora local da Madeira. Em testes, MLO_NOW=AAAA-MM-DDTHH:MM (hora da Madeira) fixa o «agora».
import { cfg } from './ctx.js';

// um formatador por fuso horário (cada torneio tem o seu)
const fmts = new Map();
function fmtFor(tz) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }));
  return fmts.get(tz);
}

let override = (typeof process !== 'undefined' && process.env && process.env.MLO_NOW) || null;
export function setNowOverride(v) { override = v || null; }

export function nowMadeira() {
  if (override) {
    const [d, t] = override.split('T');
    const [h, m] = (t || '00:00').split(':').map(Number);
    return { day: d, min: h * 60 + m };
  }
  const p = Object.fromEntries(fmtFor(cfg().tz).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

// Um bloco já começou (ou já passou)?
export function hasStarted(day, start, now = nowMadeira()) {
  if (day < now.day) return true;
  if (day > now.day) return false;
  return start <= now.min;
}

// O momento (dia, minuto) já chegou?
export function reached(day, minute, now = nowMadeira()) {
  if (day < now.day) return true;
  if (day > now.day) return false;
  return now.min >= minute;
}

export function hhmm(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isoNow() { return new Date().toISOString(); }
