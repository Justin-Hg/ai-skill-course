import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_ROOT = path.join(SITE_ROOT, 'src', 'content', 'docs');
const WIDGETS_ROOT = path.join(SITE_ROOT, 'public', 'widgets');
const LLMS_OUTPUT = path.join(SITE_ROOT, 'public', 'llms.txt');

const BASE_URL = 'https://justin-hg.github.io/ai-skill-course/learn';
const SITE_HEADER = '# AI 技能学院 (ai-skill-course)';

const SLUG_RE = /^[a-z0-9-]+$/;
const FORBIDDEN_MEDIA_RE = /\.(mp4|mov|wav|m4v|avi|mkv)$/i;
const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2,097,152 bytes (2MB)
const WARN_WIDGET_BYTES = 10 * 1024; // 10,240 bytes (10KB)
const SKIP_SCAN_DIRS = new Set(['node_modules', 'dist', '.astro', '.git']);

const checkOnly = process.argv.includes('--check-only');
let hasFailure = false;

function toPosixRel(targetPath, baseDir = SITE_ROOT) {
	return path.relative(baseDir, targetPath).split(path.sep).join('/');
}

function asciiCompare(a, b) {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function logPass(section, detail) {
	console.log(`[PASS] ${section}: ${detail}`);
}

function logWarn(section, detail) {
	console.warn(`[WARN] ${section}: ${detail}`);
}

function logFail(section, detail) {
	hasFailure = true;
	console.error(`[FAIL] ${section}: ${detail}`);
}

function stripFencedCodeBlocks(markdown) {
	const lines = markdown.split(/\r?\n/);
	const out = [];
	let inFence = false;
	let fenceChar = '';
	let fenceLen = 0;

	for (const line of lines) {
		const openMatch = !inFence && line.match(/^\s*(`{3,}|~{3,})/);
		if (openMatch) {
			inFence = true;
			fenceChar = openMatch[1][0];
			fenceLen = openMatch[1].length;
			out.push('');
			continue;
		}
		if (inFence) {
			const closeRe = new RegExp(`^\\s*${escapeRegExp(fenceChar)}{${fenceLen},}\\s*$`);
			if (closeRe.test(line)) {
				inFence = false;
				fenceChar = '';
				fenceLen = 0;
			}
			out.push('');
			continue;
		}
		out.push(line);
	}
	return out.join('\n');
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
			if (current.trim() === '') {
				throw new Error(`Empty element in inline array: ${trimmed}`);
			}
			items.push(parseScalar(current));
			current = '';
			continue;
		}
		current += ch;
	}

	if (quote) {
		throw new Error(`Unclosed quote in inline array: ${trimmed}`);
	}
	if (current.trim() !== '') {
		items.push(parseScalar(current));
	}
	return items;
}

function parseFrontmatter(fileContent) {
	const clean = fileContent.replace(/^\uFEFF/, '');
	const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*))?$/);
	if (!match) {
		throw new Error('Missing or unclosed YAML frontmatter block (--- ... ---)');
	}

	const yamlBlock = match[1];
	const body = match[2] ?? '';
	const data = {};
	const lines = yamlBlock.split(/\r?\n/);

	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (/^\s*$/.test(line) || /^\s*#/.test(line)) {
			i += 1;
			continue;
		}

		const topMatch = line.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/);
		if (!topMatch) {
			throw new Error(`Invalid YAML frontmatter line ${i + 1}: ${line}`);
		}

		const key = topMatch[1];
		const rest = topMatch[2].trim();

		if (rest !== '') {
			if (rest.startsWith('[')) {
				data[key] = parseInlineArray(rest);
			} else {
				data[key] = parseScalar(rest);
			}
			i += 1;
			continue;
		}

		// Nested block (either list `- item` or map `subkey: value`)
		const childLines = [];
		i += 1;
		while (i < lines.length) {
			const nextLine = lines[i];
			if (/^\s*$/.test(nextLine) || /^\s*#/.test(nextLine)) {
				i += 1;
				continue;
			}
			if (!/^\s+/.test(nextLine)) break;
			childLines.push(nextLine);
			i += 1;
		}

		if (childLines.length === 0) {
			data[key] = null;
			continue;
		}

		const firstTrimmed = childLines[0].trim();
		if (firstTrimmed.startsWith('-')) {
			const list = [];
			for (const child of childLines) {
				const itemMatch = child.match(/^\s*-\s+(.*)$/);
				if (!itemMatch) {
					throw new Error(`Invalid YAML list item under "${key}": ${child}`);
				}
				list.push(parseScalar(itemMatch[1]));
			}
			data[key] = list;
		} else {
			const obj = {};
			for (const child of childLines) {
				const subMatch = child.match(/^\s+([A-Za-z0-9_-]+)\s*:(.*)$/);
				if (!subMatch) {
					throw new Error(`Invalid YAML nested entry under "${key}": ${child}`);
				}
				const subKey = subMatch[1];
				const subRest = subMatch[2].trim();
				obj[subKey] = subRest.startsWith('[') ? parseInlineArray(subRest) : parseScalar(subRest);
			}
			data[key] = obj;
		}
	}

	return { data, body };
}

function collectMarkdownFiles(dirPath) {
	if (!existsSync(dirPath)) return [];
	const files = [];
	const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);

	for (const entry of entries) {
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
		const fullPath = path.join(dirPath, entry.name);
		if (entry.isDirectory()) {
			files.push(...collectMarkdownFiles(fullPath));
		} else if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
			files.push(fullPath);
		}
	}
	return files;
}

function collectAllFilesRecursive(dirPath, skipDirNames = new Set()) {
	if (!existsSync(dirPath)) return [];
	const files = [];
	const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);

	for (const entry of entries) {
		const fullPath = path.join(dirPath, entry.name);
		if (entry.isDirectory()) {
			if (skipDirNames.has(entry.name)) continue;
			files.push(...collectAllFilesRecursive(fullPath, skipDirNames));
		} else if (entry.isFile()) {
			files.push(fullPath);
		}
	}
	return files;
}

function check1Subjects() {
	const failures = [];
	const subjects = [];

	if (!existsSync(DOCS_ROOT)) {
		logFail('Check 1 (Subject Naming)', `Docs directory not found: ${toPosixRel(DOCS_ROOT)}`);
		return subjects;
	}

	const entries = readdirSync(DOCS_ROOT, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);

	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;

		const dirName = entry.name;
		const subjectDir = path.join(DOCS_ROOT, dirName);
		if (!SLUG_RE.test(dirName)) {
			failures.push(`Invalid subject directory name "${dirName}" (must match /^[a-z0-9-]+$/)`);
		}

		let label = dirName;
		let order = 999;
		const metaPath = path.join(subjectDir, '_meta.json');
		if (existsSync(metaPath)) {
			try {
				const parsed = JSON.parse(readFileSync(metaPath, 'utf8'));
				if (typeof parsed?.label === 'string' && parsed.label.trim().length > 0) {
					label = parsed.label.trim();
				}
				if (typeof parsed?.order === 'number' && Number.isFinite(parsed.order)) {
					order = parsed.order;
				}
			} catch (err) {
				failures.push(`Failed to parse ${toPosixRel(metaPath)}: ${err.message}`);
			}
		}

		subjects.push({ dir: dirName, label, order, fullPath: subjectDir });
	}

	subjects.sort((a, b) => {
		if (a.order !== b.order) return a.order - b.order;
		return asciiCompare(a.dir, b.dir);
	});

	if (failures.length > 0) {
		for (const msg of failures) logFail('Check 1 (Subject Naming)', msg);
	} else {
		logPass(
			'Check 1 (Subject Naming)',
			`${subjects.length} subject director${subjects.length === 1 ? 'y' : 'ies'} verified`,
		);
	}

	return subjects;
}

function check2KernelZeroBusinessTerms(subjects) {
	const terms = new Map(); // term -> source description

	for (const subject of subjects) {
		terms.set(subject.dir, `subject id "${subject.dir}"`);
		if (subject.label && subject.label !== subject.dir) {
			terms.set(subject.label, `subject label "${subject.label}"`);
		}
		const lessonFiles = collectMarkdownFiles(subject.fullPath);
		for (const lessonPath of lessonFiles) {
			const slug = path.basename(lessonPath).replace(/\.mdx?$/i, '');
			if (slug && slug !== 'index') {
				terms.set(slug, `lesson slug "${slug}"`);
			}
		}
	}

	const kernelFiles = [];
	const astroConfig = path.join(SITE_ROOT, 'astro.config.mjs');
	const contentConfig = path.join(SITE_ROOT, 'src', 'content.config.ts');
	const componentsDir = path.join(SITE_ROOT, 'src', 'components');

	if (existsSync(astroConfig)) kernelFiles.push(astroConfig);
	if (existsSync(contentConfig)) kernelFiles.push(contentConfig);
	if (existsSync(componentsDir)) {
		kernelFiles.push(...collectAllFilesRecursive(componentsDir));
	}

	const hits = [];
	for (const filePath of kernelFiles) {
		const content = readFileSync(filePath, 'utf8');
		const relPath = toPosixRel(filePath);
		for (const [term, origin] of terms.entries()) {
			let matched = false;
			if (/^[a-z0-9-]+$/i.test(term)) {
				const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(term)}(?![a-z0-9])`, 'i');
				matched = re.test(content);
			} else {
				matched = content.toLowerCase().includes(term.toLowerCase());
			}
			if (matched) {
				hits.push(`${relPath} matched ${origin}`);
			}
		}
	}

	if (hits.length > 0) {
		for (const hit of hits) {
			logFail('Check 2 (Kernel Zero-Business-Term Guard)', hit);
		}
	} else {
		logPass(
			'Check 2 (Kernel Zero-Business-Term Guard)',
			`${kernelFiles.length} kernel file(s) clean against ${terms.size} dynamic term(s)`,
		);
	}
}

