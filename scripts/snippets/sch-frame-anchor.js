// sch-frame-anchor.js — place module frames where they RENDER, and probe the text sign.
//
// EMPIRICAL FACTS (measured with probe-y-render-sign.js + probe-modify-sign.js, this build):
//
//   1. create(x, Y, w, h) puts the frame's TOP edge at rendered Y and extends DOWN by h.
//      create(1700, 1200, 100, 100) grows the viewport max-Y to 1202.5  -> renders [1100, 1200].
//
//   2. The VALUE READ BACK by getAll().getState_TopLeftY() is the NEGATIVE of where it renders.
//      That same probe reports stored -1200 for a rect rendering at +1200.
//      (The object returned by create() reports +1200 — the two readers disagree in sign.)
//
//   3. modify(id, { topLeftY: V }) is VERBATIM in that read-back space: passing 1200 makes
//      getAll() report 1200, and the rect then renders at -1200.
//
//   Consequence: a rect whose read-back TopLeftY is T with height H renders over [-(T+H), -T].
//   To render over [y1, y2] you must modify it to TopLeftY = -y2.
//   create(x, y1, w, h) does NOT do this — it renders [y1-h, y1], i.e. one frame-height too high.
//
// So `modify(id, { topLeftY: -y2 })` is the correct, idempotent repair.
// Components do NOT behave this way: their read-back Y matches where they render.

const PLAN = [
  // render box we actually want, keyed by [leftX, height]
  { l: 50, h: 300, t: 55, b: 355, name: 'M1' },
  { l: 430, h: 300, t: 55, b: 355, name: 'M2' },
  { l: 1130, h: 300, t: 55, b: 355, name: 'M3' },
  { l: 50, h: 675, t: 395, b: 1070, name: 'M4' },
  { l: 690, h: 675, t: 395, b: 1070, name: 'M5' },
  { l: 1280, h: 675, t: 395, b: 1070, name: 'M6' },
];

const out = { err: [], fixed: [], verify: [], probeText: null };

// ---- 1. probe whether sch_PrimitiveText.create() also negates ----
try {
  const before = await eda.dmt_EditorControl.zoomToAllPrimitives();
  const t = await eda.sch_PrimitiveText.create(1700, 1200, 'PROBE', 10, null, null, 0);
  const id = t && t.getState_PrimitiveId();
  const after = await eda.dmt_EditorControl.zoomToAllPrimitives();
  out.probeText = {
    argY: 1200,
    returnedY: t ? t.getState_Y() : null,
    deltaTop: +(after.top - before.top).toFixed(2),
    deltaBottom: +(after.bottom - before.bottom).toFixed(2),
    rendersAtArg: after.top > before.top + 300,
    rendersAtNegArg: after.bottom < before.bottom - 300,
  };
  if (id) {
    try { await eda.sch_PrimitiveText.delete([id]); } catch (e) { out.err.push('text delete: ' + e.message); }
  }
} catch (e) {
  out.err.push('text probe: ' + e.message);
}

// ---- 2. repair every frame ----
try {
  const ids = await eda.sch_PrimitiveRectangle.getAllPrimitiveId();
  const rects = await eda.sch_PrimitiveRectangle.get(ids);

  for (const r of rects || []) {
    const rid = r.getState_PrimitiveId();
    const x = r.getState_TopLeftX();
    const ty = r.getState_TopLeftY();
    const w = r.getState_Width();
    const h = r.getState_Height();

    const p = PLAN.find(q => Math.abs(q.l - x) < 1 && Math.abs(q.h - h) < 1);
    if (!p) {
      out.err.push('rect ' + rid + ' at x=' + x + ' h=' + h + ' matches no plan frame');
      continue;
    }

    // want render [-y2, -y1] over [t, b]  =>  stored TopLeftY = -b
    const wantTy = -p.b;
    if (Math.abs(ty - wantTy) < 0.5) {
      out.verify.push({ name: p.name, id: rid, alreadyOk: true, stored: ty });
      continue;
    }

    await eda.sch_PrimitiveRectangle.modify(rid, { topLeftY: wantTy });
    out.fixed.push({ name: p.name, id: rid, from: ty, to: wantTy, w: w, h: h });
  }
} catch (e) {
  out.err.push('frames: ' + e.message);
}

// ---- 3. read back and translate to render space ----
// CARE: render space is Y-UP, so the SMALLEST render Y is the visual TOP of the box.
//   render y1 = -(TopLeftY + h)   <- visual top    (compare against plan .t)
//   render y2 = -TopLeftY         <- visual bottom (compare against plan .b)
// Getting these two backwards makes a perfectly placed frame report `ok:false` on every rect,
// which is exactly the false alarm an earlier version of this file produced.
try {
  const ids = await eda.sch_PrimitiveRectangle.getAllPrimitiveId();
  const rects = await eda.sch_PrimitiveRectangle.get(ids);
  for (const r of rects || []) {
    const x = r.getState_TopLeftX(), ty = r.getState_TopLeftY(), h = r.getState_Height();
    const p = PLAN.find(q => Math.abs(q.l - x) < 1 && Math.abs(q.h - h) < 1);
    const renderY1 = -(ty + h);
    const renderY2 = -ty;
    out.verify.push({
      name: p ? p.name : '?',
      x: x,
      storedTopLeftY: ty,
      renderY1: renderY1,
      renderY2: renderY2,
      ok: !!p && Math.abs(renderY1 - p.t) < 0.5 && Math.abs(renderY2 - p.b) < 0.5,
    });
  }
} catch (e) {
  out.err.push('verify: ' + e.message);
}

out.counts = {
  fixed: out.fixed.length,
  alreadyOk: out.verify.filter(v => v.alreadyOk).length,
  verifiedOk: out.verify.filter(v => v.ok).length,
};

return out;
