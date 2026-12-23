import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_ROOT = path.join(SITE_ROOT, 'src', 'content', 'docs');
const WIDGETS_ROOT = path.join(SITE_ROOT, 'public', 'widgets');
const MANIFEST_PATH = path.join(SITE_ROOT, 'migration_manifest.json');

let hasFailure = false;

function logPass(detail) {
	console.log(`[PASS] Check Manifest: ${detail}`);
}

function logFail(detail) {
	hasFailure = true;
	console.error(`[FAIL] Check Manifest: ${detail}`);
}

function asciiCompare(a, b) {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

function toPosixRel(targetPath, baseDir) {
	return path.relative(baseDir, targetPath).split(path.sep).join('/');
}

function normalizeLegacySource(raw) {
	if (typeof raw !== 'string') return '';
	let s = raw.trim().replace(/\\/g, '/');
	for (let pass = 0; pass < 5; pass += 1) {
		try {
			const decoded = decodeURIComponent(s);
			if (decoded === s) break;
			s = decoded;
		} catch {
			const next = s.replace(/%25/gi, '%');
			if (next === s) break;
			s = next;
		}
	}
	return s.replace(/%25/gi, '%');
}

function parseScalar(raw) {
	const trimmed = raw.trim();
	if (trimmed === '') return '';
	if (trimmed.startsWith('"')) {
		if (!trimmed.endsWith('"') || trimmed.length < 2) {
			throw new Error(`Unclosed double-quoted scalar: ${trimmed}`);
		}
		return JSON.parse(trimmed);
	}
	if (trimmed.startsWith("'")) {
		if (!trimmed.endsWith("'") || trimmed.length < 2) {
			throw new Error(`Unclosed single-quoted scalar: ${trimmed}`);
		}
		return trimmed.slice(1, -1).replace(/''/g, "'");
	}
	if (trimmed === 'true') return true;
	if (trimmed === 'false') return false;
	if (trimmed === 'null' || trimmed === '~') return null;
	const unquoted = trimmed.replace(/\s+#.*$/, '');
	if (/^-?\d+(\.\d+)?$/.test(unquoted)) return Number(unquoted);
	return unquoted;
}

function parseInlineArray(raw) {
	const trimmed = raw.trim();
	if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
		throw new Error(`Malformed inline array: ${trimmed}`);
	}
	const inner = trimmed.slice(1, -1).trim();
	if (inner === '') return [];
	const items = [];
	let current = '';
	let quote = null;
	let escaped = false;
	for (let i = 0; i < inner.length; i += 1) {
		const ch = inner[i];
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (quote === '"' && ch === '\\') {
			current += ch;
			escaped = true;
			continue;
		}
		if (quote) {
			current += ch;
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === ',') {
			items.push(parseScalar(current));
			current = '';
			continue;
		}
		current += ch;
	}
	if (quote) throw new Error(`Unclosed quote in inline array: ${trimmed}`);
	if (current.trim() !== '') items.push(parseScalar(current));
	return items;
}

function countIndent(line) {
	const m = line.match(/^ */);
	return m ? m[0].length : 0;
}

function parseFrontmatter(fileContent) {
	const clean = fileContent.replace(/^\uFEFF/, '');
	const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n[\s\S]*)?$/);
	if (!match) {
		throw new Error('Missing or unclosed YAML frontmatter');
	}
	const data = {};
	const lines = match[1].split(/\r?\n/);
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (/^\s*$/.test(line) || /^\s*#/.test(line)) {
			i += 1;
			continue;
		}
		const topMatch = line.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/);
		if (!topMatch) {
			i += 1;
			continue;
		}
		const key = topMatch[1];
		const rest = topMatch[2].trim();
		if (rest !== '') {
			if (rest.startsWith('[')) {
				data[key] = parseInlineArray(rest);
			} else if (!/^[|>][+-]?\d*(?:\s+#.*)?$/.test(rest)) {
				data[key] = parseScalar(rest);
			} else {
				// Skip block scalar lines
				i += 1;
				while (i < lines.length && (/^\s*$/.test(lines[i]) || countIndent(lines[i]) > 0)) {
					i += 1;
				}
				continue;
			}
			i += 1;
			continue;
		}

		// Nested block
		const blockLines = [];
		i += 1;
		while (i < lines.length) {
			const nextLine = lines[i];
			if (/^\s*$/.test(nextLine) || /^\s*#/.test(nextLine)) {
				i += 1;
				continue;
			}
			if (countIndent(nextLine) === 0 && !/^-(?:\s+.*|\s*)$/.test(nextLine)) {
				break;
			}
			blockLines.push(nextLine);
			i += 1;
		}
		if (key === 'widgets') {
			const list = [];
			for (const child of blockLines) {
				const itemMatch = child.match(/^\s*-\s+(.*)$/);
				if (!itemMatch) {
					throw new Error(`Invalid YAML list item under "widgets": ${child}`);
				}
				list.push(parseScalar(itemMatch[1]));
			}
			data[key] = list;
		}
	}
	return data;
}

