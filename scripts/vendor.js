// Copie les bibliothèques tierces dans renderer/vendor
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const dst = path.join(root, 'renderer', 'vendor');
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(path.join(dst, 'pdfjs'), { recursive: true });
const pdfjs = path.join(root, 'node_modules', 'pdfjs-dist');
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) fs.copyFileSync(path.join(pdfjs, 'build', f), path.join(dst, 'pdfjs', f));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) fs.cpSync(path.join(pdfjs, d), path.join(dst, 'pdfjs', d), { recursive: true });
fs.copyFileSync(path.join(pdfjs, 'LICENSE'), path.join(dst, 'pdfjs', 'LICENSE'));
fs.copyFileSync(path.join(root, 'node_modules', 'pdf-lib', 'dist', 'pdf-lib.min.js'), path.join(dst, 'pdf-lib.min.js'));
console.log('vendor ok');