function check3FrontmatterAndMdx() {
	const docFiles = collectMarkdownFiles(DOCS_ROOT);
	const docs = [];
	const failures = [];

	for (const filePath of docFiles) {
		const relPath = toPosixRel(filePath);
		const relToDocs = toPosixRel(filePath, DOCS_ROOT);
		const ext = path.extname(filePath).toLowerCase();
		const raw = readFileSync(filePath, 'utf8');

		let parsed;
		try {
			parsed = parseFrontmatter(raw);
		} catch (err) {
			failures.push(`${relPath}: ${err.message}`);
			continue;
		}

		const { data, body } = parsed;
		const strippedBody = stripFencedCodeBlocks(body);

		if (typeof data.title !== 'string' || data.title.trim().length === 0) {
			failures.push(`${relPath}: "title" is required and must be a non-empty string`);
		}

		if (typeof data.summary !== 'string') {
			failures.push(`${relPath}: "summary" is required and must be a string`);
		} else if (data.summary.length < 10 || data.summary.length > 160) {
			failures.push(
				`${relPath}: "summary" length must be 10..160 (got ${data.summary.length})`,
			);
		}

		let widgets = [];
		if (data.widgets !== undefined && data.widgets !== null) {
			if (!Array.isArray(data.widgets)) {
				failures.push(`${relPath}: "widgets" must be an array of strings`);
			} else {
				for (const item of data.widgets) {
					if (typeof item !== 'string' || !SLUG_RE.test(item)) {
						failures.push(
							`${relPath}: invalid widget id "${String(item)}" (must match /^[a-z0-9-]+$/)`,
						);
					}
				}
				widgets = data.widgets.filter((item) => typeof item === 'string');
			}
		}

		if (ext === '.md' && /<WidgetEmbed(?=\s|\/|>|$)/.test(strippedBody)) {
			failures.push(
				`${relPath}: <WidgetEmbed> found in .md file; rename file to .mdx to render MDX components`,
			);
		}

		let sidebarOrder = Number.POSITIVE_INFINITY;
		if (
			data.sidebar &&
			typeof data.sidebar === 'object' &&
			typeof data.sidebar.order === 'number' &&
			Number.isFinite(data.sidebar.order)
		) {
			sidebarOrder = data.sidebar.order;
		}

		docs.push({
			filePath,
			relPath,
			relToDocs,
			ext,
			title: typeof data.title === 'string' ? data.title.trim() : '',
			summary: typeof data.summary === 'string' ? data.summary.trim() : '',
			widgets,
			sidebarOrder,
			strippedBody,
		});
	}

	if (failures.length > 0) {
		for (const msg of failures) logFail('Check 3 (Frontmatter & MDX Contract)', msg);
	} else {
		logPass('Check 3 (Frontmatter & MDX Contract)', `${docs.length} markdown doc(s) valid`);
	}

	return docs;
}

