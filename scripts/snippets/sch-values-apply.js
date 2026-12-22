// sch-values-apply.js — restore the missing "Value" shown on every part (bug 3).
//
// WHY THIS FILE EXISTS
//   Every R/C on the page has Value="" while its Name attribute is the formula "={Value}".
//   The canvas therefore paints an EMPTY string — the resistor shows "R1" and nothing else.
//   Setting Value is the only fix; the Name formula then renders it automatically.
//   U1 additionally has NO "Value" attribute at all (its Name is the empty string), so the
//   fallback path writes the literal part number into Name.
//
// WHERE THE NUMBERS COME FROM
//   * parts with a Manufacturer Part (MPN) -> value DERIVED FROM THE MPN, e.g.
//       0805W8F1003T5E  -> 1003 -> 100k      (E96 3-digit + multiplier, last digit = zeros)
//       CL21B104KCFNNNE -> 104  -> 100nF
//       CL31A106KBHNNNE -> 106  -> 10uF
//       SMBJ39CA / SS54 / AMS1117-3.3 / ...
//   * the six generic resistors and four generic caps (symbol "电阻"/"Capacitance", no MPN)
//     have no metadata at all, so their values are DERIVED FROM THE NETLIST ROLE in this
//     design (MCU series resistor, FLT pull-up, EN pull-down, sense filter ...). They are
//     marked `derived: true` in the output so the difference stays auditable.
//
// NOTE ON THE FORMULA CHECK: a value is only written when the current Value is empty, so
// re-running this snippet is idempotent and never overwrites a value the user set later.

// ------------------------------------------------------------------ BOM table
var V = {
  // resistors
  R1: '1k', R2: '1k', R3: '1k', R4: '10k', R5: '620R', R6: '1k', R7: '33.2k', R8: '10k',
  R12: '100k', R13: '100k', R14: '100k', R15: '1.91k', R16: '100k',
  R17: '1k', R18: '1k', R19: '100k', R20: '10k',
  // capacitors
  C1: '10uF', C2: '100nF', C3: '100nF', C4: '10nF',
  C11: '22pF', C12: '22pF', C13: '100nF', C14: '100nF', C15: '100nF', C16: '100nF',
  C17: '10uF', C18: '100nF', C19: '22uF', C20: '47uF',
  C21: '100nF', C22: '100nF', C23: '10uF', C24: '22uF', C25: '100nF',
  // magnetics / crystal / protection
  L1: '10uH', Y1: '8MHz', F1: '0.5A/24V',
  // semiconductors
  D2: 'SMBJ39CA', D3: 'SS54', D4: 'SS34', D5: 'LED-Green', D6: 'LED-Green', D7: 'SMBJ30A',
  U1: 'TPS1HC08PQVAHRQ1', U2: 'SMBJ3.3A', U3: 'STM32F103C8T6', U4: 'MP4560DN', U5: 'AMS1117-3.3',
  // connectors / switch
  J1: 'PZ254V-11-02P', J2: 'PZ254V-11-04P', J3: 'KF301-2P', SW1: 'TS-1187A-B-A-B'
};

// Values that were inferred from the circuit role, not from an MPN.
var DERIVED = { R1: 1, R2: 1, R3: 1, R4: 1, R6: 1, R8: 1, C1: 1, C2: 1, C3: 1, C4: 1 };

var out = { set: [], noValueAttr: [], skipped: [], err: [] };
var R2 = function (v) { return Math.round(v * 10) / 10; };

var all = [];
try { all = await eda.sch_PrimitiveComponent.getAll() || []; } catch (e) { out.err.push('comp ' + String(e)); }

for (var i = 0; i < all.length; i++) {
  var c = all[i];
  var des = null;
  try { des = c.getState_Designator ? c.getState_Designator() : null; } catch (e) { }
  if (!des) continue;                                  // net flags have no designator
  var want = V[des];
  if (!want) { out.skipped.push({ des: des, why: 'not in table' }); continue; }

  var cid = c.getState_PrimitiveId();
  var aIds = [];
  try { aIds = await eda.sch_PrimitiveAttribute.getAllPrimitiveId(cid) || []; } catch (e) { }
  var attrs = [];
  try { attrs = aIds.length ? await eda.sch_PrimitiveAttribute.get(aIds) || [] : []; } catch (e) { }

  var valueAttr = null, valueNow = null, nameAttr = null, nameNow = null;
  for (var a = 0; a < attrs.length; a++) {
    var k = null;
    try { k = attrs[a].getState_Key(); } catch (e) { }
    if (k === 'Value') { valueAttr = attrs[a]; try { valueNow = attrs[a].getState_Value(); } catch (e) { } }
    if (k === 'Name') { nameAttr = attrs[a]; try { nameNow = attrs[a].getState_Value(); } catch (e) { } }
  }

  if (valueAttr) {
    if (valueNow !== null && String(valueNow).trim() !== '') {
      out.skipped.push({ des: des, why: 'already has value', value: valueNow });
      continue;
    }
    try {
      // keyVisible=false so only "R1 10k" is painted, not "Value: 10k"
      await eda.sch_PrimitiveAttribute.modify(valueAttr.getState_PrimitiveId(), {
        value: want, valueVisible: true, keyVisible: false
      });
      out.set.push({ des: des, via: 'Value', value: want, derived: !!DERIVED[des] });
    } catch (e) {
      out.err.push('modify Value ' + des + ' ' + String(e));
    }
    continue;
  }

  // No Value attribute (U1). Write the literal into Name, which is what the canvas paints.
  out.noValueAttr.push({ des: des, name: nameNow });
  if (nameAttr) {
    try {
      await eda.sch_PrimitiveAttribute.modify(nameAttr.getState_PrimitiveId(), {
        value: want, valueVisible: true
      });
      out.set.push({ des: des, via: 'Name', value: want, derived: !!DERIVED[des] });
    } catch (e) {
      out.err.push('modify Name ' + des + ' ' + String(e));
    }
  } else {
    out.err.push('no Value and no Name attribute on ' + des);
  }
}

out.counts = {
  components: all.length,
  set: out.set.length,
  viaValue: out.set.filter(function (s) { return s.via === 'Value'; }).length,
  viaName: out.set.filter(function (s) { return s.via === 'Name'; }).length,
  derived: out.set.filter(function (s) { return s.derived; }).length,
  skipped: out.skipped.length,
  err: out.err.length
};
return out;
