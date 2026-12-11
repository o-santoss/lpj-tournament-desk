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
console.log('public/app.js e public/faturas-pdf.js gerados');
