// annot-diff.mjs — compare two read-only dumps produced before/after an annotation repair.
//   node scripts/annot-diff.mjs <before-tags.json> <after-tags.json> [<before-netlist.json> <after-netlist.json>]
import fs from 'node:fs';

const [a, b, c, d] = process.argv.slice(2);
const A = JSON.parse(fs.readFileSync(a, 'utf8'));
const B = JSON.parse(fs.readFileSync(b, 'utf8'));

function per(t) {
  const m = {};
  let tot = 0;
  for (const w of t.wireAttrs || []) {
    for (const at of w.attrs || []) {
      if (at.key === 'Name' && at.valueVisible) { m[w.net] = (m[w.net] || 0) + 1; tot++; }
    }
  }
  return { m, tot };
}
const PA = per(A), PB = per(B);
console.log(`visible net-name tags: ${PA.tot} -> ${PB.tot} (delta ${PB.tot - PA.tot})`);
for (const k of Object.keys({ ...PA.m, ...PB.m }).sort()) {
  const delta = (PB.m[k] || 0) - (PA.m[k] || 0);
  if (delta) console.log(`  ${k.padEnd(12)} ${PA.m[k] || 0} -> ${PB.m[k] || 0}  (${delta > 0 ? '+' : ''}${delta})`);
}
const dup = [];
for (const w of B.wireAttrs || []) {
  const n = (w.attrs || []).filter((at) => at.key === 'Name' && at.valueVisible).length;
  if (n > 1) dup.push(`${w.net}x${n}`);
}
console.log('wires still carrying >1 visible tag:', dup.length ? dup.join(' ') : 'none');

if (c && d) {
  const N0 = JSON.parse(fs.readFileSync(c, 'utf8'));
  const N1 = JSON.parse(fs.readFileSync(d, 'utf8'));
  const k0 = Object.keys(N0.nets || {}).sort();
  const k1 = Object.keys(N1.nets || {}).sort();
  console.log(`nets: ${k0.length} -> ${k1.length}, same set: ${JSON.stringify(k0) === JSON.stringify(k1)}`);
  let diffs = 0;
  for (const k of k0) {
    const x = (N0.nets[k] || []).slice().sort().join(',');
    const y = (N1.nets[k] || []).slice().sort().join(',');
    if (x !== y) { diffs++; console.log(`DIFF ${k}\n  - ${x}\n  + ${y}`); }
  }
  const add = k1.filter((k) => !k0.includes(k));
  if (add.length) console.log('NEW nets:', add.join(' '));
  console.log(`net membership differences: ${diffs}`);
  console.log(`components: ${(N0.designators || []).length} -> ${(N1.designators || []).length}`);
}
