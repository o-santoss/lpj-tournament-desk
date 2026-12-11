// Gera public/app.js a partir de client/ (React + esbuild). O servidor não precisa de nada disto para correr.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let esbuild;
try { esbuild = require('esbuild'); } catch { esbuild = require('/opt/npm-tools/node_modules/esbuild'); }
await esbuild.build({
  entryPoints: ['client/main.jsx'],
  bundle: true,
  minify: true,
  sourcemap: false,
  target: ['es2020', 'safari15'],
  jsx: 'automatic',
  outfile: 'public/app.js',
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: ['/opt/npm-tools/node_modules'],
  legalComments: 'none',
});
// Juntar faturas num PDF: ficheiro à parte, só carregado quando é preciso (não pesa na app)
await esbuild.build({
  entryPoints: ['client/faturas-pdf.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020', 'safari15'],
  outfile: 'public/faturas-pdf.js',
  nodePaths: ['/opt/npm-tools/node_modules'],
  legalComments: 'none',
});
// index.html pede app.js e app.css com a marca do conteúdo (?v=…): cada versão nova chega logo a todos os browsers
const { createHash } = await import('node:crypto');
const fs = await import('node:fs');
const marca = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 10);
const html = fs.readFileSync('public/index.html', 'utf8')
  .replace(/href="\/app\.css(\?v=[0-9a-f]+)?"/, `href="/app.css?v=${marca('public/app.css')}"`)
  .replace(/src="\/app\.js(\?v=[0-9a-f]+)?"/, `src="/app.js?v=${marca('public/app.js')}"`);
fs.writeFileSync('public/index.html', html);
console.log('public/app.js e public/faturas-pdf.js gerados');
