// Junta todas as faturas (fotografias e PDF) num só PDF A4, para imprimir de uma vez.
// É um ficheiro à parte (public/faturas-pdf.js), carregado só quando a direção carrega em «Imprimir todas as faturas».
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const A4 = [595.28, 841.89];
const M = 28;
// A letra-padrão do PDF só tem os caracteres ocidentais: o que não existir sai como «?»
const safe = (s) => String(s).replace(/[−–—]/g, '-').replace(/[\r\n\t]+/g, ' ').replace(/[^\x20-\x7e\xa0-\xff€]/g, '?');
function fitText(font, text, size, maxW) {
  const full = safe(text);
  if (font.widthOfTextAtSize(full, size) <= maxW) return full;
  let n = full.length;
  while (n > 1 && font.widthOfTextAtSize(`${full.slice(0, n)}...`, size) > maxW) n -= 1;
  return `${full.slice(0, n).trimEnd()}...`;
}

// items: [{ label, bytes (Uint8Array), type }] → { blob, pages, failed: [label] }
window.LPJFaturasPdf = async function build(items, onStep) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const failed = [];
  let n = 0;
  for (const it of items) {
    n += 1;
    if (onStep) onStep(n, items.length);
    try {
      if (it.type === 'application/pdf') {
        const src = await PDFDocument.load(it.bytes, { ignoreEncryption: true });
        const pages = await doc.copyPages(src, src.getPageIndices());
        pages.forEach((p, i) => {
          doc.addPage(p);
          if (i === 0) {
            const tag = fitText(font, it.label, 7, p.getWidth() - 16);
            p.drawText(tag, { x: 8, y: p.getHeight() - 11, size: 7, font, color: rgb(0.35, 0.35, 0.35) });
          }
        });
      } else {
        const img = it.type === 'image/png' ? await doc.embedPng(it.bytes) : await doc.embedJpg(it.bytes);
        const page = doc.addPage(A4);
        page.drawText(fitText(font, it.label, 10, A4[0] - 2 * M), { x: M, y: A4[1] - M - 8, size: 10, font, color: rgb(0, 0, 0) });
        const maxW = A4[0] - 2 * M;
        const maxH = A4[1] - 2 * M - 22;
        const k = Math.min(maxW / img.width, maxH / img.height);
        const w = img.width * k;
        const h = img.height * k;
        page.drawImage(img, { x: (A4[0] - w) / 2, y: A4[1] - M - 22 - h, width: w, height: h });
      }
    } catch {
      failed.push(it.label);
      const page = doc.addPage(A4);
      page.drawText(fitText(font, it.label, 10, A4[0] - 2 * M), { x: M, y: A4[1] - M - 8, size: 10, font, color: rgb(0, 0, 0) });
      page.drawText('Este ficheiro nao pode ser juntado. Abrir e imprimir a parte.', { x: M, y: A4[1] - M - 40, size: 11, font, color: rgb(0.6, 0, 0) });
    }
  }
  const bytes = await doc.save();
  return { blob: new Blob([bytes], { type: 'application/pdf' }), pages: doc.getPageCount(), failed };
};
