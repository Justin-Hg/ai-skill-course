import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_ROOT = path.join(SITE_ROOT, 'src', 'content', 'docs');
const MANIFEST_PATH = path.join(SITE_ROOT, 'migration_manifest.json');
const OUTPUT_DIR = path.join(SITE_ROOT, 'public', '_roadmap');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'roadmap.json');
const BASE_PATH = '/ai-skill-course/learn';

function asciiCompare(a, b) {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

function toPosixRel(targetPath, baseDir) {
	return path.relative(baseDir, targetPath).split(path.sep).join('/');
}

function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripFencedCodeBlocks(markdown) {
	const lines = markdown.split(/\r?\n/);
	const out = [];
	let inFence = false;
	let fenceChar = '';
	let fenceLen = 0;

	for (const line of lines) {
		if (!inFence) {
			const backtickOpen = line.match(/^\s*(`{3,})[^`]*$/);
			const tildeOpen = !backtickOpen && line.match(/^\s*(~{3,})[^~]*$/);
			const openMatch = backtickOpen || tildeOpen;
			if (openMatch) {
				inFence = true;
				fenceChar = openMatch[1][0];
				fenceLen = openMatch[1].length;
				out.push('');
				continue;
			}
			out.push(line);
			continue;
		}

		const closeRe = new RegExp(`^\\s*${escapeRegExp(fenceChar)}{${fenceLen},}\\s*$`);
		if (closeRe.test(line)) {
			inFence = false;
			fenceChar = '';
			fenceLen = 0;
		}
		out.push('');
	}
	return out.join('\n');
}

function stripInlineCodeSpans(text) {
	let out = '';
	let i = 0;
	const n = text.length;

	while (i < n) {
		if (text[i] !== '`') {
			out += text[i];
			i += 1;
			continue;
		}

		let openEnd = i;
		while (openEnd < n && text[openEnd] === '`') openEnd += 1;
		const tickLen = openEnd - i;

		let search = openEnd;
		let closeStart = -1;
		let closeEnd = -1;
		while (search < n) {
			if (text[search] === '\n' && text[search + 1] === '\n') {
				break;
			}
			if (text[search] === '`') {
				let runEnd = search;
				while (runEnd < n && text[runEnd] === '`') runEnd += 1;
				if (runEnd - search === tickLen) {
					closeStart = search;
					closeEnd = runEnd;
					break;
				}
				search = runEnd;
				continue;
			}
			search += 1;
		}

		if (closeStart !== -1) {
			const spanText = text.slice(i, closeEnd);
			out += spanText.replace(/[^\n]/g, ' ');
			i = closeEnd;
		} else {
			out += text.slice(i, openEnd);
			i = openEnd;
		}
	}

	return out;
}

function stripHtmlComments(text) {
	return text.replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, ' '));
}

function stripCodeFromMarkdown(markdown) {
	return stripHtmlComments(stripInlineCodeSpans(stripFencedCodeBlocks(markdown)));
}

