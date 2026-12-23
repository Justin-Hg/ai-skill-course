import { spawnSync } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	rmSync,
	rmdirSync,
	statSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REAL_NODE_MODULES = path.join(SITE_ROOT, 'node_modules');

const SCRIPT_FILES = [
	'gen-markmap.mjs',
	'gen-roadmap.mjs',
	'check-and-llms.mjs',
	'check-manifest.mjs',
];

const SHELL_FILES = [
	'astro.config.mjs',
	'src/content.config.ts',
	'src/components/CurriculumRoadmap.astro',
	'src/styles/custom.css',
	'src/content/docs/index.mdx',
];

function findLocalRuntimeTmpBase() {
	if (process.platform === 'win32') {
		let cur = SITE_ROOT;
		for (let depth = 0; depth < 8; depth += 1) {
			if (path.basename(cur).toLowerCase() === '_runtime') {
				return path.join(cur, 'boundary-tmp');
			}
			const sibling = path.join(cur, '_runtime');
			if (existsSync(sibling) && statSync(sibling).isDirectory()) {
				return path.join(sibling, 'boundary-tmp');
			}
			const parent = path.dirname(cur);
			if (parent === cur) break;
			cur = parent;
		}
	}
	return path.join(os.tmpdir(), 'boundary-tmp');
}

function writeText(filePath, content, { bom = false, crlf = false } = {}) {
	mkdirSync(path.dirname(filePath), { recursive: true });
	let text = content;
	if (crlf) {
		text = text.replace(/\r?\n/g, '\r\n');
	}
	if (bom) {
		text = `\uFEFF${text}`;
	}
	writeFileSync(filePath, text, { encoding: 'utf8' });
}

function makeLessonMdx({
	title = '合成课程示例标题',
	summary = '这是一份用于边界对抗校验的合成微课摘要，长度完全落在安全范围。',
	widgets = [],
	legacySource = null,
	includeTerms = true,
	termCount = 2,
	includePrompt = true,
	includeFence = true,
	extraBody = '',
} = {}) {
	const fmLines = ['---', `title: ${JSON.stringify(title)}`, `summary: ${JSON.stringify(summary)}`];
	if (widgets.length > 0) {
		fmLines.push(`widgets: [${widgets.map((w) => JSON.stringify(w)).join(', ')}]`);
	}
	if (legacySource !== null) {
		fmLines.push(`legacy_source: ${JSON.stringify(legacySource)}`);
	}
	fmLines.push('---', '');

	const bodyLines = ['本课为合成边界测试用例内容。', ''];

	if (includeTerms) {
		bodyLines.push('## 本课只记核心词', '');
		if (termCount >= 1) bodyLines.push('- `alphaToken`：第一项合成概念词。');
		if (termCount >= 2) bodyLines.push('- `betaToken`：第二项合成概念词。');
		bodyLines.push('');
	}

	if (includePrompt) {
		bodyLines.push('## 实战口令（直接复制）', '');
		if (includeFence) {
			bodyLines.push('```text', '请按合成专题目标输出三步行动清单。', '```', '');
		} else {
			bodyLines.push('这里故意缺少围栏代码块。', '');
		}
	}

	if (extraBody) {
		bodyLines.push(extraBody, '');
	}

	return `${fmLines.join('\n')}${bodyLines.join('\n')}`;
}

function makeManifest(items) {
	const batchCounts = new Map();
	let migratedTotal = 0;
	let pendingCount = 0;

	for (const item of items) {
		if (item.status === 'migrated') {
			migratedTotal += 1;
			const b = item.batch ?? 0;
			batchCounts.set(b, (batchCounts.get(b) ?? 0) + 1);
		} else if (item.status === 'pending') {
			pendingCount += 1;
		}
	}

	return {
		schema_version: '1.0',
		summary: {
			total_items: items.length,
			migrated_foundation_count: batchCounts.get(0) ?? 0,
			migrated_batch1_count: batchCounts.get(1) ?? 0,
			migrated_batch2_count: batchCounts.get(2) ?? 0,
			migrated_total_count: migratedTotal,
			pending_count: pendingCount,
		},
		items,
	};
}

