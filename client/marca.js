// Identidade do clube (opção premium): as cores do clube passam para as variáveis do CSS (public/app.css) e o
// logótipo do clube substitui o da LPJ Sports no cabeçalho. Sem identidade, fica tudo como sempre.
import { FUNDOS } from '../server/planos.js';

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c) => `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };

// { accent, fundo } → variáveis do CSS
export function brandVars(brand) {
  if (!brand || !/^#[0-9a-f]{6}$/i.test(brand.accent || '')) return null;
  const a = rgb(brand.accent);
  const f = FUNDOS.find((x) => x.id === brand.fundo) || FUNDOS[0];
  return {
    '--copper': brand.accent,
    '--copper-2': toHex(mix(a, [255, 255, 255], 0.28)),
    '--copper-ink': lum(a) > 0.32 ? '#14110d' : '#ffffff',
    '--copper-rgb': a.join(', '),
    '--bg': f.bg, '--surface': f.surface, '--surface-2': f.surface2,
  };
}

export function applyBrand(brand, el = document.documentElement) {
  const v = brandVars(brand);
  if (!v) return false;
  for (const [k, x] of Object.entries(v)) el.style.setProperty(k, x);
  if (el === document.documentElement) {
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', v['--bg']);
  }
  return true;
}