function countIndent(line) {
	const m = line.match(/^ */);
	return m ? m[0].length : 0;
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

function parseBlockScalar(lines, startIndex, headerMatch, parentIndent = 0) {
	const style = headerMatch[1];
	const modifiers = headerMatch[2] || '';
	const chomp = modifiers.includes('-') ? 'strip' : modifiers.includes('+') ? 'keep' : 'clip';
	const explicitIndentMatch = modifiers.match(/[1-9]/);
	const explicitIndent = explicitIndentMatch ? parentIndent + Number(explicitIndentMatch[0]) : null;

	const rawBlockLines = [];
	let i = startIndex;
	while (i < lines.length) {
		const line = lines[i];
		if (/^\s*$/.test(line)) {
			rawBlockLines.push('');
			i += 1;
			continue;
		}
		if (countIndent(line) <= parentIndent) {
			break;
		}
		rawBlockLines.push(line);
		i += 1;
	}

	let trailingBlanks = 0;
	while (rawBlockLines.length > 0 && rawBlockLines[rawBlockLines.length - 1] === '') {
		rawBlockLines.pop();
		trailingBlanks += 1;
	}

	if (rawBlockLines.length === 0) {
		const emptyVal = chomp === 'keep' ? '\n'.repeat(trailingBlanks) : '';
		return { value: emptyVal, nextIndex: i };
	}

	let blockIndent = explicitIndent;
	if (blockIndent === null) {
		for (const bl of rawBlockLines) {
			if (bl !== '') {
				blockIndent = countIndent(bl);
				break;
			}
		}
	}
	blockIndent = blockIndent ?? 0;

	const stripped = rawBlockLines.map((bl) => (bl === '' ? '' : bl.slice(Math.min(blockIndent, countIndent(bl)))));

	let result;
	if (style === '|') {
		result = stripped.join('\n');
	} else {
		const parts = [];
		for (let idx = 0; idx < stripped.length; idx += 1) {
			const cur = stripped[idx];
			if (idx === 0) {
				parts.push(cur);
				continue;
			}
			const prev = stripped[idx - 1];
			const curMoreIndented = cur.startsWith(' ') || cur.startsWith('\t');
			const prevMoreIndented = prev.startsWith(' ') || prev.startsWith('\t');

			if (cur === '') {
				parts.push('\n');
			} else if (prev === '') {
				parts.push(cur);
			} else if (curMoreIndented || prevMoreIndented) {
				parts.push('\n', cur);
			} else {
				parts.push(' ', cur);
			}
		}
		result = parts.join('');
	}

	if (chomp === 'keep') {
		result += '\n' + '\n'.repeat(trailingBlanks);
	} else if (chomp === 'clip') {
		result += '\n';
	}

	return { value: result, nextIndex: i };
}

function consumeNestedBlock(lines, startIndex) {
	const blockLines = [];
	let i = startIndex;
	while (i < lines.length) {
		const nextLine = lines[i];
		if (/^\s*$/.test(nextLine) || /^\s*#/.test(nextLine)) {
			i += 1;
			continue;
		}
		const indent = countIndent(nextLine);
		if (indent === 0 && !/^-(?:\s+.*|\s*)$/.test(nextLine)) {
			break;
		}
		blockLines.push(nextLine);
		i += 1;
	}
	return { blockLines, nextIndex: i };
}

function parseSidebarBlock(blockLines) {
	const obj = {};
	if (blockLines.length === 0) return obj;

	const baseIndent = countIndent(blockLines[0]);
	let i = 0;
	while (i < blockLines.length) {
		const line = blockLines[i];
		const indent = countIndent(line);
		if (indent > baseIndent) {
			i += 1;
			continue;
		}

		const subMatch = line.match(/^\s+([A-Za-z0-9_-]+)\s*:(.*)$/);
		if (!subMatch) {
			i += 1;
			continue;
		}
		const subKey = subMatch[1];
		const subRest = subMatch[2].trim();

		if (subRest === '') {
			i += 1;
			while (i < blockLines.length && countIndent(blockLines[i]) > baseIndent) {
				i += 1;
			}
			continue;
		}

		const scalarHeader = subRest.match(/^([|>])([+-]?\d*|\d*[+-]?)(?:\s+#.*)?$/);
		if (scalarHeader) {
			const parsed = parseBlockScalar(blockLines, i + 1, scalarHeader, baseIndent);
			obj[subKey] = parsed.value;
			i = parsed.nextIndex;
			continue;
		}

		obj[subKey] = parseScalar(subRest);
		i += 1;
	}
	return obj;
}

function parseFrontmatterAndBody(fileContent) {
	const clean = fileContent.replace(/^\uFEFF/, '');
	const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*))?$/);
	if (!match) {
		return { data: {}, body: clean };
	}

	const data = {};
	const body = match[2] ?? '';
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
			const scalarHeader = rest.match(/^([|>])([+-]?\d*|\d*[+-]?)(?:\s+#.*)?$/);
			if (scalarHeader) {
				const parsed = parseBlockScalar(lines, i + 1, scalarHeader, 0);
				data[key] = parsed.value;
				i = parsed.nextIndex;
				continue;
			}
			if (!rest.startsWith('[')) {
				data[key] = parseScalar(rest);
			}
			i += 1;
			continue;
		}

		const { blockLines, nextIndex } = consumeNestedBlock(lines, i + 1);
		i = nextIndex;
		if (key === 'sidebar') {
			data[key] = parseSidebarBlock(blockLines);
		}
	}

	return { data, body };
}

