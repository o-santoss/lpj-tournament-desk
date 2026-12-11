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

// Logótipo: se o ficheiro PNG/JPG/WebP já é pequeno (até ~690 KB), vai tal como está, sem passar pelo canvas (o
// Safari junta «ruído» anti-rastreio às imagens lidas do canvas, o que as faz crescer muito). Senão, o browser
// reduz a imagem antes de a enviar (o servidor aceita até ~950 KB em texto). Tenta PNG
// (mantém o fundo transparente) em tamanhos cada vez mais pequenos; WebP só se o browser o souber gerar (o Safari
// devolve PNG quando se pede WebP); JPEG só em último caso. Aceita PNG, JPG, WebP, SVG e GIF de qualquer tamanho.
const LOGO_TIPOS = /^image\/(png|jpeg|webp|svg\+xml|gif)$/;
export const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml,image/gif';
const LOGO_LIMITE = 940_000;
const DIRETO = /^image\/(png|jpeg|webp)$/;
const lerTal = (file) => new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(String(r.result || '')); r.onerror = falha; r.readAsDataURL(file); });
export function lerLogo(file) {
  return new Promise((resolve, reject) => {
    if (!file || !LOGO_TIPOS.test(file.type || '')) { reject({ code: 'loja_marca_logo' }); return; }
    if (DIRETO.test(file.type) && file.size <= 690_000) {
      lerTal(file).then((d) => {
        if (d.startsWith(`data:${file.type};base64,`) && d.length <= LOGO_LIMITE) resolve(d);
        else reduzir();
      }, reduzir);
      return;
    }
    reduzir();
    function reduzir() {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const w0 = img.naturalWidth || img.width || 480, h0 = img.naturalHeight || img.height || 480;
      const desenha = (max, fundo) => {
        const k = Math.min(1, max / Math.max(w0, h0));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
        const g = c.getContext('2d');
        if (fundo) { g.fillStyle = fundo; g.fillRect(0, 0, c.width, c.height); }
        g.drawImage(img, 0, 0, c.width, c.height);
        return c;
      };
      const ok = (d, tipo) => d && d.startsWith(`data:${tipo}`) && d.length <= LOGO_LIMITE;
      try {
        for (const max of [480, 400, 320, 256, 200]) {
          const c = desenha(max);
          const png = c.toDataURL('image/png');
          if (ok(png, 'image/png')) { resolve(png); return; }
          const webp = c.toDataURL('image/webp', 0.9);
          if (ok(webp, 'image/webp')) { resolve(webp); return; }
        }
        const jpg = desenha(320, '#ffffff').toDataURL('image/jpeg', 0.85);
        if (ok(jpg, 'image/jpeg')) { resolve(jpg); return; }
      } catch { /* imagem que o browser não deixa ler: cai no erro abaixo */ }
      reject({ code: 'loja_marca_logo' });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject({ code: 'loja_marca_logo' }); };
    img.src = url;
    }
  });
}