function createSandbox(runRoot, caseId, linkedNodeModulesList) {
	const dir = path.join(runRoot, caseId);
	mkdirSync(path.join(dir, 'scripts'), { recursive: true });
	mkdirSync(path.join(dir, 'public', 'widgets'), { recursive: true });

	for (const scriptName of SCRIPT_FILES) {
		copyFileSync(path.join(SITE_ROOT, 'scripts', scriptName), path.join(dir, 'scripts', scriptName));
	}

	for (const rel of SHELL_FILES) {
		const src = path.join(SITE_ROOT, rel);
		const dst = path.join(dir, rel);
		mkdirSync(path.dirname(dst), { recursive: true });
		copyFileSync(src, dst);
	}

	writeText(
		path.join(dir, 'package.json'),
		`${JSON.stringify({ name: `sandbox-${caseId}`, private: true, type: 'module' }, null, 2)}\n`,
	);

	if (existsSync(REAL_NODE_MODULES)) {
		const sandboxNm = path.join(dir, 'node_modules');
		const linkType = process.platform === 'win32' ? 'junction' : 'dir';
		symlinkSync(REAL_NODE_MODULES, sandboxNm, linkType);
		linkedNodeModulesList.push(sandboxNm);
	}

	return dir;
}

function unlinkNodeModulesLink(linkPath) {
	try {
		const st = lstatSync(linkPath);
		if (!st.isSymbolicLink()) return;
	} catch {
		return;
	}
	try {
		unlinkSync(linkPath);
	} catch {
		try {
			rmdirSync(linkPath);
		} catch {
			// Best-effort cleanup
		}
	}
}

