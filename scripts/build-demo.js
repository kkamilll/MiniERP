// Buduje demo na GitHub Pages: katalog dist/ z interfejsem, kodem API i SQLite w WebAssembly.
// Użycie: npm ci && npm run build-demo
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'dist');
const copy = (from, to = from) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });

fs.rmSync(OUT, { recursive: true, force: true });
copy('public', '.');
copy('src');
copy('demo');
copy('scripts/seed-demo.js');
for (const f of ['sql-wasm.js', 'sql-wasm.wasm']) copy(`node_modules/sql.js/dist/${f}`, `demo/${f}`);
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

const modules = ['buffer', 'crypto', 'fs', 'os', 'path', 'sqlite', 'url', 'util', 'zlib'];
const importMap = JSON.stringify({ imports: Object.fromEntries(modules.map((m) => [`node:${m}`, './demo/node-shim.js'])) });
const hash = crypto.createHash('sha256').update(importMap).digest('base64');
const csp = [
  "default-src 'self'", `script-src 'self' 'wasm-unsafe-eval' 'sha256-${hash}'`, "style-src 'self'", "img-src 'self' data: blob:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
].join('; ');

const APP = '<script type="module" src="js/app.js"></script>';
const index = path.join(OUT, 'index.html');
const page = fs.readFileSync(index, 'utf8');
if (!page.includes(APP)) throw new Error('Nie znaleziono skryptu aplikacji w public/index.html');
fs.writeFileSync(index, page
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${csp}">`)
  .replace(APP, `<link rel="stylesheet" href="demo/demo.css">
  <script type="importmap">${importMap}</script>
  <script src="demo/sql-wasm.js"></script>
  <script type="module" src="demo/main.js"></script>`)
  .replace('</body>', `  <div class="demo-bar" id="demo-bar" hidden>Demo: dane są fikcyjne i znikają po odświeżeniu strony. Konta: admin, kierownik, pracownik, hasło: demo</div>\n</body>`));
console.log(`Demo gotowe: ${OUT}`);
