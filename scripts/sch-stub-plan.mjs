/*
 * sch-stub-plan.mjs — OFFLINE geometry solver for "naming stubs".
 *
 * PROBLEM IT SOLVES
 *   EasyEDA has no net-rename API (sch_Net exposes only getAllNets /
 *   getAllNetsName / getCurrentProjectAllNets / getNet). An auto-named net
 *   ($1N7, $1N12, …) can therefore only be renamed indirectly: draw a short
 *   named wire that touches one of its pins. The catch is that such a stub is
 *   dangerous — a stub that CROSSES another wire is electrically fine, but a
 *   stub that OVERLAPS one merges two nets into one, and a stub that lands on a
 *   foreign pin silently renames *that* net instead. You cannot see the layout
 *   from the netlist, so pick the stub direction geometrically, offline, before
 *   touching the document.
 *
 * INPUT
 *   graph.json     from `snippets/sch-graph-dump.js` (all wire polylines + pins)
 *   netlist.json   optional, from `snippets/sch-netlist-verify.js`
 *
 * USAGE
 *   # explicit: which pins the stub should touch
 *   node scripts/sch-stub-plan.mjs graph.json --pin R1.2=EN_SW --pin U1.7=EN_SW
 *
 *   # auto: plan a stub for every pin of every auto-named net ($1N*)
 *   node scripts/sch-stub-plan.mjs graph.json vf.json --auto
 *
 *   # auto, restricted to particular nets
 *   node scripts/sch-stub-plan.mjs graph.json vf.json --auto --only '$1N5,$1N10'
 *
 * OUTPUT
 *   stdout: { plan: [ { net, ref, at:[x,y], stubs:[ {a,b,dir,len} ] } ] }
 *           (with --auto the entries are { net, pins:[...], best })
 *   stderr: one human-readable line per planned net
 *
 *   `stubs` is ordered best-first (shortest per direction, +x before -x);
 *   every entry is safe to draw. Empty means all four directions collide for
 *   every length tried — use another pin of that net, or nudge the part.
 *
 * RULES ENCODED
 *   - the stub is purely horizontal or vertical (diagonal wires throw in
 *     sch_PrimitiveWire.create)
 *   - touching another wire or pin at the stub's START point is allowed — that
 *     is a normal connection
 *   - a positive-length collinear overlap with an existing wire is fatal
 *   - a perpendicular crossing is also rejected: legal electrically, but
 *     EasyEDA may drop a junction dot there, which is exactly the class of
 *     silent short this solver exists to prevent
 */
import fs from 'node:fs';
import path from 'node:path';

// ---------------- args ----------------
const argv = process.argv.slice(2);
const files = [];
const pinSpecs = [];
let auto = false;
let only = null;

for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (a === '--auto') auto = true;
	else if (a === '--only') only = (argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
	else if (a === '--pin') pinSpecs.push(argv[++i] || '');
	else if (a.startsWith('--')) { console.error('unknown flag ' + a); process.exit(2); }
	else files.push(a);
}

if (!files.length) {
	console.error('usage: node sch-stub-plan.mjs graph.json [netlist.json] [--auto] [--only $1N1,$1N5] [--pin REF=NET]');
	process.exit(2);
}

const G = JSON.parse(fs.readFileSync(path.resolve(files[0]), 'utf8'));
const NL = files[1] && files[1].endsWith('.json')
	? JSON.parse(fs.readFileSync(path.resolve(files[1]), 'utf8'))
	: null;

// ---------------- flatten polylines to axis-aligned segments ----------------
const segs = [];
for (const w of G.wires || []) {
	const ln = w.line || [];
	const pts = [];
	for (let i = 0; i + 1 < ln.length; i += 2) pts.push([ln[i], ln[i + 1]]);
	for (let i = 0; i + 1 < pts.length; i++) {
		const a = pts[i], b = pts[i + 1];
		if (a[0] === b[0] && a[1] === b[1]) continue;      // zero-length artefact
		segs.push({ a, b });
	}
}

// ---------------- pin index ----------------
const pinPos = {};
const pinAt = {};
for (const c of G.pins || []) for (const p of c.pins || []) {
	if (p.x === null || p.y === null) continue;
	const ref = c.d + '.' + p.n;
	pinPos[ref] = [p.x, p.y];
	(pinAt[p.x + ',' + p.y] = pinAt[p.x + ',' + p.y] || []).push(ref);
}