function normalizeInlineText(value) {
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function readJsonFile(filePath) {
	const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
	try {
		return JSON.parse(raw);
	} catch (err) {
		console.error(
			`[FAIL] Roadmap Generator: failed to parse ${toPosixRel(filePath, SITE_ROOT)}: ${err.message}`,
		);
		process.exit(1);
	}
}

function readMetaJson(dirPath, fallbackLabel) {
	const metaPath = path.join(dirPath, '_meta.json');
	let label = fallbackLabel;
	let order = 999;

	if (!existsSync(metaPath)) {
		return { label, order };
	}

	const parsed = readJsonFile(metaPath);
	if (typeof parsed?.label === 'string' && parsed.label.trim().length > 0) {
		label = parsed.label.trim();
	}
	if (typeof parsed?.order === 'number' && Number.isFinite(parsed.order)) {
		order = parsed.order;
	}
	return { label, order };
}

function discoverSubjects() {
	if (!existsSync(DOCS_ROOT)) return [];

	const entries = readdirSync(DOCS_ROOT, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);

	const subjects = [];
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;

		const fullPath = path.join(DOCS_ROOT, entry.name);
		const { label, order } = readMetaJson(fullPath, entry.name);
		subjects.push({
			dir: entry.name,
			label,
			order,
			fullPath,
		});
	}

	subjects.sort((a, b) => {
		if (a.order !== b.order) return a.order - b.order;
		return asciiCompare(a.dir, b.dir);
	});

	return subjects;
}

function readLessonFile(filePath, subjectDirName, subjectRootDir) {
	const raw = readFileSync(filePath, 'utf8');
	const { data, body } = parseFrontmatterAndBody(raw);
	const relInSubject = toPosixRel(filePath, subjectRootDir);
	const relSlug = relInSubject.replace(/\.mdx?$/i, '');
	const fallbackTitle = path.basename(filePath).replace(/\.mdx?$/i, '');
	const title = normalizeInlineText(data.title) || fallbackTitle;
	const summary = normalizeInlineText(data.summary);
	const sidebarOrder =
		data.sidebar &&
		typeof data.sidebar === 'object' &&
		typeof data.sidebar.order === 'number' &&
		Number.isFinite(data.sidebar.order)
			? data.sidebar.order
			: Number.POSITIVE_INFINITY;
	const strippedBody = stripCodeFromMarkdown(body);
	const hasDeepDive = /<details\b[^>]*class=["'][^"']*\bdeep-dive\b/i.test(strippedBody);

	return {
		status: 'lit',
		title,
		summary,
		url: `${BASE_PATH}/${subjectDirName}/${relSlug}/`,
		hasDeepDive,
		_order: sidebarOrder,
		_sortKey: relSlug,
	};
}

function collectLessonsInDir(dirPath, subjectDirName, subjectRootDir, recursive) {
	if (!existsSync(dirPath)) return [];
	const results = [];
	const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);

	for (const entry of entries) {
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
		const fullPath = path.join(dirPath, entry.name);
		if (entry.isDirectory()) {
			if (recursive) {
				results.push(...collectLessonsInDir(fullPath, subjectDirName, subjectRootDir, true));
			}
			continue;
		}
		if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
			const baseName = entry.name.replace(/\.mdx?$/i, '');
			if (baseName.toLowerCase() === 'index') continue;
			results.push(readLessonFile(fullPath, subjectDirName, subjectRootDir));
		}
	}

	return results;
}

function sortLitItems(items) {
	items.sort((a, b) => {
		if (a._order !== b._order) return a._order - b._order;
		return asciiCompare(a._sortKey, b._sortKey);
	});
	return items.map(({ _order, _sortKey, ...rest }) => rest);
}

function writeRoadmap(payload) {
	mkdirSync(OUTPUT_DIR, { recursive: true });
	const serialized = `${JSON.stringify(payload, null, 2)}\n`;
	writeFileSync(OUTPUT_PATH, serialized, { encoding: 'utf8' });
	return Buffer.byteLength(serialized, 'utf8');
}