function collectWidgetHtmlFiles(dirPath) {
	if (!existsSync(dirPath)) return [];
	const results = [];

	function walk(currentDir, relSegments) {
		const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
			asciiCompare(a.name, b.name),
		);
		for (const entry of entries) {
			if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
			const fullPath = path.join(currentDir, entry.name);
			if (entry.isDirectory()) {
				walk(fullPath, [...relSegments, entry.name]);
			} else if (entry.isFile() && /\.html$/i.test(entry.name)) {
				results.push({
					fullPath,
					relFromWidgets: [...relSegments, entry.name].join('/'),
					isTopLevel: relSegments.length === 0,
					id: entry.name.replace(/\.html$/i, ''),
				});
			}
		}
	}

	walk(dirPath, []);
	return results;
}

function check4WidgetsAndOrphans(docs) {
	const failures = [];
	const allReferencedIds = new Set();

	for (const doc of docs) {
		const bodyIds = new Set();
		const rawTagStarts = [...doc.strippedBody.matchAll(/<WidgetEmbed(?=\s|\/|>|$)/g)];

		if (rawTagStarts.length > 0) {
			for (const startMatch of rawTagStarts) {
				const slice = doc.strippedBody.slice(startMatch.index);
				const tagMatch = slice.match(/^<WidgetEmbed\b[^>]*>/);
				if (!tagMatch) {
					failures.push(`${doc.relPath}: unclosed <WidgetEmbed tag`);
					continue;
				}
				const validMatch = tagMatch[0].match(/^<WidgetEmbed[\s\S]*?(?<=\s)id="([a-z0-9-]+)"/);
				if (!validMatch) {
					failures.push(
						`${doc.relPath}: <WidgetEmbed> missing valid id="[a-z0-9-]+" attribute`,
					);
					continue;
				}
				bodyIds.add(validMatch[1]);
			}
		}

		const fmIds = new Set(doc.widgets);

		// Rule 1: Bidirectional exact equality between body <WidgetEmbed id> and frontmatter widgets
		const missingInFm = [...bodyIds].filter((id) => !fmIds.has(id));
		const missingInBody = [...fmIds].filter((id) => !bodyIds.has(id));
		if (missingInFm.length > 0) {
			failures.push(
				`${doc.relPath}: <WidgetEmbed> id(s) not listed in frontmatter widgets: ${missingInFm.join(', ')}`,
			);
		}
		if (missingInBody.length > 0) {
			failures.push(
				`${doc.relPath}: frontmatter widgets not embedded via <WidgetEmbed>: ${missingInBody.join(', ')}`,
			);
		}

		// Rule 2: Every declared widget id must exist at site/public/widgets/<id>.html
		for (const id of fmIds) {
			allReferencedIds.add(id);
			const expectedFile = path.join(WIDGETS_ROOT, `${id}.html`);
			if (!existsSync(expectedFile) || !statSync(expectedFile).isFile()) {
				failures.push(
					`${doc.relPath}: widget "${id}" missing file public/widgets/${id}.html`,
				);
			}
		}
		for (const id of bodyIds) {
			allReferencedIds.add(id);
		}
	}

	// Rule 3: Orphan HTML scan under site/public/widgets/ (skipping _* dirs and _* files)
	const widgetHtmlFiles = collectWidgetHtmlFiles(WIDGETS_ROOT);
	for (const wf of widgetHtmlFiles) {
		if (!wf.isTopLevel || !allReferencedIds.has(wf.id)) {
			failures.push(
				`public/widgets/${wf.relFromWidgets}: orphan widget HTML not referenced by any lesson`,
			);
		}
	}

	if (failures.length > 0) {
		for (const msg of failures) logFail('Check 4 (Widget Contract & Orphans)', msg);
	} else {
		logPass(
			'Check 4 (Widget Contract & Orphans)',
			`${allReferencedIds.size} referenced widget(s), ${widgetHtmlFiles.length} widget HTML file(s), 0 orphans`,
		);
	}
}

