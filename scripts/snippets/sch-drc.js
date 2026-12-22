/*
 * sch-drc.js — Run schematic DRC and return detailed violation messages.
 * Falls back to the summary form if the detailed form is unavailable.
 */
let detailed = null;
try {
	detailed = await eda.sch_Drc.check(true, false, true);
} catch (e) {
	detailed = 'ERR: ' + String(e && e.message ? e.message : e);
}

let passed = null;
try {
	passed = await eda.sch_Drc.check(true, false, false);
} catch (e) {
	passed = 'ERR: ' + String(e && e.message ? e.message : e);
}

return { passed, detailed };
