import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_ROOT = path.join(SITE_ROOT, 'src', 'content', 'docs');
const WIDGETS_ROOT = path.join(SITE_ROOT, 'public', 'widgets');
const ROADMAP_PATH = path.join(SITE_ROOT, 'public', '_roadmap', 'roadmap.json');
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
		if (!inFence) {
			// CommonMark: backtick fence info string cannot contain backticks (prevents single-line ```foo``` opening a fence)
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

		// Search forward for a matching run of exactly tickLen backticks within the same paragraph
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

function countIndent(line) {
	const m = line.match(/^ */);
	return m ? m[0].length : 0;
}

function parseBlockScalar(lines, startIndex, headerMatch, parentIndent = 0) {
	const style = headerMatch[1]; // '|' or '>'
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

	// Count trailing blank lines for chomping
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
		// Folded scalar '>': fold single newlines between normal non-blank lines into spaces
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
		// Allow indented lines OR 0-indent YAML list items (`- item`)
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
			// Deeper nested field (e.g. sidebar.badge.text) — safely skip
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
			// Skip any deeper nested sub-block (e.g. sidebar.badge)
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

		obj[subKey] = subRest.startsWith('[') ? parseInlineArray(subRest) : parseScalar(subRest);
		i += 1;
	}
	return obj;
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
			const scalarHeader = rest.match(/^([|>])([+-]?\d*|\d*[+-]?)(?:\s+#.*)?$/);
			if (scalarHeader) {
				const parsed = parseBlockScalar(lines, i + 1, scalarHeader, 0);
				data[key] = parsed.value;
				i = parsed.nextIndex;
				continue;
			}
			if (rest.startsWith('[')) {
				data[key] = parseInlineArray(rest);
			} else {
				data[key] = parseScalar(rest);
			}
			i += 1;
			continue;
		}

		// Nested block (supports 0-indent lists, indented lists, maps, and deep Starlight nesting)
		const { blockLines, nextIndex } = consumeNestedBlock(lines, i + 1);
		i = nextIndex;

		if (blockLines.length === 0) {
			data[key] = null;
			continue;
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
		} else if (key === 'sidebar') {
			data[key] = parseSidebarBlock(blockLines);
		} else {
			// Unknown nested Starlight block (e.g. hero, head, prev, next): safely preserve marker without throwing
			data[key] = '[nested]';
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
				const parsed = JSON.parse(readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''));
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

function stripSiteBaseConfigLines(content) {
	// Skip pure site:/base: repository URL/path declarations (preserve lines with trailing comments)
	return content
		.split(/\r?\n/)
		.map((line) => (/^\s*(?:site|base)\s*:\s*(['"`])[^'"`]*\1\s*,?\s*$/.test(line) ? '' : line))
		.join('\n');
}

function check2KernelZeroBusinessTerms(subjects) {
	const terms = new Map(); // term -> { origin, isAsciiIdent }

	for (const subject of subjects) {
		terms.set(subject.dir, { origin: `subject id "${subject.dir}"`, isAsciiIdent: true });
		if (subject.label && subject.label !== subject.dir) {
			terms.set(subject.label, {
				origin: `subject label "${subject.label}"`,
				isAsciiIdent: /^[A-Za-z0-9_-]+$/.test(subject.label),
			});
		}
		// Track stage subdirectory _meta.json labels & qualified stage paths to guard against hardcoded stage names
		const subEntries = readdirSync(subject.fullPath, { withFileTypes: true }).sort((a, b) =>
			asciiCompare(a.name, b.name),
		);
		for (const subEntry of subEntries) {
			if (!subEntry.isDirectory()) continue;
			if (subEntry.name.startsWith('_') || subEntry.name.startsWith('.')) continue;
			const stageDir = path.join(subject.fullPath, subEntry.name);
			const qualifiedStage = `${subject.dir}/${subEntry.name}`;
			terms.set(qualifiedStage, {
				origin: `stage path "${qualifiedStage}"`,
				isAsciiIdent: true,
			});
			const stageMetaPath = path.join(stageDir, '_meta.json');
			if (existsSync(stageMetaPath)) {
				try {
					const parsed = JSON.parse(readFileSync(stageMetaPath, 'utf8').replace(/^\uFEFF/, ''));
					if (typeof parsed?.label === 'string' && parsed.label.trim().length > 0) {
						const stageLabel = parsed.label.trim();
						if (stageLabel !== subEntry.name) {
							terms.set(stageLabel, {
								origin: `stage label "${stageLabel}" (${qualifiedStage})`,
								isAsciiIdent: /^[A-Za-z0-9_-]+$/.test(stageLabel),
							});
						}
					}
				} catch (err) {
					logFail(
						'Check 2 (Kernel Zero-Business-Term Guard)',
						`Failed to parse ${toPosixRel(stageMetaPath)}: ${err.message}`,
					);
				}
			}
		}
		// Track qualified subject/slug paths (avoids false positives on short generic single-word lesson slugs)
		const lessonFiles = collectMarkdownFiles(subject.fullPath);
		for (const lessonPath of lessonFiles) {
			const relInSubject = toPosixRel(lessonPath, subject.fullPath).replace(/\.mdx?$/i, '');
			if (relInSubject && relInSubject !== 'index') {
				const qualified = `${subject.dir}/${relInSubject}`;
				terms.set(qualified, {
					origin: `lesson path "${qualified}"`,
					isAsciiIdent: true,
				});
			}
		}
	}

	const kernelFiles = [];
	const astroConfig = path.join(SITE_ROOT, 'astro.config.mjs');
	const contentConfig = path.join(SITE_ROOT, 'src', 'content.config.ts');
	const componentsDir = path.join(SITE_ROOT, 'src', 'components');
	const stylesDir = path.join(SITE_ROOT, 'src', 'styles');

	if (existsSync(astroConfig)) kernelFiles.push(astroConfig);
	if (existsSync(contentConfig)) kernelFiles.push(contentConfig);
	if (existsSync(componentsDir)) {
		kernelFiles.push(...collectAllFilesRecursive(componentsDir));
	}
	if (existsSync(stylesDir)) {
		kernelFiles.push(...collectAllFilesRecursive(stylesDir));
	}

	const hits = [];
	for (const filePath of kernelFiles) {
		const rawContent = readFileSync(filePath, 'utf8');
		const content = stripSiteBaseConfigLines(rawContent);
		const relPath = toPosixRel(filePath);

		for (const [term, meta] of terms.entries()) {
			let matched = false;
			if (meta.isAsciiIdent) {
				const re = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(term)}(?![A-Za-z0-9_-])`, 'i');
				matched = re.test(content);
			} else {
				matched = content.toLowerCase().includes(term.toLowerCase());
			}
			if (matched) {
				hits.push(`${relPath} matched ${meta.origin}`);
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
		const strippedBody = stripCodeFromMarkdown(body);

		if (typeof data.title !== 'string' || data.title.trim().length === 0) {
			failures.push(`${relPath}: "title" is required and must be a non-empty string`);
		}

		if (typeof data.summary !== 'string') {
			failures.push(`${relPath}: "summary" is required and must be a string`);
		} else {
			const trimmedSummary = data.summary.trim();
			if (trimmedSummary.length < 10 || trimmedSummary.length > 160) {
				failures.push(
					`${relPath}: "summary" length must be 10..160 (got ${trimmedSummary.length})`,
				);
			}
		}

		let widgets = [];
		if (data.widgets !== undefined) {
			if (!Array.isArray(data.widgets)) {
				failures.push(`${relPath}: "widgets" must be an array of strings (use [] for empty)`);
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

		// Lesson completeness contract (non-index docs must include core terms section + copyable prompt block)
		if (!/^(?:.*\/)?index\.mdx?$/i.test(relToDocs)) {
			const hasTermsHeading = /^\s*#{2,3}\s+.*(?:只记|核心词|关键概念)/m.test(strippedBody);
			const bodyWithoutFences = stripFencedCodeBlocks(body);
			const termMatches = bodyWithoutFences.match(/`[A-Za-z0-9][^`\n]{1,60}`/g) || [];
			if (!hasTermsHeading || termMatches.length < 2) {
				failures.push(
					`${relPath}: lesson must include a core terms section (只记/核心词/关键概念) with at least 2 inline backticked terms (heading=${hasTermsHeading}, terms=${termMatches.length})`,
				);
			}

			const hasPromptHeading = /^\s*#{2,3}\s+.*(?:实战口令|直接复制)/m.test(strippedBody);
			const hasFencedBlock = /```[^\n]*\r?\n[\s\S]+?\r?\n```/.test(body);
			if (!hasPromptHeading || !hasFencedBlock) {
				failures.push(
					`${relPath}: lesson must include a copyable prompt section (实战口令/直接复制) with a non-empty fenced code block (heading=${hasPromptHeading}, fence=${hasFencedBlock})`,
				);
			}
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

		const hasDeepDive = /<details\b[^>]*class=["'][^"']*\bdeep-dive\b/i.test(strippedBody);

		docs.push({
			filePath,
			relPath,
			relToDocs,
			ext,
			title: typeof data.title === 'string' ? data.title.replace(/\s+/g, ' ').trim() : '',
			summary: typeof data.summary === 'string' ? data.summary.replace(/\s+/g, ' ').trim() : '',
			widgets,
			sidebarOrder,
			strippedBody,
			hasDeepDive,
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
					fileName: entry.name,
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

	const widgetHtmlFiles = collectWidgetHtmlFiles(WIDGETS_ROOT);
	const exactTopLevelNames = new Set(
		widgetHtmlFiles.filter((wf) => wf.isTopLevel).map((wf) => wf.fileName),
	);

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

		// Rule 2: Every declared widget id must exist with exact lowercase filename at site/public/widgets/<id>.html
		for (const id of fmIds) {
			allReferencedIds.add(id);
			const expectedFileName = `${id}.html`;
			if (!exactTopLevelNames.has(expectedFileName)) {
				failures.push(
					`${doc.relPath}: widget "${id}" missing file public/widgets/${expectedFileName}`,
				);
			}
		}
		for (const id of bodyIds) {
			allReferencedIds.add(id);
		}
	}

	// Rule 3: Orphan HTML scan under site/public/widgets/ (skipping _* dirs and _* files)
	for (const wf of widgetHtmlFiles) {
		const isExactMatch = wf.isTopLevel && wf.fileName === `${wf.id}.html` && allReferencedIds.has(wf.id);
		if (!isExactMatch) {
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
		if (!relToWidgets.startsWith('..') && !path.isAbsolute(relToWidgets) && relToWidgets !== '') {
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
			const deepDiveSuffix = lesson.hasDeepDive ? ' [含进阶深挖]' : '';
			lines.push(`- [${lesson.title}](${url}): ${lesson.summary}${widgetSuffix}${deepDiveSuffix}`);
		}
		lines.push('');
	}

	if (subjects.length > 0) {
		lines.push('## 持续学习与渐进深挖协议 (Continuous Learning Protocol)', '');
		lines.push(
			'- 广度定位：收到新问题先对照本索引的已点亮课程与下方待点亮路线图定位归属，不盲目重开重复课。',
		);
		lines.push(
			'- 深度沉淀：针对已点亮课程的进阶追问与实战细节，优先原地扩充对应课底 `<details class="deep-dive">` 折叠抽屉，保持上半屏 1 分钟微课轻量易读。',
		);
		lines.push(
			'- 零散新疑问：跨课零散新疑问先记入蓄水池，同一主题反复触发满 3 次再升格为正式新课。',
		);
		lines.push('');

		if (existsSync(ROADMAP_PATH)) {
			try {
				const roadmap = JSON.parse(readFileSync(ROADMAP_PATH, 'utf8').replace(/^\uFEFF/, ''));
				if (
					roadmap &&
					typeof roadmap.pending === 'number' &&
					roadmap.pending > 0 &&
					Array.isArray(roadmap.academies)
				) {
					lines.push(`## 待点亮课程路线图 (Pending Roadmap: ${roadmap.pending})`, '');
					for (const academy of roadmap.academies) {
						if (!academy || typeof academy.pending !== 'number' || academy.pending <= 0) continue;
						lines.push(`### ${academy.label} (${academy.id})`, '');
						const stages = Array.isArray(academy.stages) ? academy.stages : [];
						for (const stage of stages) {
							const pendingItems = Array.isArray(stage.items)
								? stage.items.filter((it) => it && it.status === 'pending')
								: [];
							if (pendingItems.length === 0) continue;
							if (stage.id && stage.id !== '_default') {
								lines.push(`#### ${stage.label}`, '');
							}
							for (const item of pendingItems) {
								lines.push(`- [待点亮] ${item.title}`);
							}
							lines.push('');
						}
					}
				}
			} catch (err) {
				logFail('llms.txt', `Failed to parse ${toPosixRel(ROADMAP_PATH)}: ${err.message}`);
				process.exit(1);
			}
		}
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