function check5SiteSizeAndMedia() {
	const files = collectAllFilesRecursive(SITE_ROOT, SKIP_SCAN_DIRS);
	const failures = [];
	const warnings = [];

	for (const filePath of files) {
		const relPath = toPosixRel(filePath);
		const size = statSync(filePath).size;

		if (FORBIDDEN_MEDIA_RE.test(filePath)) {
			failures.push(`${relPath}: forbidden media extension`);
		}

		if (size > MAX_FILE_BYTES) {
			failures.push(`${relPath}: file size ${size} bytes exceeds 2MB (${MAX_FILE_BYTES} bytes) limit`);
		}

		// Widget > 10KB soft warning (non-_ files not in _* dirs under public/widgets/)
		const relToWidgets = toPosixRel(filePath, WIDGETS_ROOT);
		if (!relToWidgets.startsWith('..') && relToWidgets !== '') {
			const segments = relToWidgets.split('/');
			const hasUnderscoreSegment = segments.some((seg) => seg.startsWith('_') || seg.startsWith('.'));
			if (!hasUnderscoreSegment && /\.html$/i.test(filePath) && size > WARN_WIDGET_BYTES) {
				warnings.push(
					`${relPath}: widget HTML is ${size} bytes (> ${WARN_WIDGET_BYTES} bytes soft warning)`,
				);
			}
		}
	}

	for (const msg of warnings) {
		logWarn('Check 5 (Size & Media)', msg);
	}

	if (failures.length > 0) {
		for (const msg of failures) logFail('Check 5 (Size & Media)', msg);
	} else {
		logPass('Check 5 (Size & Media)', `${files.length} file(s) scanned under site/, all within limits`);
	}
}