function main() {
	const discoveredSubjects = discoverSubjects();

	if (discoveredSubjects.length === 0) {
		const emptyPayload = {
			schema_version: '1.0',
			total: 0,
			lit: 0,
			pending: 0,
			deep_dive_lit: 0,
			academies: [],
		};
		const bytes = writeRoadmap(emptyPayload);
		console.log(
			`[PASS] Roadmap Generator (Strip Mode): wrote ${toPosixRel(OUTPUT_PATH, SITE_ROOT)} (${bytes}B, 0 academies)`,
		);
		return;
	}

	let manifestItems = [];
	if (existsSync(MANIFEST_PATH)) {
		const parsed = readJsonFile(MANIFEST_PATH);
		if (Array.isArray(parsed?.items)) {
			manifestItems = parsed.items;
		}
	}

	const academies = [];
	let totalLit = 0;
	let totalPending = 0;
	let totalDeepDiveLit = 0;

	for (const subject of discoveredSubjects) {
		const entries = readdirSync(subject.fullPath, { withFileTypes: true }).sort((a, b) =>
			asciiCompare(a.name, b.name),
		);

		const stageDirs = [];
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;
			if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
			const stagePath = path.join(subject.fullPath, entry.name);
			const meta = readMetaJson(stagePath, entry.name);
			stageDirs.push({
				id: entry.name,
				label: meta.label,
				order: meta.order,
				fullPath: stagePath,
			});
		}

		stageDirs.sort((a, b) => {
			if (a.order !== b.order) return a.order - b.order;
			return asciiCompare(a.id, b.id);
		});

		const stageMap = new Map();
		for (const st of stageDirs) {
			const litItems = sortLitItems(
				collectLessonsInDir(st.fullPath, subject.dir, subject.fullPath, true),
			);
			stageMap.set(st.id, {
				id: st.id,
				label: st.label,
				order: st.order,
				litItems,
				pendingItems: [],
			});
		}

		const rootLitItems = sortLitItems(
			collectLessonsInDir(subject.fullPath, subject.dir, subject.fullPath, false),
		);
		const defaultStage = {
			id: '_default',
			label: '核心专题',
			order: 0,
			litItems: rootLitItems,
			pendingItems: [],
		};

		const subjectPending = manifestItems.filter(
			(item) => item && item.status === 'pending' && item.subject === subject.dir,
		);
		for (const pendingItem of subjectPending) {
			const title =
				normalizeInlineText(pendingItem.title) ||
				normalizeInlineText(pendingItem.legacy_source) ||
				'未命名待点亮课程';
			const targetStageId =
				typeof pendingItem.planned_stage === 'string' && stageMap.has(pendingItem.planned_stage)
					? pendingItem.planned_stage
					: null;
			const record = {
				status: 'pending',
				title,
				plannedStage: targetStageId,
			};
			if (targetStageId) {
				stageMap.get(targetStageId).pendingItems.push(record);
			} else {
				defaultStage.pendingItems.push(record);
			}
		}

		const orderedStages = [];
		if (defaultStage.litItems.length > 0 || defaultStage.pendingItems.length > 0) {
			orderedStages.push(defaultStage);
		}
		for (const st of stageDirs) {
			const bucket = stageMap.get(st.id);
			if (bucket.litItems.length > 0 || bucket.pendingItems.length > 0) {
				orderedStages.push(bucket);
			}
		}

		let academyLit = 0;
		let academyPending = 0;
		let academyDeepDive = 0;

		const stagesPayload = orderedStages.map((bucket) => {
			const litCount = bucket.litItems.length;
			const pendingCount = bucket.pendingItems.length;
			const deepCount = bucket.litItems.filter((it) => it.hasDeepDive).length;

			academyLit += litCount;
			academyPending += pendingCount;
			academyDeepDive += deepCount;

			return {
				id: bucket.id,
				label: bucket.label,
				order: bucket.order,
				total: litCount + pendingCount,
				lit: litCount,
				pending: pendingCount,
				items: [...bucket.litItems, ...bucket.pendingItems],
			};
		});

		totalLit += academyLit;
		totalPending += academyPending;
		totalDeepDiveLit += academyDeepDive;

		academies.push({
			id: subject.dir,
			label: subject.label,
			order: subject.order,
			url: `${BASE_PATH}/${subject.dir}/`,
			total: academyLit + academyPending,
			lit: academyLit,
			pending: academyPending,
			deep_dive_lit: academyDeepDive,
			stages: stagesPayload,
		});
	}

	const payload = {
		schema_version: '1.0',
		total: totalLit + totalPending,
		lit: totalLit,
		pending: totalPending,
		deep_dive_lit: totalDeepDiveLit,
		academies,
	};

	const bytes = writeRoadmap(payload);
	console.log(
		`[PASS] Roadmap Generator: wrote ${toPosixRel(OUTPUT_PATH, SITE_ROOT)} (${bytes}B, total=${payload.total}, lit=${payload.lit}, pending=${payload.pending}, deep_dive_lit=${payload.deep_dive_lit})`,
	);
}

main();
