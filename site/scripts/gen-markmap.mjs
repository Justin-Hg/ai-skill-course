import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignIds } from '@markmap/core';

const SITE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_ROOT = path.join(SITE_ROOT, 'src', 'content', 'docs');
const OUTPUT_DIR = path.join(SITE_ROOT, 'public', '_markmap');
const BASE_PATH = '/ai-skill-course/learn';
const SITE_ROOT_TITLE = 'AI 技能学院';

function asciiCompare(a, b) {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

function toPosixRel(targetPath, baseDir) {
	return path.relative(baseDir, targetPath).split(path.sep).join('/');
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
			throw new Error(`Unclosed double-quoted value: ${trimmed}`);
		}
		return JSON.parse(trimmed);
	}
	if (trimmed.startsWith("'")) {
		if (!trimmed.endsWith("'") || trimmed.length < 2) {
			throw new Error(`Unclosed single-quoted value: ${trimmed}`);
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

function parseFrontmatter(fileContent) {
	const clean = fileContent.replace(/^\uFEFF/, '');
	const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n[\s\S]*)?$/);
	if (!match) {
		return {};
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

	return data;
}

function normalizeInlineText(value) {
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function readMetaJson(dirPath, fallbackLabel) {
	const metaPath = path.join(dirPath, '_meta.json');
	let label = fallbackLabel;
	let order = 999;

	if (!existsSync(metaPath)) {
		return { label, order, hasMeta: false };
	}

	try {
		const parsed = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''));
		if (typeof parsed?.label === 'string' && parsed.label.trim().length > 0) {
			label = parsed.label.trim();
		}
		if (typeof parsed?.order === 'number' && Number.isFinite(parsed.order)) {
			order = parsed.order;
		}
		return { label, order, hasMeta: true };
	} catch (err) {
		console.error(
			`[FAIL] Markmap Generator: failed to parse ${toPosixRel(metaPath, SITE_ROOT)}: ${err.message}`,
		);
		process.exit(1);
	}
}

function makeTextNode(type, text, children = []) {
	return {
		id: '',
		type,
		content: [{ type: 'text', value: text }],
		notes: [],
		data: {},
		children,
	};
}

function makeLinkNode(type, text, url, children = []) {
	return {
		id: '',
		type,
		content: [
			{
				type: 'link',
				url,
				children: [{ type: 'text', value: text }],
			},
		],
		notes: [],
		data: {},
		children,
	};
}

function readDocMeta(filePath, fallbackTitle) {
	const raw = readFileSync(filePath, 'utf8');
	const fm = parseFrontmatter(raw);
	const title = normalizeInlineText(fm.title) || fallbackTitle;
	const summary = normalizeInlineText(fm.summary);
	const sidebarOrder =
		fm.sidebar &&
		typeof fm.sidebar === 'object' &&
		typeof fm.sidebar.order === 'number' &&
		Number.isFinite(fm.sidebar.order)
			? fm.sidebar.order
			: Number.POSITIVE_INFINITY;

	return { title, summary, sidebarOrder };
}

function buildDirectoryItems(currentDir, subjectDirName, subjectRootDir) {
	if (!existsSync(currentDir)) return [];

	const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);

	const items = [];

	for (const entry of entries) {
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
		const fullPath = path.join(currentDir, entry.name);

		if (entry.isDirectory()) {
			const childItems = buildDirectoryItems(fullPath, subjectDirName, subjectRootDir);
			const relSubdir = toPosixRel(fullPath, subjectRootDir);
			const meta = readMetaJson(fullPath, entry.name);

			const indexMdx = path.join(fullPath, 'index.mdx');
			const indexMd = path.join(fullPath, 'index.md');
			const indexFile = existsSync(indexMdx) ? indexMdx : existsSync(indexMd) ? indexMd : null;

			if (childItems.length === 0 && !indexFile) {
				continue;
			}

			let label = meta.label;
			let order = meta.hasMeta ? meta.order : Number.POSITIVE_INFINITY;
			let url = null;

			if (indexFile) {
				const indexMeta = readDocMeta(indexFile, entry.name);
				if (!meta.hasMeta) {
					label = indexMeta.title;
					order = indexMeta.sidebarOrder;
				}
				url = `${BASE_PATH}/${subjectDirName}/${relSubdir}/`;
			}

			const node = url
				? makeLinkNode('heading', label, url, childItems)
				: makeTextNode('heading', label, childItems);

			items.push({
				order,
				sortKey: relSubdir,
				node,
			});
			continue;
		}

		if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
			const baseName = entry.name.replace(/\.mdx?$/i, '');
			// Exclude directory index.md / index.mdx from child leaves
			if (baseName.toLowerCase() === 'index') {
				continue;
			}

			const relInSubject = toPosixRel(fullPath, subjectRootDir);
			const urlSlug = relInSubject.replace(/\.mdx?$/i, '');
			const { title, summary, sidebarOrder } = readDocMeta(fullPath, baseName);
			const url = `${BASE_PATH}/${subjectDirName}/${urlSlug}/`;
			const children = summary ? [makeTextNode('listItem', summary)] : [];

			items.push({
				order: sidebarOrder,
				sortKey: relInSubject,
				node: makeLinkNode('listItem', title, url, children),
			});
		}
	}

	items.sort((a, b) => {
		if (a.order !== b.order) return a.order - b.order;
		return asciiCompare(a.sortKey, b.sortKey);
	});

	return items.map((item) => item.node);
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

function cleanOutputDir() {
	mkdirSync(OUTPUT_DIR, { recursive: true });
	const existing = readdirSync(OUTPUT_DIR, { withFileTypes: true });
	for (const entry of existing) {
		if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
			unlinkSync(path.join(OUTPUT_DIR, entry.name));
		}
	}
}

function writeTreeJson(fileName, tree) {
	assignIds(tree);
	const targetPath = path.join(OUTPUT_DIR, fileName);
	const serialized = `${JSON.stringify(tree, null, 2)}\n`;
	writeFileSync(targetPath, serialized, { encoding: 'utf8' });
	return { targetPath, bytes: Buffer.byteLength(serialized, 'utf8') };
}

function main() {
	const subjects = discoverSubjects();
	cleanOutputDir();

	const allSubjectBranches = [];
	const generated = [];

	for (const subject of subjects) {
		const children = buildDirectoryItems(subject.fullPath, subject.dir, subject.fullPath);

		const subjectTree = makeTextNode('heading', subject.label, structuredClone(children));
		const written = writeTreeJson(`${subject.dir}.json`, subjectTree);
		generated.push(`${subject.dir}.json (${written.bytes}B)`);

		const branchUrl = `${BASE_PATH}/${subject.dir}/`;
		allSubjectBranches.push(
			makeLinkNode('heading', subject.label, branchUrl, structuredClone(children)),
		);
	}

	const allTree = makeTextNode('heading', SITE_ROOT_TITLE, allSubjectBranches);
	const allWritten = writeTreeJson('_all.json', allTree);
	generated.unshift(`_all.json (${allWritten.bytes}B)`);

	console.log(
		`[PASS] Markmap Generator: generated ${generated.length} file(s) in ${toPosixRel(OUTPUT_DIR, SITE_ROOT)} [${generated.join(', ')}]`,
	);
}

main();
