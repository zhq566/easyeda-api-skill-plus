#!/usr/bin/env node
// Offline geometry auditor for an EasyEDA schematic page.
//
// Never talks to the bridge — it reads a JSON dump produced by
// `scripts/snippets/sch-geometry-dump.js` and rebuilds the electrical graph from
// raw segment geometry. This is the only way to answer "is every pin actually on
// the net I think it is" when the netlist exporter is unavailable.
//
// Usage:
//   node scripts/eda-exec.mjs scripts/snippets/sch-geometry-dump.js --out geom.json --unwrap
//   node scripts/sch-geometry-audit.mjs geom.json
//   node scripts/sch-geometry-audit.mjs geom.json --baseline golden.json
//   node scripts/sch-geometry-audit.mjs geom.json --json report.json
//
// Baseline format (`golden.json`, produced once from a known-good page):
//   { "nets": { "GND": ["C1.2","R5.2", ...], ... }, "floating": ["U1.23(PA13)", ...] }
//
// Exit code 1 when any hard problem is found, 0 otherwise — so it can be chained
// with `&&` in a verification pipeline.

import fs from 'node:fs';

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('usage: sch-geometry-audit.mjs <geom.json> [--baseline golden.json] [--json out.json] [--quiet]');
  process.exit(2);
}
const optBaseline = argv.includes('--baseline') ? argv[argv.indexOf('--baseline') + 1] : null;
const optJson = argv.includes('--json') ? argv[argv.indexOf('--json') + 1] : null;
const optQuiet = argv.includes('--quiet');

// ---------------------------------------------------------------- helpers
// Schematic coordinates are integers in theory, but primitive placement can carry
// float drift (930.0000000000001 vs 930) that would defeat exact vertex matching.
// Snap to 1e-3 — well below the 5-unit grid, well above the drift.
const R = (v) => Math.round(v * 1000) / 1000;
const key = (x, y) => `${R(x)},${R(y)}`;

const onSeg = (px, py, s) => {
  const x1 = R(s.x1), y1 = R(s.y1), x2 = R(s.x2), y2 = R(s.y2);
  px = R(px); py = R(py);
  if (x1 === x2 && y1 === y2) return px === x1 && py === y1;          // degenerate
  if (x1 === x2) return px === x1 && py >= Math.min(y1, y2) && py <= Math.max(y1, y2);
  if (y1 === y2) return py === y1 && px >= Math.min(x1, x2) && px <= Math.max(x1, x2);
  return false;                                                        // diagonal: never treated as touching
};

// ---------------------------------------------------------------- load
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const parts = raw.parts || [];
const wires = raw.wires || [];
const flags = raw.flags && raw.flags.length
  ? raw.flags
  : (raw.parts || []).filter((p) => !p.des && p.net);   // tolerate older dumps

const segs = [];
for (const w of wires) {
  const l = w.line || [];
  for (let i = 0; i + 3 < l.length; i += 2) {
    segs.push({ id: w.id, net: w.net || '', x1: l[i], y1: l[i + 1], x2: l[i + 2], y2: l[i + 3] });
  }
}

// ---------------------------------------------------------------- union-find over segments
const parent = new Map();
const find = (a) => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a, b); };

const touch = (a, b) => {
  const ka = [key(a.x1, a.y1), key(a.x2, a.y2)];
  const kb = [key(b.x1, b.y1), key(b.x2, b.y2)];
  if (ka.some((k) => kb.includes(k))) return true;
  return onSeg(b.x1, b.y1, a) || onSeg(b.x2, b.y2, a) || onSeg(a.x1, a.y1, b) || onSeg(a.x2, a.y2, b);
};

for (const s of segs) for (const k of [key(s.x1, s.y1), key(s.x2, s.y2)]) if (!parent.has(k)) parent.set(k, k);
for (const s of segs) union(key(s.x1, s.y1), key(s.x2, s.y2));
for (let i = 0; i < segs.length; i++) {
  for (let j = i + 1; j < segs.length; j++) {
    if (touch(segs[i], segs[j])) union(key(segs[i].x1, segs[i].y1), key(segs[j].x1, segs[j].y1));
  }
}

// net names per connected component (a component carrying 2 names = short)
const netOfRoot = new Map();
const addNet = (r, n) => {
  if (!n) return;
  const s = netOfRoot.get(r) || new Set();
  s.add(String(n).toUpperCase());
  netOfRoot.set(r, s);
};
for (const s of segs) addNet(find(key(s.x1, s.y1)), s.net);

