/*
 * lib-search.js — Search the device library and print compact results.
 *
 * Edit KEY below (and optionally LIB / PAGES) then run:
 *   node <skill>/scripts/eda-exec.mjs <skill>/scripts/snippets/lib-search.js --unwrap
 */
const KEY = 'AMS1117-3.3';
const LIB = undefined; // undefined = system library
const PAGES = 2;
const PER_PAGE = 20;

const out = [];
for (let page = 1; page <= PAGES; page++) {
	let res = [];
	try {
		res = (await eda.lib_Device.search(KEY, LIB, undefined, undefined, PER_PAGE, page)) || [];
	} catch (e) {
		out.push({ page, error: String(e && e.message ? e.message : e) });
		break;
	}
	if (!res.length) break;
	for (const it of res) {
		out.push({
			name: it.name,
			uuid: it.uuid,
			libraryUuid: it.libraryUuid,
			footprintName: it.footprintName,
		});
	}
	if (res.length < PER_PAGE) break;
}
return { key: KEY, count: out.length, items: out };
