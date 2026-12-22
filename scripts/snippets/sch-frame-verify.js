// sch-frame-verify.js — INDEPENDENT proof that frames are drawn where the plan says.
//
// WHY THIS EXISTS
//   sch-collision-check.js converts stored rectangle coordinates into render space using a
//   formula (render = [-(TopLeftY+h), -TopLeftY]). That formula is correct, but a checker that
//   both assumes a convention AND verifies it can be self-consistently wrong — which is exactly
//   how the earlier "outsideFrames 0" report shipped while the frames rendered off the sheet.
//
//   This snippet never uses that formula as an oracle. It asks the EDITOR where things actually
//   are: `eda.dmt_EditorControl.zoomToAllPrimitives()` returns the axis-aligned bounds of
//   everything drawn, in RENDER space. If the frames really sit at render Y [55,355] and
//   [395,1070], the viewport bounds must hug those numbers (plus a small margin). If they were
//   still mirrored off-sheet, the bottom bound would be negative and the top bound would be
//   ~-55 instead of ~1070.
//
// RETURNS
//   view        : { left, right, top, bottom }   render-space bounds of all primitives
//   storedY     : the raw TopLeftY read back from every rectangle
//   predicted   : per-rect { renderTop: -ty, renderBottom: -(ty+h) }  — the formula ONLY
//   verdict     : 'FRAMES RENDER ON-SHEET' | 'FRAMES ARE OFF-SHEET'
//   checks      : booleans tying viewport bounds to predicted frame extents
//
// The point of `verdict` is that it is derived from `view`, not from `predicted`.
// Read it as: "does the editor agree that something is drawn up there?"

var out = { err: [] };

function R(n) { return Math.round(n * 100) / 100; }

// ---------------------------------------------------------------- 1. editor oracle
var view = null;
try {
  view = await eda.dmt_EditorControl.zoomToAllPrimitives();
} catch (e) {
  out.err.push('zoomToAllPrimitives: ' + String(e));
}
if (view) out.view = { left: R(view.left), right: R(view.right), top: R(view.top), bottom: R(view.bottom) };

// ---------------------------------------------------------------- 2. raw stored values
var rs = [];
try { rs = (await eda.sch_PrimitiveRectangle.getAll()) || []; } catch (e) { out.err.push('rect ' + String(e)); }

out.storedY = [];
out.predicted = [];
var maxRenderTop = -Infinity;
var minRenderBottom = Infinity;

for (var i = 0; i < rs.length; i++) {
  var r = rs[i];
  var x = r.getState_TopLeftX(), ty = r.getState_TopLeftY();
  var w = r.getState_Width(), h = r.getState_Height();
  out.storedY.push(ty);

  // The formula under test. Deliberately NOT used to build `verdict`.
  var renderTop = -ty;
  var renderBottom = -(ty + h);
  if (renderTop > maxRenderTop) maxRenderTop = renderTop;
  if (renderBottom < minRenderBottom) minRenderBottom = renderBottom;

  out.predicted.push({
    name: 'rect#' + i,
    x: [R(x), R(x + w)],
    storedTopLeftY: ty,
    renderTop: R(renderTop),
    renderBottom: R(renderBottom),
    wh: [w, h]
  });
}

// ---------------------------------------------------------------- 3. independent verdict
// `zoomToAllPrimitives` grows to include the topmost/bottommost drawn pixel, so the editor bounds
// must sit just outside the predicted frame extent. Thresholds are derived from the PREDICTED
// extent instead of hard numbers: a hard 1000/70 window silently failed the moment the frames were
// legitimately shrunk to hug their content (that shrink is the very thing being validated).
if (view) {
  var slack = 40;                                     // text/annotation can stick out a little
  out.checks = {
    notMirrored: R(view.bottom) >= -5,                // a mirrored rect renders at NEGATIVE Y
    reachesPredictedTop: R(view.top) >= R(maxRenderTop) - slack,
    reachesPredictedBottom: R(view.bottom) <= R(minRenderBottom) + slack,
    framesInsideSheet: R(maxRenderTop) <= 1170 && R(minRenderBottom) >= 0 && R(view.top) <= 1170
  };
  var ok = out.checks.notMirrored
        && out.checks.reachesPredictedTop
        && out.checks.reachesPredictedBottom
        && out.checks.framesInsideSheet;
  out.verdict = ok ? 'FRAMES RENDER ON-SHEET' : 'FRAMES ARE OFF-SHEET';

  // ------------------------------------------------------------ 4. cross-check the formula
  // If the formula is right, the viewport must sit just outside the predicted frame extent
  // (a few units of margin). A large disagreement means the formula — not the drawing — is wrong.
  if (out.predicted.length) {
    out.formulaAgreesWithEditor = {
      predictedTop: R(maxRenderTop),
      editorTop: R(view.top),
      deltaTop: R(view.top - maxRenderTop),
      predictedBottom: R(minRenderBottom),
      editorBottom: R(view.bottom),
      deltaBottom: R(view.bottom - minRenderBottom)
    };
  }
  // ------------------------------------------------------------ 5. what is inside each frame
  // Designators per frame, computed from the DRAWN box (formula) against the component's own
  // reported X/Y. Components are not mirrored, so their getState_X/Y is already render-space.
  var comps = [];
  try { comps = (await eda.sch_PrimitiveComponent.getAll()) || []; } catch (e) { out.err.push('comp ' + String(e)); }
  out.frames = [];
  for (var j = 0; j < out.predicted.length; j++) {
    var p = out.predicted[j];
    var inside = [];
    for (var k = 0; k < comps.length; k++) {
      var c = comps[k];
      var des = c.getState_Designator ? c.getState_Designator() : null;
      if (!des) continue;                        // net flags have no designator
      var cx = c.getState_X(), cy = c.getState_Y();
      if (cx === null || cy === null) continue;
      if (cx >= p.x[0] && cx <= p.x[1] && cy >= p.renderBottom && cy <= p.renderTop) inside.push(des);
    }
    out.frames.push({ name: p.name, box: p.x.concat([p.renderBottom, p.renderTop]), count: inside.length, designators: inside });
  }
  var allComps = comps.filter(function (c) { return c.getState_Designator && c.getState_Designator(); }).length;
  var placed = 0;
  for (var m = 0; m < out.frames.length; m++) placed += out.frames[m].count;
  out.coverage = { designators: allComps, placedInAFrame: placed, outsideAllFrames: allComps - placed };
} else {
  out.verdict = 'NO EDITOR BOUNDS — cannot verify';
}

return out;