function buildLlmsTxt(subjects, docs) {
	const indexDoc = docs.find((d) => d.relToDocs === 'index.md' || d.relToDocs === 'index.mdx');
	const indexSummary = indexDoc?.summary ?? '';

	const lines = [SITE_HEADER, ''];
	if (indexSummary) {
		lines.push(indexSummary, '');
	}

	for (const subject of subjects) {
		const prefix = `${subject.dir}/`;
		const subjectDocs = docs
			.filter((d) => d.relToDocs.startsWith(prefix))
			.map((d) => {
				const relInSubject = d.relToDocs.slice(prefix.length);
				const slug = relInSubject.replace(/\.mdx?$/i, '');
				return { ...d, relInSubject, slug };
			})
			.sort((a, b) => {
				if (a.sidebarOrder !== b.sidebarOrder) return a.sidebarOrder - b.sidebarOrder;
				return asciiCompare(a.relInSubject, b.relInSubject);
			});

		if (subjectDocs.length === 0) continue;

		lines.push(`## ${subject.label} (${subject.dir})`, '');
		for (const lesson of subjectDocs) {
			const urlSlug = lesson.slug.replace(/(?:^|\/)index$/i, '');
			const url = urlSlug
				? `${BASE_URL}/${subject.dir}/${urlSlug}/`
				: `${BASE_URL}/${subject.dir}/`;
			const widgetSuffix =
				lesson.widgets.length > 0 ? ` [widgets: ${lesson.widgets.join(', ')}]` : '';
			lines.push(`- [${lesson.title}](${url}): ${lesson.summary}${widgetSuffix}`);
		}
		lines.push('');
	}

	return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

function main() {
	const subjects = check1Subjects();
	check2KernelZeroBusinessTerms(subjects);
	const docs = check3FrontmatterAndMdx();
	check4WidgetsAndOrphans(docs);
	check5SiteSizeAndMedia();

	if (hasFailure) {
		console.error('[FAIL] Summary: one or more tier-0 checks failed.');
		process.exit(1);
	}

	const llmsContent = buildLlmsTxt(subjects, docs);
	if (checkOnly) {
		logPass('llms.txt', `Skipped writing (--check-only); generated ${llmsContent.length} chars in memory`);
	} else {
		mkdirSync(path.dirname(LLMS_OUTPUT), { recursive: true });
		writeFileSync(LLMS_OUTPUT, llmsContent, { encoding: 'utf8' });
		logPass('llms.txt', `Generated ${toPosixRel(LLMS_OUTPUT)} (${Buffer.byteLength(llmsContent, 'utf8')} bytes, UTF-8 LF)`);
	}

	console.log('[PASS] Summary: all tier-0 checks passed.');
}

main();