// ---------------------------------------------------------------- flag attachment
// A net flag that touches no wire raises exactly one DRC fatalError. Verified
// experimentally: deleting such a flag decrements fatalError by 1, adding a
// 5-unit stub wire under it decrements it by 1.
const flagsReport = [];
for (const f of flags) {
  const k = key(f.x, f.y);
  let root = parent.has(k) ? find(k) : null;
  if (root === null) {
    const hit = segs.find((s) => onSeg(f.x, f.y, s));
    if (hit) root = find(key(hit.x1, hit.y1));
  }
  if (root === null) { if (!parent.has(k)) parent.set(k, k); root = find(k); }
  addNet(root, f.net);

  let nearest = null;
  for (const s of segs) {
    if (String(s.net).toUpperCase() !== String(f.net).toUpperCase()) continue;
    const d = Math.min(
      Math.abs(s.x1 - f.x) + Math.abs(s.y1 - f.y),
      Math.abs(s.x2 - f.x) + Math.abs(s.y2 - f.y)
    );
    if (nearest === null || d < nearest) nearest = d;
  }
  flagsReport.push({
    id: f.id, net: f.net, x: f.x, y: f.y,
    attached: root !== null && segs.some((s) => onSeg(f.x, f.y, s) || key(s.x1, s.y1) === k || key(s.x2, s.y2) === k),
    nearestSameNetWire: nearest
  });
}
const unattachedFlags = flagsReport.filter((f) => !f.attached);

// ---------------------------------------------------------------- pins
const pins = [];
for (const p of parts) if (p.des) for (const pin of p.pins || []) pins.push({ des: p.des, n: pin.n, nm: pin.nm, x: pin.x, y: pin.y });

const resolvePin = (p) => {
  const k = key(p.x, p.y);
  const nets = new Set();
  for (const s of segs) if (onSeg(p.x, p.y, s) && s.net) nets.add(String(s.net).toUpperCase());
  if (parent.has(k)) { const st = netOfRoot.get(find(k)); if (st) for (const n of st) nets.add(n); }
  return [...nets];
};

const dangling = [];
const multi = [];
const byNet = new Map();
for (const p of pins) {
  const label = `${p.des}.${p.n}`;
  const nets = resolvePin(p);
  if (nets.length === 0) dangling.push(label);
  else if (nets.length > 1) multi.push({ label, nets: nets.join('+'), x: p.x, y: p.y });
  else {
    const n = nets[0];
    if (!byNet.has(n)) byNet.set(n, []);
    byNet.get(n).push(label);
  }
}

// ---------------------------------------------------------------- hygiene: zero-length & retrace
let zeroSegs = 0;
const zeroWires = [];
let retraceWires = [];
for (const w of wires) {
  const l = w.line || [];
  let z = 0;
  for (let i = 0; i + 3 < l.length; i += 2) if (R(l[i]) === R(l[i + 2]) && R(l[i + 1]) === R(l[i + 3])) z++;
  if (z) { zeroSegs += z; zeroWires.push(w.id); }

  // a polyline that revisits a vertex implies a fold-back the client would normalise
  const seen = new Set();
  let retrace = false;
  for (let i = 0; i + 1 < l.length; i += 2) {
    const k = key(l[i], l[i + 1]);
    if (seen.has(k)) retrace = true;
    seen.add(k);
  }
  if (retrace) retraceWires.push(w.id);
}

// ---------------------------------------------------------------- different-net crossings
// Crossing is electrically harmless in EasyEDA (no junction is implied), but a
// collinear OVERLAP merges the two nets — that one is fatal.
const crossings = [];
const seenCross = new Set();
// A retracing polyline yields the same geometric crossing more than once; key by
// net pair + location so the report shows each physical crossing exactly once.
const pushCross = (c) => {
  const k = `${c.kind}|${[c.netA, c.netB].sort().join('|')}|${R(c.at[0])},${R(c.at[1])}`;
  if (seenCross.has(k)) return;
  seenCross.add(k);
  crossings.push(c);
};
let overlaps = 0;
for (let i = 0; i < segs.length; i++) {
  for (let j = i + 1; j < segs.length; j++) {
    const a = segs[i], b = segs[j];
    if (String(a.net).toUpperCase() === String(b.net).toUpperCase()) continue;
    // collinear overlap
    if (R(a.y1) === R(a.y2) && R(b.y1) === R(b.y2) && R(a.y1) === R(b.y1)) {
      const lo = Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2));
      const hi = Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2));
      if (R(hi) > R(lo)) { overlaps++; pushCross({ kind: 'OVERLAP', a: a.id, b: b.id, netA: a.net, netB: b.net, at: [lo, a.y1] }); }
    } else if (R(a.x1) === R(a.x2) && R(b.x1) === R(b.x2) && R(a.x1) === R(b.x1)) {
      const lo = Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2));
      const hi = Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2));
      if (R(hi) > R(lo)) { overlaps++; pushCross({ kind: 'OVERLAP', a: a.id, b: b.id, netA: a.net, netB: b.net, at: [a.x1, lo] }); }
    }
    // perpendicular cross
    const ah = R(a.y1) === R(a.y2), bh = R(b.y1) === R(b.y2);
    if (ah !== bh) {
      const h = ah ? a : b, v = ah ? b : a;
      const x = v.x1, y = h.y1;
      if (x > Math.min(h.x1, h.x2) && x < Math.max(h.x1, h.x2) &&
          y > Math.min(v.y1, v.y2) && y < Math.max(v.y1, v.y2)) {
        pushCross({ kind: 'CROSS', a: a.id, b: b.id, netA: a.net, netB: b.net, at: [x, y] });
      }
    }
  }
}

