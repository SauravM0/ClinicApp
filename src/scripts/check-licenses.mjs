import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../node_modules/', import.meta.url));
const forbidden = [];
let scanned = 0;

function licenseOf(pkg) {
  if (!pkg.license) return '';
  return typeof pkg.license === 'string' ? pkg.license : (pkg.license.type ?? '');
}

function isForbidden(id) {
  // Block GPL and AGPL (strong copyleft). LGPL is reviewed separately and not auto-blocked here.
  return /(^|[^L])GPL/i.test(id) || /AGPL/i.test(id);
}

function inspect(packageDir) {
  let pkg;
  try { pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')); } catch { return; }
  scanned += 1;
  const id = licenseOf(pkg);
  if (isForbidden(id)) forbidden.push(`${pkg.name ?? packageDir} (${id})`);
}

let entries = [];
try { entries = readdirSync(root); } catch { console.error('node_modules not found; run npm install first.'); process.exit(1); }

for (const entry of entries) {
  if (entry === '.bin' || entry === '.cache' || entry.startsWith('.')) continue;
  const full = join(root, entry);
  if (!statSync(full).isDirectory()) continue;
  if (entry.startsWith('@')) {
    for (const child of readdirSync(full)) inspect(join(full, child));
  } else {
    inspect(full);
  }
}

console.log(`Scanned ${scanned} packages for license compatibility (Apache-2.0 project).`);
if (forbidden.length) {
  console.error('Forbidden GPL/AGPL dependencies detected:');
  for (const item of forbidden) console.error(`  - ${item}`);
  process.exit(1);
}
console.log('License gate PASSED: no GPL/AGPL dependencies found.');
