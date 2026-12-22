#!/usr/bin/env node

/*
 * eda-exec.mjs — Run a JavaScript snippet inside a running EasyEDA Pro client
 * through the desktop CLI (explicit --bridge for V1), without PowerShell / shell escaping issues.
 *
 * Usage:
 *   node eda-exec.mjs <code-file.js> [--out result.json] [--window <id>] [--timeout 180] [--unwrap]
 *   node eda-exec.mjs -            # read code from stdin
 *   node eda-exec.mjs <file.js> --list-windows
 *
 * The snippet is wrapped as:
 *   return await (async function (eda) { <your code> })(eda);
 * so `await` + `return` work at the top level of the file.
 *
 * Exit codes: 0 ok, 1 execution error, 2 bridge/EDA not reachable.
 */

import { native } from './eda-native.mjs';
import fs from 'node:fs';
import path from 'node:path';

const PORT_START = 49620;
const PORT_END = 49629;
const DEFAULT_TIMEOUT = 120;

function parseArgs(argv) {
	const args = { file: null, out: null, window: null, timeout: DEFAULT_TIMEOUT, listWindows: false, unwrap: false, raw: false };
	const rest = [];
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--out') args.out = argv[++i];
		else if (a === '--window') args.window = argv[++i];
		else if (a === '--timeout') args.timeout = Number(argv[++i]);
		else if (a === '--list-windows') args.listWindows = true;
		else if (a === '--unwrap') args.unwrap = true;
		else if (a === '--bridge') args.bridge = true;
		else if (a === '--raw') args.raw = true;
		else rest.push(a);
	}
	args.file = rest[0] || null;
	return args;
}

async function discoverPort() {
	for (let port = PORT_START; port <= PORT_END; port++) {
		try {
			const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
			const json = await res.json();
			if (json && json.service === 'easyeda-bridge') return { port, health: json };
		} catch {
			/* port not in use by the bridge */
		}
	}
	return null;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));

	if (!args.bridge) {
		const response = native(args);
		if (args.listWindows) return console.log(JSON.stringify(response, null, 2));
		return outputResult(args, response);
	}

	const found = await discoverPort();
	if (!found) {
		console.error('[eda-exec] Bridge server not found on ports 49620-49629.');
		console.error('[eda-exec] Start it with: node <skill>/scripts/bridge-server.mjs');
		process.exit(2);
	}
	const base = `http://127.0.0.1:${found.port}`;

	if (args.listWindows) {
		const res = await fetch(`${base}/eda-windows`);
		console.log(JSON.stringify(await res.json(), null, 2));
		return;
	}

	if (!found.health.edaConnected) {
		console.error('[eda-exec] Bridge is up but no EasyEDA window is connected.');
		console.error('[eda-exec] Install / load the run-api-gateway.eext extension: https://jlc-ext.com/item/oshwhub/run-api-gateway');
		process.exit(2);
	}

	if (!args.file) {
		console.error('[eda-exec] Missing code file. Usage: node eda-exec.mjs <code-file.js> [--out result.json]');
		process.exit(2);
	}

	const rawCode = args.file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(args.file, 'utf8');
	const code = `return await (async function (eda) {\n${rawCode}\n})(eda);`;

	const payload = { code };
	if (args.window) payload.windowId = args.window;

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), args.timeout * 1000);

	let res;
	try {
		res = await fetch(`${base}/execute`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json; charset=utf-8' },
			body: JSON.stringify(payload),
			signal: controller.signal,
		});
	} catch (e) {
		console.error(`[eda-exec] Request failed or timed out after ${args.timeout}s: ${e.message}`);
		process.exit(1);
	} finally {
		clearTimeout(timer);
	}

	const text = await res.text();
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {
		/* keep raw text below */
	}

	if (!res.ok || !json) {
		console.error(`[eda-exec] Bridge returned HTTP ${res.status}: ${text.slice(0, 2000)}`);
		process.exit(1);
	}

	if (!json.success) {
		console.error(`[eda-exec] Execution error: ${json.error || text.slice(0, 2000)}`);
		process.exit(1);
	}

	outputResult(args, json);
}

function outputResult(args, json) {
	const value = args.unwrap ? json.result : json;
	const output = typeof value === 'string' ? value : JSON.stringify(value, null, 2);

	if (args.out) {
		const outPath = path.resolve(args.out);
		fs.mkdirSync(path.dirname(outPath), { recursive: true });
		fs.writeFileSync(outPath, output, 'utf8');
		console.error(`[eda-exec] Wrote ${outPath} (${output.length} chars)`);
	} else {
		console.log(output);
	}
}

main().catch((e) => {
	console.error(`[eda-exec] ${e.message}`);
	process.exit(1);
});