// ---------------------------------------------------------------- baseline diff
let baseline = null;
if (optBaseline) {
  const g = JSON.parse(fs.readFileSync(optBaseline, 'utf8'));
  const goldPin = {};
  for (const n of Object.keys(g.nets || {})) for (const p of g.nets[n]) goldPin[p] = String(n).toUpperCase();
  const floatSet = new Set(g.floating || []);

  const ok = [], wrong = [], unexpectedDangling = [];
  for (const p of pins) {
    const label = `${p.des}.${p.n}`;
    const nets = resolvePin(p);
    const want = goldPin[label] || null;
    const wantFloat = want === null && floatSet.has(`${label}(${p.nm})`);
    if (nets.length === 0) {
      if (want !== null) unexpectedDangling.push({ label, want, x: p.x, y: p.y });
    } else if (nets.length > 1) {
      wrong.push({ label, want: want || '-', live: nets.join('+'), kind: 'MULTI' });
    } else if (want !== null && nets[0] === want) {
      ok.push(label);
    } else {
      wrong.push({ label, want: want || '-', live: nets[0], kind: 'DIFF' });
    }
  }
  baseline = { ok: ok.length, wrong, unexpectedDangling, expectedFloating: floatSet.size };
}

// ---------------------------------------------------------------- report
const report = {
  file,
  parts: parts.length,
  pins: pins.length,
  segments: segs.length,
  wires: wires.length,
  flags: flags.length,
  unattachedFlags,
  dangling,
  multiNetPins: multi,
  nets: Object.fromEntries([...byNet].map(([n, l]) => [n, l])),
  hygiene: { zeroSegWires: zeroWires, zeroSegs, retraceWires },
  crossings,
  overlaps,
  drc: raw.drc || null,
  baseline
};

if (optJson) fs.writeFileSync(optJson, JSON.stringify(report, null, 2));
if (!optQuiet) {
  console.log(`FILE ${file}`);
  console.log(`parts ${parts.length} | pins ${pins.length} | wires ${wires.length} | segments ${segs.length} | flags ${flags.length}`);
  console.log(`DRC ${JSON.stringify(raw.drc)}`);

  console.log(`\n--- UNATTACHED NET FLAGS (each = 1 DRC fatalError) --- ${unattachedFlags.length}`);
  for (const f of unattachedFlags) console.log(`  ${f.id} ${f.net} at (${f.x},${f.y}) nearestSameNetWire d=${f.nearestSameNetWire}`);

  console.log(`\n--- MULTI-NET PINS (shorts) --- ${multi.length}`);
  for (const m of multi) console.log(`  ${m.label} = ${m.nets} at (${m.x},${m.y})`);

  console.log(`\n--- COLLINEAR OVERLAPS (merged nets) --- ${overlaps}`);
  for (const c of crossings.filter((c) => c.kind === 'OVERLAP')) console.log(`  ${c.netA} x ${c.netB} at (${c.at})`);
  const cr = crossings.filter((c) => c.kind === 'CROSS');
  console.log(`--- DIFFERENT-NET CROSSINGS (harmless) --- ${cr.length}`);
  for (const c of cr) console.log(`  ${c.netA} x ${c.netB} at (${c.at})`);

  console.log(`\n--- WIRE HYGIENE --- zero-length in ${zeroWires.length} wires (${zeroSegs} segs); retracing polylines ${retraceWires.length}`);
  console.log(`--- DANGLING PINS --- ${dangling.length}`);
  if (dangling.length && dangling.length <= 60) console.log(`  ${dangling.join(', ')}`);

  if (baseline) {
    console.log(`\n=== BASELINE DIFF ===`);
    console.log(`OK ${baseline.ok} | WRONG ${baseline.wrong.length} | DANGLING ${dangling.length} (expected floats ${baseline.expectedFloating})`);
    console.log(`UNEXPECTED DANGLING ${baseline.unexpectedDangling.length}`);
    for (const u of baseline.unexpectedDangling) console.log(`  ${u.label} want=${u.want} at (${u.x},${u.y})`);
    for (const w of baseline.wrong) console.log(`  ${w.label} want=${w.want} live=${w.live} [${w.kind}]`);
  }
}

const hardFail = unattachedFlags.length > 0 || multi.length > 0 || overlaps > 0 ||
  (baseline && (baseline.wrong.length > 0 || baseline.unexpectedDangling.length > 0));
process.exit(hardFail ? 1 : 0);