function discoverSubjectDirs() {
	if (!existsSync(DOCS_ROOT)) return [];
	const entries = readdirSync(DOCS_ROOT, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);
	const dirs = [];
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
		dirs.push(entry.name);
	}
	return dirs;
}

function collectLessonDocs(dirPath, rootDir) {
	if (!existsSync(dirPath)) return [];
	const results = [];
	const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);
	for (const entry of entries) {
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
		const fullPath = path.join(dirPath, entry.name);
		if (entry.isDirectory()) {
			results.push(...collectLessonDocs(fullPath, rootDir));
		} else if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
			const baseName = entry.name.replace(/\.mdx?$/i, '');
			if (baseName.toLowerCase() === 'index') continue;
			results.push({
				rel: toPosixRel(fullPath, rootDir),
				fullPath,
			});
		}
	}
	return results;
}

function collectWidgetFiles() {
	const set = new Set();
	if (!existsSync(WIDGETS_ROOT)) return set;
	for (const entry of readdirSync(WIDGETS_ROOT, { withFileTypes: true })) {
		if (!entry.isFile()) continue;
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
		if (/\.html$/i.test(entry.name)) {
			set.add(entry.name);
		}
	}
	return set;
}

function arraysEqual(a, b) {
	if (!Array.isArray(a) || !Array.isArray(b)) return false;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function main() {
	if (!existsSync(MANIFEST_PATH)) {
		logFail(`Manifest file not found: ${toPosixRel(MANIFEST_PATH, SITE_ROOT)}`);
		process.exit(1);
	}

	let manifest;
	try {
		manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8').replace(/^\uFEFF/, ''));
	} catch (err) {
		logFail(`Failed to parse ${toPosixRel(MANIFEST_PATH, SITE_ROOT)}: ${err.message}`);
		process.exit(1);
	}

	if (manifest?.schema_version !== '1.0') {
		logFail(`Unsupported schema_version "${String(manifest?.schema_version)}" (expected "1.0")`);
	}
	if (!manifest?.summary || typeof manifest.summary !== 'object') {
		logFail('Missing or invalid "summary" object');
	}
	if (!Array.isArray(manifest?.items)) {
		logFail('Missing or invalid "items" array');
	}

	if (hasFailure) {
		process.exit(1);
	}

	const items = manifest.items;
	const summary = manifest.summary;

	// 1. Validate summary counts strictly against items
	const batchCounts = new Map();
	let migratedTotal = 0;
	let pendingCount = 0;

	const seenTargetDocs = new Map();
	const seenLegacyNorm = new Map();

	for (let idx = 0; idx < items.length; idx += 1) {
		const item = items[idx];
		const label = `items[${idx}]`;
		if (!item || typeof item !== 'object') {
			logFail(`${label}: must be an object`);
			continue;
		}
		if (typeof item.subject !== 'string' || !/^[a-z0-9-]+$/.test(item.subject)) {
			logFail(`${label}: invalid subject "${String(item.subject)}" (must match /^[a-z0-9-]+$/)`);
		}
		if (item.status === 'migrated') {
			migratedTotal += 1;
			if (typeof item.batch === 'number' && Number.isInteger(item.batch) && item.batch >= 0) {
				batchCounts.set(item.batch, (batchCounts.get(item.batch) ?? 0) + 1);
			} else {
				logFail(`${label}: migrated item has invalid batch "${String(item.batch)}"`);
			}
		} else if (item.status === 'pending') {
			pendingCount += 1;
			if (item.batch !== null) {
				logFail(`${label}: pending item must have batch=null`);
			}
			if (item.target_doc !== null) {
				logFail(`${label}: pending item must have target_doc=null`);
			}
			if (item.verified !== false) {
				logFail(`${label}: pending item must have verified=false`);
			}
			if (!Array.isArray(item.widgets) || item.widgets.length !== 0) {
				logFail(`${label}: pending item must have widgets=[]`);
			}
			if (typeof item.legacy_source !== 'string' || item.legacy_source.trim().length === 0) {
				logFail(`${label}: pending item must have non-empty legacy_source`);
			}
			if (typeof item.title !== 'string') {
				logFail(`${label}: pending item must have string title`);
			} else {
				const titleLen = item.title.trim().length;
				if (titleLen < 4 || titleLen > 100) {
					logFail(`${label}: pending item title length must be 4..100 (got ${titleLen})`);
				}
			}
			if (
				item.planned_stage !== null &&
				(typeof item.planned_stage !== 'string' || !/^[a-z0-9-]+$/.test(item.planned_stage))
			) {
				logFail(
					`${label}: pending item planned_stage must be null or /^[a-z0-9-]+$/ (got ${JSON.stringify(item.planned_stage)})`,
				);
			}
		} else {
			logFail(`${label}: invalid status "${String(item.status)}"`);
		}

		// Duplicate checks across all items
		if (typeof item.target_doc === 'string' && item.target_doc.length > 0) {
			if (seenTargetDocs.has(item.target_doc)) {
				logFail(
					`Duplicate target_doc "${item.target_doc}" at items[${seenTargetDocs.get(item.target_doc)}] and ${label}`,
				);
			} else {
				seenTargetDocs.set(item.target_doc, idx);
			}
		}

		if (typeof item.legacy_source === 'string' && item.legacy_source.length > 0) {
			const norm = normalizeLegacySource(item.legacy_source);
			if (seenLegacyNorm.has(norm)) {
				logFail(
					`Duplicate normalized legacy_source "${norm}" at items[${seenLegacyNorm.get(norm)}] and ${label}`,
				);
			} else {
				seenLegacyNorm.set(norm, idx);
			}
		}
	}

	const expectedSummary = {
		total_items: items.length,
		migrated_foundation_count: batchCounts.get(0) ?? 0,
		migrated_batch1_count: batchCounts.get(1) ?? 0,
		migrated_batch2_count: batchCounts.get(2) ?? 0,
		migrated_total_count: migratedTotal,
		pending_count: pendingCount,
	};

	// Forward-compatible batch>=3 summary validation
	const futureBatches = new Set();
	for (const batchNum of batchCounts.keys()) {
		if (batchNum >= 3) futureBatches.add(batchNum);
	}
	for (const key of Object.keys(summary)) {
		const m = key.match(/^migrated_batch(\d+)_count$/);
		if (m) {
			const batchNum = Number(m[1]);
			if (batchNum >= 3) futureBatches.add(batchNum);
		}
	}
	for (const batchNum of [...futureBatches].sort((a, b) => a - b)) {
		expectedSummary[`migrated_batch${batchNum}_count`] = batchCounts.get(batchNum) ?? 0;
	}

	for (const [key, expected] of Object.entries(expectedSummary)) {
		if (summary[key] !== expected) {
			logFail(`summary.${key} mismatch: manifest has ${String(summary[key])}, expected ${expected}`);
		}
	}

	if (hasFailure) {
		process.exit(1);
	}

	// 2. Physical strip mode detection
	const subjectDirs = discoverSubjectDirs();
	if (subjectDirs.length === 0) {
		console.log('[PASS] Check Manifest (Strip Mode): 0 subjects on disk');
		process.exit(0);
	}

	// 3. Normal mode: verify disk docs <-> manifest 100% parity
	const diskDocs = new Map();
	for (const subject of subjectDirs) {
		const subjectPath = path.join(DOCS_ROOT, subject);
		for (const doc of collectLessonDocs(subjectPath, DOCS_ROOT)) {
			diskDocs.set(doc.rel, doc.fullPath);
		}
	}

	const widgetFiles = collectWidgetFiles();
	const registeredTargetDocs = new Set();

	for (let idx = 0; idx < items.length; idx += 1) {
		const item = items[idx];
		if (item.status !== 'migrated') continue;
		const label = `items[${idx}]`;

		if (typeof item.target_doc !== 'string' || item.target_doc.trim().length === 0) {
			logFail(`${label}: migrated item missing target_doc`);
			continue;
		}
		if (item.verified !== true) {
			logFail(`${label} (${item.target_doc}): migrated item must have verified=true`);
		}

		const fullPath = diskDocs.get(item.target_doc);
		if (!fullPath || !existsSync(fullPath)) {
			logFail(`${label}: target_doc "${item.target_doc}" not found on disk under src/content/docs/`);
			continue;
		}
		registeredTargetDocs.add(item.target_doc);

		const topDir = item.target_doc.split('/')[0];
		if (item.subject !== topDir) {
			logFail(`${label} (${item.target_doc}): subject "${item.subject}" does not match directory "${topDir}"`);
		}

		let fm;
		try {
			fm = parseFrontmatter(readFileSync(fullPath, 'utf8'));
		} catch (err) {
			logFail(`${label} (${item.target_doc}): frontmatter parse error: ${err.message}`);
			continue;
		}

		const fmWidgets = Array.isArray(fm.widgets) ? fm.widgets : [];
		const itemWidgets = Array.isArray(item.widgets) ? item.widgets : null;
		if (!itemWidgets || !arraysEqual(fmWidgets, itemWidgets)) {
			logFail(
				`${label} (${item.target_doc}): widgets mismatch (manifest=${JSON.stringify(item.widgets)}, frontmatter=${JSON.stringify(fmWidgets)})`,
			);
		}

		for (const widgetId of itemWidgets ?? []) {
			const expectedFile = `${widgetId}.html`;
			if (!widgetFiles.has(expectedFile)) {
				logFail(
					`${label} (${item.target_doc}): widget "${widgetId}" missing file public/widgets/${expectedFile}`,
				);
			}
		}

		if (typeof item.batch === 'number' && item.batch >= 1) {
			if (typeof item.legacy_source !== 'string' || item.legacy_source.trim().length === 0) {
				logFail(`${label} (${item.target_doc}): batch>=1 item must declare non-empty legacy_source`);
			} else if (fm.legacy_source !== item.legacy_source) {
				logFail(
					`${label} (${item.target_doc}): legacy_source mismatch (manifest=${JSON.stringify(item.legacy_source)}, frontmatter=${JSON.stringify(fm.legacy_source)})`,
				);
			}
		} else if (item.batch === 0) {
			if (item.legacy_source !== null) {
				logFail(`${label} (${item.target_doc}): batch=0 foundation item must have legacy_source=null`);
			}
		}
	}

	// Ensure every non-index course on disk is registered in migration_manifest.json
	for (const relDoc of diskDocs.keys()) {
		if (!registeredTargetDocs.has(relDoc)) {
			logFail(`Unregistered course on disk: "${relDoc}" is missing from migration_manifest.json`);
		}
	}

	// Ensure pending planned_stage directories exist when the subject exists on disk
	for (let idx = 0; idx < items.length; idx += 1) {
		const item = items[idx];
		if (item.status !== 'pending' || item.planned_stage === null) continue;
		if (typeof item.subject !== 'string' || !/^[a-z0-9-]+$/.test(item.subject)) continue;
		const subjectDir = path.join(DOCS_ROOT, item.subject);
		if (!existsSync(subjectDir) || !statSync(subjectDir).isDirectory()) continue;
		const stageDir = path.join(subjectDir, item.planned_stage);
		if (!existsSync(stageDir) || !statSync(stageDir).isDirectory()) {
			logFail(
				`items[${idx}] (${item.legacy_source}): planned_stage "${item.planned_stage}" does not exist as a directory under src/content/docs/${item.subject}/`,
			);
		}
	}

	if (hasFailure) {
		process.exit(1);
	}

	const batchBreakdown = [
		`${summary.migrated_foundation_count} foundation`,
		`${summary.migrated_batch1_count} batch1`,
		`${summary.migrated_batch2_count} batch2`,
		...[...futureBatches]
			.sort((a, b) => a - b)
			.map((b) => `${summary[`migrated_batch${b}_count`]} batch${b}`),
	].join(' + ');

	logPass(
		`${summary.total_items} total items (${summary.migrated_total_count} migrated = ${batchBreakdown}; ${summary.pending_count} pending), ${diskDocs.size} disk lessons verified, 0 duplicates`,
	);
}

main();
