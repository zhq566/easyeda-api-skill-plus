/*
 * project-structure.js — Dump project tree: boards, schematics, pages, PCB docs.
 *
 * Run with:
 *   node <skill>/scripts/eda-exec.mjs <skill>/scripts/snippets/project-structure.js --unwrap
 */
const project = await eda.dmt_Project.getCurrentProjectInfo();
const boards = await eda.dmt_Board.getAllBoardsInfo();
const schs = await eda.dmt_Schematic.getAllSchematicsInfo();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
let pcbs = [];
try {
	pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || [];
} catch {
	pcbs = [];
}
const cur = await eda.dmt_SelectControl.getCurrentDocumentInfo();

const slim = (o, keys) => {
	const r = {};
	for (const k of keys) {
		try {
			const v = o ? o[k] : undefined;
			if (v !== undefined && typeof v !== 'object') r[k] = v;
		} catch { /* ignore */ }
	}
	return r;
};

return {
	project: project ? { name: project.friendlyName || project.name, uuid: project.uuid } : null,
	currentDoc: cur ? { uuid: cur.uuid, documentType: cur.documentType, name: cur.name || cur.friendlyName } : null,
	boards: (boards || []).map((b) => slim(b, ['uuid', 'name', 'friendlyName', 'boardName'])),
	schematics: (schs || []).map((s) => slim(s, ['uuid', 'name', 'friendlyName', 'itemType', 'parentSchematicUuid', 'rootSchematicUuid'])),
	pages: (pages || []).map((p) => slim(p, ['uuid', 'name', 'friendlyName', 'parentSchematicUuid', 'pageName'])),
	pcbs: (pcbs || []).map((p) => slim(p, ['uuid', 'name', 'friendlyName'])),
};