function runScript(sandboxDir, scriptName, args = []) {
	const res = spawnSync(process.execPath, [path.join(sandboxDir, 'scripts', scriptName), ...args], {
		cwd: sandboxDir,
		encoding: 'utf8',
		windowsHide: true,
	});
	return {
		status: res.status ?? 1,
		stdout: res.stdout ?? '',
		stderr: res.stderr ?? '',
		output: `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim(),
	};
}

function seedSingleSubject(sandboxDir, { lessonOpts = {}, pendingItems = [], bom = false, crlf = false } = {}) {
	const subjectDir = path.join(sandboxDir, 'src', 'content', 'docs', 'alpha-lab');
	const stageDir = path.join(subjectDir, '01-stage-a');

	writeText(
		path.join(subjectDir, '_meta.json'),
		`${JSON.stringify({ label: '合成学科实验室', order: 1 }, null, 2)}\n`,
		{ bom, crlf },
	);
	writeText(
		path.join(stageDir, '_meta.json'),
		`${JSON.stringify({ label: '合成阶段甲', order: 1 }, null, 2)}\n`,
		{ bom, crlf },
	);
	writeText(
		path.join(stageDir, 'sample-topic.mdx'),
		makeLessonMdx(lessonOpts),
		{ bom, crlf },
	);

	const manifestItems = [
		{
			batch: 0,
			status: 'migrated',
			subject: 'alpha-lab',
			target_doc: 'alpha-lab/01-stage-a/sample-topic.mdx',
			legacy_source: null,
			widgets: lessonOpts.widgets ?? [],
			verified: true,
		},
		...pendingItems,
	];

	writeText(
		path.join(sandboxDir, 'migration_manifest.json'),
		`${JSON.stringify(makeManifest(manifestItems), null, 2)}\n`,
		{ bom, crlf },
	);
}

function assert(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

function main() {
	if (!existsSync(REAL_NODE_MODULES)) {
		console.error('[FAIL] Boundary Suite: site/node_modules not found. Run "npm ci" first.');
		process.exit(1);
	}

	const tmpBase = findLocalRuntimeTmpBase();
	const runRoot = path.join(tmpBase, `run-${process.pid}-${Date.now()}`);
	mkdirSync(runRoot, { recursive: true });

	const linkedNodeModules = [];
	const results = [];

	const runCase = (name, fn) => {
		try {
			const detail = fn();
			results.push({ name, ok: true, detail });
			console.log(`[PASS] ${name}: ${detail}`);
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err);
			results.push({ name, ok: false, detail });
			console.error(`[FAIL] ${name}: ${detail}`);
		}
	};

	try {
		// Case 1: 0 subject directories (Physical Strip Mode)
		runCase('Case 1 (Physical Strip Mode: 0 subjects)', () => {
			const sb = createSandbox(runRoot, 'case-01', linkedNodeModules);
			const manifest = makeManifest([
				{
					batch: 0,
					status: 'migrated',
					subject: 'alpha-lab',
					target_doc: 'alpha-lab/01-stage-a/sample-topic.mdx',
					legacy_source: null,
					widgets: [],
					verified: true,
				},
				{
					batch: null,
					status: 'pending',
					subject: 'beta-guild',
					target_doc: null,
					legacy_source: 'legacy/beta-plan.md',
					title: '合成待点亮条目',
					planned_stage: null,
					widgets: [],
					verified: false,
				},
			]);
			writeText(path.join(sb, 'migration_manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

			for (const script of SCRIPT_FILES) {
				const r = runScript(sb, script);
				assert(r.status === 0, `${script} exited ${r.status}: ${r.output}`);
			}

			const roadmap = JSON.parse(readFileSync(path.join(sb, 'public', '_roadmap', 'roadmap.json'), 'utf8'));
			assert(roadmap.total === 0, `expected roadmap.total=0, got ${roadmap.total}`);
			assert(
				Array.isArray(roadmap.academies) && roadmap.academies.length === 0,
				`expected roadmap.academies=[], got ${JSON.stringify(roadmap.academies)}`,
			);

			const llms = readFileSync(path.join(sb, 'public', 'llms.txt'), 'utf8');
			assert(!/^##\s+/m.test(llms), `llms.txt should have no subject headings in strip mode`);
			assert(!llms.includes('Pending Roadmap'), 'llms.txt should not contain Pending Roadmap');
			return '4/4 scripts exit 0; roadmap total=0 academies=[]; llms.txt clean';
		});

		// Case 2: Single subject 100% lit / 0 pending
		runCase('Case 2 (Single Subject 100% Lit / 0 Pending)', () => {
			const sb = createSandbox(runRoot, 'case-02', linkedNodeModules);
			seedSingleSubject(sb);

			for (const script of SCRIPT_FILES) {
				const r = runScript(sb, script);
				assert(r.status === 0, `${script} exited ${r.status}: ${r.output}`);
			}

			const roadmap = JSON.parse(readFileSync(path.join(sb, 'public', '_roadmap', 'roadmap.json'), 'utf8'));
			assert(roadmap.total === 1 && roadmap.lit === 1 && roadmap.pending === 0, `unexpected counts: ${JSON.stringify(roadmap)}`);

			const llms = readFileSync(path.join(sb, 'public', 'llms.txt'), 'utf8');
			assert(!llms.includes('Pending Roadmap'), 'llms.txt should omit Pending Roadmap when pending=0');
			return '4/4 scripts exit 0; roadmap total=1 lit=1 pending=0; no Pending Roadmap';
		});

		// Case 3: UTF-8 BOM + CRLF inputs -> clean UTF-8 LF outputs without BOM
		runCase('Case 3 (UTF-8 BOM + CRLF Input Normalization)', () => {
			const sb = createSandbox(runRoot, 'case-03', linkedNodeModules);
			seedSingleSubject(sb, {
				bom: true,
				crlf: true,
				pendingItems: [
					{
						batch: null,
						status: 'pending',
						subject: 'alpha-lab',
						target_doc: null,
						legacy_source: 'legacy/pending-bom.md',
						title: '合成待点亮课程条目',
						planned_stage: '01-stage-a',
						widgets: [],
						verified: false,
					},
				],
			});

			for (const script of SCRIPT_FILES) {
				const r = runScript(sb, script);
				assert(r.status === 0, `${script} exited ${r.status}: ${r.output}`);
			}

			const outputs = [
				'public/_roadmap/roadmap.json',
				'public/_markmap/_all.json',
				'public/_markmap/alpha-lab.json',
				'public/llms.txt',
			];
			for (const rel of outputs) {
				const raw = readFileSync(path.join(sb, rel), 'utf8');
				assert(!raw.startsWith('\uFEFF'), `${rel} unexpectedly starts with UTF-8 BOM`);
				assert(!raw.includes('\r'), `${rel} unexpectedly contains CR (\\r)`);
			}
			return '4/4 scripts exit 0 on BOM+CRLF inputs; 4/4 outputs BOM-free LF';
		});

		// Case 4: Inline backtick + HTML comment + fenced code block false-positive traps
		runCase('Case 4 (Inline Code + HTML Comment + Fence False-Positive Immunity)', () => {
			const sb = createSandbox(runRoot, 'case-04', linkedNodeModules);
			const trapBody = [
				'行内反引号示例：`<details class="deep-dive">` 不应触发深挖标记。',
				'',
				'<!-- <details class="deep-dive"><WidgetEmbed id="ghost" /></details> -->',
				'',
				'```html',
				'<details class="deep-dive"><summary>围栏示例</summary><WidgetEmbed id="ghost-fence" /></details>',
				'```',
			].join('\n');

			seedSingleSubject(sb, { lessonOpts: { extraBody: trapBody } });

			const rRoad = runScript(sb, 'gen-roadmap.mjs');
			assert(rRoad.status === 0, `gen-roadmap exited ${rRoad.status}: ${rRoad.output}`);
			const rCheck = runScript(sb, 'check-and-llms.mjs');
			assert(rCheck.status === 0, `check-and-llms exited ${rCheck.status}: ${rCheck.output}`);

			const roadmap = JSON.parse(readFileSync(path.join(sb, 'public', '_roadmap', 'roadmap.json'), 'utf8'));
			const item = roadmap.academies[0]?.stages[0]?.items[0];
			assert(item && item.hasDeepDive === false, `expected hasDeepDive=false, got ${JSON.stringify(item)}`);
			assert(roadmap.deep_dive_lit === 0, `expected deep_dive_lit=0, got ${roadmap.deep_dive_lit}`);

			const llms = readFileSync(path.join(sb, 'public', 'llms.txt'), 'utf8');
			assert(!llms.includes('[含进阶深挖]'), 'llms.txt falsely marked [含进阶深挖]');
			return 'hasDeepDive=false in roadmap.json & llms.txt; 0 ghost widget false positives';
		});

		// Case 5: Corrupted JSON files -> non-zero exit with filename in error
		runCase('Case 5 (Corrupted JSON Reporting)', () => {
			const sb = createSandbox(runRoot, 'case-05', linkedNodeModules);
			seedSingleSubject(sb);

			// 5a. Corrupt _meta.json
			const metaPath = path.join(sb, 'src', 'content', 'docs', 'alpha-lab', '_meta.json');
			writeText(metaPath, '{bad json');

			const rRoadMeta = runScript(sb, 'gen-roadmap.mjs');
			assert(rRoadMeta.status !== 0, 'gen-roadmap should fail on corrupt _meta.json');
			assert(rRoadMeta.output.includes('_meta.json'), `gen-roadmap error missing _meta.json: ${rRoadMeta.output}`);

			const rMarkMeta = runScript(sb, 'gen-markmap.mjs');
			assert(rMarkMeta.status !== 0, 'gen-markmap should fail on corrupt _meta.json');
			assert(rMarkMeta.output.includes('_meta.json'), `gen-markmap error missing _meta.json: ${rMarkMeta.output}`);

			// 5b. Restore _meta.json, corrupt migration_manifest.json
			writeText(metaPath, '{"label":"合成学科实验室","order":1}\n');
			writeText(path.join(sb, 'migration_manifest.json'), '{bad');

			const rRoadMan = runScript(sb, 'gen-roadmap.mjs');
			assert(rRoadMan.status !== 0, 'gen-roadmap should fail on corrupt migration_manifest.json');
			assert(
				rRoadMan.output.includes('migration_manifest.json'),
				`gen-roadmap error missing migration_manifest.json: ${rRoadMan.output}`,
			);

			const rCheckMan = runScript(sb, 'check-manifest.mjs');
			assert(rCheckMan.status !== 0, 'check-manifest should fail on corrupt migration_manifest.json');
			assert(
				rCheckMan.output.includes('migration_manifest.json'),
				`check-manifest error missing migration_manifest.json: ${rCheckMan.output}`,
			);

			return 'corrupt _meta.json & migration_manifest.json rejected with explicit filenames';
		});

		// Case 6: Manifest path traversal, invalid stage file-vs-dir, and extreme titles
		runCase('Case 6 (Manifest Path Traversal & Extreme Titles)', () => {
			const sb = createSandbox(runRoot, 'case-06', linkedNodeModules);
			seedSingleSubject(sb);

			const baseMigrated = {
				batch: 0,
				status: 'migrated',
				subject: 'alpha-lab',
				target_doc: 'alpha-lab/01-stage-a/sample-topic.mdx',
				legacy_source: null,
				widgets: [],
				verified: true,
			};

			const cases = [
				{
					label: 'subject="../escape"',
					pending: {
						batch: null,
						status: 'pending',
						subject: '../escape',
						target_doc: null,
						legacy_source: 'legacy/case6a.md',
						title: '合法长度合成标题',
						planned_stage: null,
						widgets: [],
						verified: false,
					},
				},
				{
					label: 'planned_stage="../01-stage-a"',
					pending: {
						batch: null,
						status: 'pending',
						subject: 'alpha-lab',
						target_doc: null,
						legacy_source: 'legacy/case6b.md',
						title: '合法长度合成标题',
						planned_stage: '../01-stage-a',
						widgets: [],
						verified: false,
					},
				},
				{
					label: 'title="   "',
					pending: {
						batch: null,
						status: 'pending',
						subject: 'alpha-lab',
						target_doc: null,
						legacy_source: 'legacy/case6c.md',
						title: '   ',
						planned_stage: '01-stage-a',
						widgets: [],
						verified: false,
					},
				},
				{
					label: 'title length=105',
					pending: {
						batch: null,
						status: 'pending',
						subject: 'alpha-lab',
						target_doc: null,
						legacy_source: 'legacy/case6d.md',
						title: '超'.repeat(105),
						planned_stage: '01-stage-a',
						widgets: [],
						verified: false,
					},
				},
			];

			for (const c of cases) {
				writeText(
					path.join(sb, 'migration_manifest.json'),
					`${JSON.stringify(makeManifest([baseMigrated, c.pending]), null, 2)}\n`,
				);
				const r = runScript(sb, 'check-manifest.mjs');
				assert(r.status !== 0, `check-manifest failed to block ${c.label}`);
			}

			// Also verify planned_stage matching a regular file (not a directory) is rejected
			const fakeStageFile = path.join(sb, 'src', 'content', 'docs', 'alpha-lab', '02-fake-file');
			writeText(fakeStageFile, 'not a directory\n');
			writeText(
				path.join(sb, 'migration_manifest.json'),
				`${JSON.stringify(
					makeManifest([
						baseMigrated,
						{
							batch: null,
							status: 'pending',
							subject: 'alpha-lab',
							target_doc: null,
							legacy_source: 'legacy/case6e.md',
							title: '合法长度合成标题',
							planned_stage: '02-fake-file',
							widgets: [],
							verified: false,
						},
					]),
					null,
					2,
				)}\n`,
			);
			const rFileStage = runScript(sb, 'check-manifest.mjs');
			assert(rFileStage.status !== 0, 'check-manifest failed to reject regular file as planned_stage');

			return 'blocked 5/5 invalid manifests (../escape, ../01-stage-a, blank title, 105-char title, file-as-stage)';
		});

		// Case 7: Frontmatter summary exact boundary (9 reject, 10 pass, 160 pass, 161 reject)
		runCase('Case 7 (Frontmatter Summary Length Boundaries 9/10/160/161)', () => {
			const sb = createSandbox(runRoot, 'case-07', linkedNodeModules);
			seedSingleSubject(sb);
			const lessonPath = path.join(sb, 'src', 'content', 'docs', 'alpha-lab', '01-stage-a', 'sample-topic.mdx');

			const probes = [
				{ len: 9, expectOk: false },
				{ len: 10, expectOk: true },
				{ len: 160, expectOk: true },
				{ len: 161, expectOk: false },
			];

			for (const p of probes) {
				writeText(lessonPath, makeLessonMdx({ summary: '测'.repeat(p.len) }));
				const r = runScript(sb, 'check-and-llms.mjs', ['--check-only']);
				if (p.expectOk) {
					assert(r.status === 0, `summary len=${p.len} should pass, got exit ${r.status}: ${r.output}`);
				} else {
					assert(r.status !== 0, `summary len=${p.len} should fail, got exit 0`);
				}
			}

			return '9=reject, 10=pass, 160=pass, 161=reject';
		});

		// Case 8: Kernel business-term leak trap in src/styles/custom.css
		runCase('Case 8 (Kernel Zero-Business-Term Leak Trap)', () => {
			const sb = createSandbox(runRoot, 'case-08', linkedNodeModules);
			seedSingleSubject(sb);
			const cssPath = path.join(sb, 'src', 'styles', 'custom.css');
			const origCss = readFileSync(cssPath, 'utf8');
			writeText(cssPath, `${origCss}\n/* 合成阶段甲 */\n`);

			const r = runScript(sb, 'check-and-llms.mjs', ['--check-only']);
			assert(r.status !== 0, 'check-and-llms Check 2 failed to catch leaked stage label in custom.css');
			assert(r.output.includes('Check 2'), `expected Check 2 failure, got: ${r.output}`);
			return 'Check 2 blocked synthetic stage label leaked into src/styles/custom.css';
		});

		// Case 9: Orphan widget HTML under public/widgets/
		runCase('Case 9 (Orphan Widget Detection)', () => {
			const sb = createSandbox(runRoot, 'case-09', linkedNodeModules);
			seedSingleSubject(sb);
			writeText(
				path.join(sb, 'public', 'widgets', 'orphan-box.html'),
				'<!doctype html><html><body>orphan</body></html>\n',
			);

			const r = runScript(sb, 'check-and-llms.mjs', ['--check-only']);
			assert(r.status !== 0, 'check-and-llms Check 4 failed to block orphan-box.html');
			assert(
				r.output.includes('Check 4') && r.output.includes('orphan-box.html'),
				`expected Check 4 orphan-box.html failure, got: ${r.output}`,
			);
			return 'Check 4 blocked public/widgets/orphan-box.html';
		});

		// Case 10: Oversized 2,097,153-byte file & .mp4 forbidden media
		runCase('Case 10 (Oversized 2MB+1B File & Forbidden .mp4 Media)', () => {
			const sb = createSandbox(runRoot, 'case-10', linkedNodeModules);
			seedSingleSubject(sb);

			const bigFile = path.join(sb, 'public', 'oversize-payload.bin');
			writeFileSync(bigFile, Buffer.alloc(2 * 1024 * 1024 + 1, 0x61));
			const rBig = runScript(sb, 'check-and-llms.mjs', ['--check-only']);
			assert(rBig.status !== 0 && rBig.output.includes('Check 5'), `Check 5 failed to block 2,097,153B file: ${rBig.output}`);
			rmSync(bigFile, { force: true });

			const mp4File = path.join(sb, 'public', 'sample-video.mp4');
			writeText(mp4File, 'dummy video payload\n');
			const rMp4 = runScript(sb, 'check-and-llms.mjs', ['--check-only']);
			assert(rMp4.status !== 0 && rMp4.output.includes('Check 5'), `Check 5 failed to block .mp4 file: ${rMp4.output}`);
			return 'Check 5 blocked 2,097,153B file and .mp4 media';
		});

		// Case 11: Lesson completeness contract boundaries (missing prompt fence; only 1 backticked term)
		runCase('Case 11 (Lesson Completeness Contract Boundaries)', () => {
			const sb = createSandbox(runRoot, 'case-11', linkedNodeModules);
			seedSingleSubject(sb);
			const lessonPath = path.join(sb, 'src', 'content', 'docs', 'alpha-lab', '01-stage-a', 'sample-topic.mdx');

			// 11a. Missing fenced code block in prompt section
			writeText(lessonPath, makeLessonMdx({ includeFence: false }));
			const rNoFence = runScript(sb, 'check-and-llms.mjs', ['--check-only']);
			assert(
				rNoFence.status !== 0 && rNoFence.output.includes('Check 3'),
				`Check 3 failed to block lesson missing fenced prompt block: ${rNoFence.output}`,
			);

			// 11b. Only 1 backticked concept term
			writeText(lessonPath, makeLessonMdx({ termCount: 1 }));
			const rOneTerm = runScript(sb, 'check-and-llms.mjs', ['--check-only']);
			assert(
				rOneTerm.status !== 0 && rOneTerm.output.includes('Check 3'),
				`Check 3 failed to block lesson with only 1 inline backticked term: ${rOneTerm.output}`,
			);

			return 'Check 3 blocked missing prompt code fence and <2 inline terms';
		});

		// Case 12: URL-encoded %25 duplicate legacy_source collision
		runCase('Case 12 (URL-Encoded %25 Duplicate legacy_source Collision)', () => {
			const sb = createSandbox(runRoot, 'case-12', linkedNodeModules);
			seedSingleSubject(sb, {
				pendingItems: [
					{
						batch: null,
						status: 'pending',
						subject: 'alpha-lab',
						target_doc: null,
						legacy_source: 'legacy/a%20b.md',
						title: '合成待点亮条目甲',
						planned_stage: '01-stage-a',
						widgets: [],
						verified: false,
					},
					{
						batch: null,
						status: 'pending',
						subject: 'alpha-lab',
						target_doc: null,
						legacy_source: 'legacy/a%2520b.md',
						title: '合成待点亮条目乙',
						planned_stage: '01-stage-a',
						widgets: [],
						verified: false,
					},
				],
			});

			const r = runScript(sb, 'check-manifest.mjs');
			assert(r.status !== 0, 'check-manifest failed to block legacy/a%20b.md vs legacy/a%2520b.md collision');
			assert(
				r.output.includes('Duplicate normalized legacy_source'),
				`expected Duplicate normalized legacy_source error, got: ${r.output}`,
			);
			return 'blocked legacy/a%20b.md vs legacy/a%2520b.md normalized collision';
		});
	} finally {
		for (const linkPath of linkedNodeModules) {
			unlinkNodeModulesLink(linkPath);
		}
		try {
			rmSync(runRoot, { recursive: true, force: true });
		} catch {
			// Best-effort cleanup
		}
		try {
			// Remove empty boundary-tmp parent if empty
			rmdirSync(tmpBase);
		} catch {
			// Ignore if non-empty or already removed
		}
	}

	const failed = results.filter((r) => !r.ok);
	if (failed.length > 0) {
		console.error(`[FAIL] Boundary Suite Summary: ${failed.length}/${results.length} case(s) failed.`);
		process.exit(1);
	}
	console.log(`[PASS] Boundary Suite Summary: ${results.length}/${results.length} case(s) passed.`);
}

main();