const eq = (p, q) => p[0] === q[0] && p[1] === q[1];

/**
 * Does candidate segment `c` conflict with existing segment `s`?
 * Returns null (no conflict) or a reason string.
 */
function segHit(c, s) {
	const cH = c.a[1] === c.b[1];
	const sH = s.a[1] === s.b[1];

	if (cH !== sH) {
		const hs = cH ? c : s;                 // horizontal
		const vs = cH ? s : c;                 // vertical
		const ix = vs.a[0], iy = hs.a[1];
		const inH = ix >= Math.min(hs.a[0], hs.b[0]) && ix <= Math.max(hs.a[0], hs.b[0]);
		const inV = iy >= Math.min(vs.a[1], vs.b[1]) && iy <= Math.max(vs.a[1], vs.b[1]);
		if (!inH || !inV) return null;
		if (eq([ix, iy], c.a)) return null;    // meets at the stub's own pin
		return 'cross@' + ix + ',' + iy;
	}

	if (cH) {
		if (c.a[1] !== s.a[1]) return null;
		const o = Math.min(Math.max(c.a[0], c.b[0]), Math.max(s.a[0], s.b[0]))
			- Math.max(Math.min(c.a[0], c.b[0]), Math.min(s.a[0], s.b[0]));
		return o > 0 ? 'overlap' + o : null;
	}
	if (c.a[0] !== s.a[0]) return null;
	const o = Math.min(Math.max(c.a[1], c.b[1]), Math.max(s.a[1], s.b[1]))
		- Math.max(Math.min(c.a[1], c.b[1]), Math.min(s.a[1], s.b[1]));
	return o > 0 ? 'overlap' + o : null;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DISTS = [20, 30, 40, 50, 60];

function planFor(ref) {
	const P = pinPos[ref];
	if (!P) return { ref, stubs: [], err: 'pin not in graph (wrong designator?)' };
	const good = [];
	for (const d of DIRS) {
		for (const L of DISTS) {
			const Q = [P[0] + d[0] * L, P[1] + d[1] * L];
			const cand = { a: P, b: Q };
			let why = null;

			for (const s of segs) { why = segHit(cand, s); if (why) break; }

			if (!why) {
				// no foreign pin may sit anywhere along the stub body
				for (let t = 1; t <= L / 10 && !why; t++) {
					const k = (P[0] + d[0] * 10 * t) + ',' + (P[1] + d[1] * 10 * t);
					const hits = pinAt[k];
					if (hits && hits.some((r) => r !== ref)) why = 'pin ' + hits.join('/');
				}
			}
			if (!why) { good.push({ a: P, b: Q, dir: d.join(','), len: L }); break; }
		}
	}
	return { ref, at: P, stubs: good };
}

// ---------------- build the work list ----------------
const plan = [];
const seen = new Set();

if (auto) {
	if (!NL || !NL.nets) {
		console.error('--auto needs a netlist JSON produced by sch-netlist-verify.js');
		process.exit(2);
	}
	for (const net of Object.keys(NL.nets)) {
		if (!net.startsWith('$')) continue;                    // only auto-named nets
		if (only && only.indexOf(net) < 0) continue;
		const entry = { net, pins: [] };
		for (const ref of NL.nets[net] || []) {
			if (seen.has(net + '/' + ref)) continue;
			seen.add(net + '/' + ref);
			entry.pins.push(planFor(ref));
		}
		entry.best = entry.pins.filter((p) => p.stubs && p.stubs.length)
			.sort((a, b) => a.stubs[0].len - b.stubs[0].len)[0] || null;
		plan.push(entry);
	}
} else {
	for (const spec of pinSpecs) {
		const [ref, net] = spec.split('=');
		if (!ref || !net) { console.error('bad --pin ' + spec + ' (want REF=NET)'); continue; }
		const r = planFor(ref);
		r.net = net;
		plan.push(r);
	}
}

console.log(JSON.stringify({ plan }, null, 1));

for (const p of plan) {
	if (p.pins) {
		console.error(p.net + ': ' + (p.best
			? p.best.ref + ' @' + p.best.at.join(',') + ' -> ' + JSON.stringify(p.best.stubs[0])
			: 'NO SAFE STUB'));
	} else {
		console.error((p.net || '?') + ' ' + p.ref + ': '
			+ (p.stubs.length ? JSON.stringify(p.stubs[0]) : 'NO SAFE STUB' + (p.err ? ' (' + p.err + ')' : '')));
	}
}
