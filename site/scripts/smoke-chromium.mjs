import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const SITE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST_ROOT = path.join(SITE_ROOT, 'dist');
const DOCS_ROOT = path.join(SITE_ROOT, 'src', 'content', 'docs');
const WIDGETS_ROOT = path.join(SITE_ROOT, 'public', 'widgets');
const ROADMAP_JSON = path.join(SITE_ROOT, 'public', '_roadmap', 'roadmap.json');
const BASE_PREFIX = '/ai-skill-course/learn';

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.wasm': 'application/wasm',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.txt': 'text/plain; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8',
	'.pagefind': 'application/octet-stream',
};

const PAGEFIND_QUERIES = ['总导演', '工位', '顿帧', '验收合同'];
const VIEWPORTS = [
	{ name: 'desktop', width: 1280, height: 800 },
	{ name: 'mobile', width: 375, height: 812 },
];

function asciiCompare(a, b) {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

function getMimeType(filePath) {
	const ext = path.extname(filePath).toLowerCase();
	if (MIME_TYPES[ext]) return MIME_TYPES[ext];
	if (/^\.pf_[a-z0-9_]+$/i.test(ext)) return 'application/octet-stream';
	return 'application/octet-stream';
}

function resolveDistFile(urlPath) {
	let cleanPath = urlPath.split('?')[0].split('#')[0];
	try {
		cleanPath = decodeURIComponent(cleanPath);
	} catch {
		return null;
	}

	if (cleanPath === BASE_PREFIX) {
		cleanPath = `${BASE_PREFIX}/`;
	}
	if (!cleanPath.startsWith(`${BASE_PREFIX}/`)) {
		return null;
	}

	const rel = cleanPath.slice(BASE_PREFIX.length + 1);
	const resolved = path.resolve(DIST_ROOT, rel);
	if (resolved !== DIST_ROOT && !resolved.startsWith(DIST_ROOT + path.sep)) {
		return null;
	}

	if (existsSync(resolved)) {
		const st = statSync(resolved);
		if (st.isFile()) return resolved;
		if (st.isDirectory()) {
			const idx = path.join(resolved, 'index.html');
			if (existsSync(idx) && statSync(idx).isFile()) return idx;
		}
	}
	return null;
}

function startStaticServer() {
	return new Promise((resolve, reject) => {
		const server = http.createServer((req, res) => {
			if (req.method !== 'GET' && req.method !== 'HEAD') {
				res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end('Method Not Allowed');
				return;
			}
			const rawUrl = req.url || '/';
			const filePath = resolveDistFile(rawUrl);
			if (!filePath) {
				res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end(`Not Found: ${rawUrl}`);
				return;
			}
			try {
				const content = readFileSync(filePath);
				res.writeHead(200, {
					'Content-Type': getMimeType(filePath),
					'Content-Length': String(content.length),
					'Cache-Control': 'no-cache',
				});
				if (req.method === 'HEAD') {
					res.end();
				} else {
					res.end(content);
				}
			} catch (err) {
				res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end(`Internal Error: ${err.message}`);
			}
		});

		server.on('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const addr = server.address();
			resolve({ server, port: addr.port, origin: `http://127.0.0.1:${addr.port}` });
		});
	});
}

function locateBrowserExecutable() {
	const candidates = [
		process.env.CHROME_PATH,
		'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
		'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
		'/usr/bin/google-chrome',
		'/usr/bin/google-chrome-stable',
		'/usr/bin/chromium-browser',
		'/usr/bin/chromium',
	].filter(Boolean);

	for (const candidate of candidates) {
		if (existsSync(candidate)) {
			return candidate;
		}
	}
	throw new Error(
		`No Chrome/Edge executable found. Checked CHROME_PATH and standard paths:\n  ${candidates.join('\n  ')}`,
	);
}

function findLocalRuntimeTmpBase() {
	if (process.platform !== 'win32') return null;
	if (process.env.SMOKE_TMP_DIR) return process.env.SMOKE_TMP_DIR;
	let cur = SITE_ROOT;
	for (let depth = 0; depth < 8; depth += 1) {
		if (path.basename(cur).toLowerCase() === '_runtime') {
			return path.join(cur, 'chrome-tmp');
		}
		const sibling = path.join(cur, '_runtime');
		if (existsSync(sibling) && statSync(sibling).isDirectory()) {
			return path.join(sibling, 'chrome-tmp');
		}
		const parent = path.dirname(cur);
		if (parent === cur) break;
		cur = parent;
	}
	return null;
}

function collectLessonRoutesRecursive(currentDir, subject, subjectDir, out) {
	const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);
	for (const entry of entries) {
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
		const fullPath = path.join(currentDir, entry.name);
		if (entry.isDirectory()) {
			collectLessonRoutesRecursive(fullPath, subject, subjectDir, out);
		} else if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
			const baseName = entry.name.replace(/\.mdx?$/i, '');
			if (baseName.toLowerCase() === 'index') continue;
			const relSlug = path
				.relative(subjectDir, fullPath)
				.split(path.sep)
				.join('/')
				.replace(/\.mdx?$/i, '');
			out.push(`${BASE_PREFIX}/${subject}/${relSlug}/`);
		}
	}
}

function discoverRoutes() {
	const mindmapRoutes = [`${BASE_PREFIX}/`];
	const lessonRoutes = [];

	if (!existsSync(DOCS_ROOT)) {
		return { mindmapRoutes, lessonRoutes };
	}

	const entries = readdirSync(DOCS_ROOT, { withFileTypes: true }).sort((a, b) =>
		asciiCompare(a.name, b.name),
	);

	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;

		const subject = entry.name;
		const subjectDir = path.join(DOCS_ROOT, subject);
		if (
			existsSync(path.join(subjectDir, 'index.mdx')) ||
			existsSync(path.join(subjectDir, 'index.md'))
		) {
			mindmapRoutes.push(`${BASE_PREFIX}/${subject}/`);
		}

		collectLessonRoutesRecursive(subjectDir, subject, subjectDir, lessonRoutes);
	}

	return { mindmapRoutes, lessonRoutes };
}

function countDiskWidgets() {
	if (!existsSync(WIDGETS_ROOT)) return 0;
	return readdirSync(WIDGETS_ROOT, { withFileTypes: true }).filter(
		(e) => e.isFile() && !e.name.startsWith('_') && !e.name.startsWith('.') && /\.html$/i.test(e.name),
	).length;
}

async function waitForWidgetIframeReady(iframeLocator) {
	await iframeLocator.scrollIntoViewIfNeeded();
	const handle = await iframeLocator.elementHandle();
	if (!handle) {
		throw new Error('Iframe element handle disappeared');
	}
	const deadline = Date.now() + 10000;
	while (Date.now() < deadline) {
		const frame = await handle.contentFrame();
		if (frame) {
			const ready = await frame
				.evaluate(() => {
					const rs = document.readyState;
					const canvas = document.querySelector('canvas');
					if (!canvas) return { ok: false, rs, hasCanvas: false };
					const r = canvas.getBoundingClientRect();
					return {
						ok: rs === 'complete' && r.width > 0 && r.height > 0 && canvas.width > 0 && canvas.height > 0,
						rs,
						hasCanvas: true,
						rectW: r.width,
						rectH: r.height,
						cW: canvas.width,
						cH: canvas.height,
					};
				})
				.catch(() => ({ ok: false }));
			if (ready.ok) {
				// Allow one animation frame for layout settle
				await frame.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
				return frame;
			}
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error('Timed out waiting for widget iframe canvas to render');
}

async function main() {
	if (!existsSync(DIST_ROOT)) {
		console.error(`[FAIL] Smoke: dist directory not found at ${DIST_ROOT}. Run "npm run build" first.`);
		process.exit(1);
	}

	const executablePath = locateBrowserExecutable();
	const { mindmapRoutes, lessonRoutes } = discoverRoutes();
	const expectedWidgetCount = countDiskWidgets();

	console.log(`[INFO] Smoke: using browser ${executablePath}`);
	console.log(
		`[INFO] Smoke: discovered ${mindmapRoutes.length} mindmap route(s), ${lessonRoutes.length} lesson route(s), ${expectedWidgetCount} disk widget(s)`,
	);

	const results = [];
	const record = (name, ok, detail) => {
		results.push({ name, ok, detail });
		const tag = ok ? '[PASS]' : '[FAIL]';
		if (ok) console.log(`${tag} ${name}: ${detail}`);
		else console.error(`${tag} ${name}: ${detail}`);
	};

	let serverInfo = null;
	let browser = null;
	let chromeTmpDir = null;

	const consoleErrors = [];
	const pageErrors = [];
	const httpErrors = [];
	const brokenLinks = [];
	const checkedLinks = new Set();
	const widgetHttpStatus = new Map();

	try {
		serverInfo = await startStaticServer();
		const { origin } = serverInfo;

		const launchEnv = { ...process.env };
		const runtimeTmpBase = findLocalRuntimeTmpBase();
		if (runtimeTmpBase) {
			chromeTmpDir = path.join(runtimeTmpBase, `smoke-${process.pid}-${Date.now()}`);
			mkdirSync(chromeTmpDir, { recursive: true });
			launchEnv.TMP = chromeTmpDir;
			launchEnv.TEMP = chromeTmpDir;
		}

		const launchArgs = [
			'--disable-gpu',
			'--disable-dev-shm-usage',
			'--mute-audio',
		];
		if (process.platform === 'linux') {
			launchArgs.push('--no-sandbox', '--disable-setuid-sandbox');
		}

		browser = await chromium.launch({
			executablePath,
			headless: true,
			args: launchArgs,
			env: launchEnv,
		});

		const context = await browser.newContext({
			viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height },
		});
		const page = await context.newPage();

		let activeRoute = '';
		page.on('console', (msg) => {
			if (msg.type() === 'error') {
				consoleErrors.push(`${activeRoute}: ${msg.text()}`);
			}
		});
		page.on('pageerror', (err) => {
			pageErrors.push(`${activeRoute}: ${err.message}`);
		});
		page.on('response', (res) => {
			const url = res.url();
			const status = res.status();
			if (url.startsWith(origin)) {
				const urlPath = url.slice(origin.length).split('?')[0];
				if (urlPath.startsWith(`${BASE_PREFIX}/widgets/`) && urlPath.endsWith('.html')) {
					widgetHttpStatus.set(urlPath, status);
				}
				if (status >= 400) {
					httpErrors.push(`${activeRoute} -> ${status} ${urlPath}`);
				}
			}
		});
		page.on('requestfailed', (req) => {
			const url = req.url();
			if (url.startsWith(origin)) {
				httpErrors.push(`${activeRoute} -> FAILED ${url.slice(origin.length)} (${req.failure()?.errorText || 'unknown'})`);
			}
		});

		const auditInternalLinks = async (route) => {
			const hrefs = await page.evaluate((prefix) => {
				return Array.from(document.querySelectorAll('a[href]'))
					.map((a) => a.getAttribute('href') || '')
					.filter((h) => h.startsWith(prefix));
			}, BASE_PREFIX);
			for (const href of hrefs) {
				const clean = href.split('#')[0].split('?')[0];
				if (!clean) continue;
				checkedLinks.add(clean);
				if (!resolveDistFile(clean)) {
					brokenLinks.push(`${route} -> broken link ${href}`);
				}
			}
		};

		// ================================================================
		// 1. Mindmap pages check (home + all discovered subjects)
		// ================================================================
		const mindmapFailures = [];
		for (const route of mindmapRoutes) {
			activeRoute = route;
			await page.setViewportSize({ width: 1280, height: 800 });
			await page.goto(`${origin}${route}`, { waitUntil: 'networkidle' });
			await auditInternalLinks(route);

			// Wait for SVG markmap text & links
			try {
				await page.waitForFunction(
					() => {
						const svg = document.querySelector('svg.mm-svg');
						if (!svg) return false;
						return svg.querySelectorAll('text').length > 0 && svg.querySelectorAll('a[href]').length > 0;
					},
					{ timeout: 8000 },
				);
			} catch {
				mindmapFailures.push(`${route}: svg.mm-svg failed to render text & links`);
				continue;
			}

			const stats = await page.evaluate(async () => {
				const svg = document.querySelector('svg.mm-svg');
				const initialText = svg ? svg.querySelectorAll('text').length : 0;
				const initialLinks = svg ? svg.querySelectorAll('a[href]').length : 0;
				const origTheme = document.documentElement.dataset.theme || 'light';
				const nextTheme = origTheme === 'dark' ? 'light' : 'dark';
				document.documentElement.dataset.theme = nextTheme;
				await new Promise((r) => setTimeout(r, 150));
				const afterToggleText = svg ? svg.querySelectorAll('text').length : 0;
				document.documentElement.dataset.theme = origTheme;
				await new Promise((r) => setTimeout(r, 100));
				return { initialText, initialLinks, afterToggleText };
			});

			if (stats.initialText <= 0 || stats.initialLinks <= 0 || stats.afterToggleText <= 0) {
				mindmapFailures.push(
					`${route}: invalid SVG counts (text=${stats.initialText}, links=${stats.initialLinks}, afterToggle=${stats.afterToggleText})`,
				);
			}
		}
		record(
			'Smoke 1 (Mindmaps & Theme Toggle)',
			mindmapFailures.length === 0,
			mindmapFailures.length === 0
				? `${mindmapRoutes.length} mindmap page(s) rendered SVG text+links & toggled theme cleanly`
				: mindmapFailures.join(' | '),
		);

		// ================================================================
		// 2. All lesson pages + widgets + prompt code wrap across desktop (1280x800) & mobile (375x812)
		// ================================================================
		const widgetFailures = [];
		const promptCodeFailures = [];
		const testedWidgetIds = new Set();
		const deepDiveRoutes = [];
		const widgetViewportChecks = { desktop: 0, mobile: 0 };
		const promptViewportChecks = { desktop: 0, mobile: 0 };

		for (const vp of VIEWPORTS) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			for (const route of lessonRoutes) {
				activeRoute = `${route} [${vp.name}]`;
				await page.goto(`${origin}${route}`, { waitUntil: 'networkidle' });
				if (vp.name === 'desktop') {
					await auditInternalLinks(route);
					if ((await page.locator('details.deep-dive').count()) > 0) {
						deepDiveRoutes.push(route);
					}
				}

				const outerOverflow = await page.evaluate(() => ({
					scrollWidth: document.documentElement.scrollWidth,
					innerWidth: window.innerWidth,
				}));
				if (outerOverflow.scrollWidth > outerOverflow.innerWidth) {
					widgetFailures.push(
						`${route} [${vp.name}]: outer horizontal overflow scrollWidth=${outerOverflow.scrollWidth} > innerWidth=${outerOverflow.innerWidth}`,
					);
				}

				// Prompt code block wrap + persistent copy button verification
				const promptAudit = await page.evaluate(() => {
					const pres = Array.from(document.querySelectorAll('.expressive-code pre'));
					const preReports = pres.map((pre, idx) => ({
						idx,
						hasWrap: pre.classList.contains('wrap'),
						scrollWidth: pre.scrollWidth,
						clientWidth: pre.clientWidth,
					}));
					const copyBtns = Array.from(document.querySelectorAll('.expressive-code .copy button'));
					const btnReports = copyBtns.map((btn, idx) => {
						const copyWrap = btn.closest('.copy');
						return {
							idx,
							codeLen: (btn.dataset.code || '').trim().length,
							btnOpacity: Number.parseFloat(getComputedStyle(btn).opacity || '0'),
							wrapOpacity: copyWrap ? Number.parseFloat(getComputedStyle(copyWrap).opacity || '0') : 1,
						};
					});
					return { preCount: pres.length, preReports, btnReports };
				});

				if (promptAudit.preCount < 1) {
					promptCodeFailures.push(`${route} [${vp.name}]: missing .expressive-code pre`);
				} else {
					for (const pr of promptAudit.preReports) {
						if (!pr.hasWrap) {
							promptCodeFailures.push(`${route} [${vp.name}]: pre[${pr.idx}] missing .wrap class`);
						}
						if (pr.scrollWidth > pr.clientWidth + 1) {
							promptCodeFailures.push(
								`${route} [${vp.name}]: pre[${pr.idx}] horizontal overflow scrollWidth=${pr.scrollWidth} > clientWidth=${pr.clientWidth}`,
							);
						}
					}
					if (promptAudit.btnReports.length < 1) {
						promptCodeFailures.push(`${route} [${vp.name}]: missing .expressive-code .copy button`);
					} else {
						for (const br of promptAudit.btnReports) {
							if (br.codeLen <= 0) {
								promptCodeFailures.push(`${route} [${vp.name}]: copy button[${br.idx}] has empty dataset.code`);
							}
							if (!(br.btnOpacity >= 0.5) || !(br.wrapOpacity >= 0.5)) {
								promptCodeFailures.push(
									`${route} [${vp.name}]: copy button[${br.idx}] not persistently visible (btnOpacity=${br.btnOpacity}, wrapOpacity=${br.wrapOpacity})`,
								);
							}
						}
					}
					promptViewportChecks[vp.name] += promptAudit.preCount;
				}

				const iframes = page.locator('[data-widget-frame] iframe');
				const iframeCount = await iframes.count();
				for (let i = 0; i < iframeCount; i += 1) {
					const iframeLoc = iframes.nth(i);
					const src = (await iframeLoc.getAttribute('src')) || '';
					const widgetMatch = src.match(/\/widgets\/([a-z0-9-]+)\.html$/);
					const widgetId = widgetMatch ? widgetMatch[1] : src;
					testedWidgetIds.add(widgetId);

					try {
						const frame = await waitForWidgetIframeReady(iframeLoc);
						const metrics = await frame.evaluate(() => {
							const docEl = document.documentElement;
							const body = document.body;
							const canvas = document.querySelector('canvas');
							const cr = canvas ? canvas.getBoundingClientRect() : { width: 0, height: 0 };
							return {
								innerWidth: window.innerWidth,
								innerHeight: window.innerHeight,
								docScrollW: docEl.scrollWidth,
								docScrollH: docEl.scrollHeight,
								bodyScrollW: body ? body.scrollWidth : 0,
								bodyScrollH: body ? body.scrollHeight : 0,
								canvasRectW: Math.round(cr.width),
								canvasRectH: Math.round(cr.height),
								canvasW: canvas ? canvas.width : 0,
								canvasH: canvas ? canvas.height : 0,
							};
						});

						const status = widgetHttpStatus.get(src);
						if (status !== undefined && status !== 200) {
							widgetFailures.push(`${widgetId} [${vp.name}]: HTTP status ${status}`);
						}
						if (metrics.canvasRectW <= 0 || metrics.canvasRectH <= 0 || metrics.canvasW <= 0 || metrics.canvasH <= 0) {
							widgetFailures.push(
								`${widgetId} [${vp.name}]: invalid canvas size rect=${metrics.canvasRectW}x${metrics.canvasRectH} buf=${metrics.canvasW}x${metrics.canvasH}`,
							);
						}
						if (metrics.docScrollW > metrics.innerWidth || metrics.docScrollH > metrics.innerHeight) {
							widgetFailures.push(
								`${widgetId} [${vp.name}]: iframe overflow doc=${metrics.docScrollW}x${metrics.docScrollH} > viewport=${metrics.innerWidth}x${metrics.innerHeight} (body=${metrics.bodyScrollW}x${metrics.bodyScrollH})`,
							);
						}
						widgetViewportChecks[vp.name] += 1;
					} catch (err) {
						widgetFailures.push(`${widgetId} [${vp.name}]: ${err.message}`);
					}
				}
			}
		}

		if (expectedWidgetCount > 0 && testedWidgetIds.size !== expectedWidgetCount) {
			widgetFailures.push(
				`Widget coverage mismatch: tested ${testedWidgetIds.size} unique widget(s), expected ${expectedWidgetCount} on disk`,
			);
		}

		record(
			'Smoke 2 (Lessons & Dual-Viewport Widgets)',
			widgetFailures.length === 0,
			widgetFailures.length === 0
				? `${lessonRoutes.length} lessons x 2 viewports, ${testedWidgetIds.size}/${expectedWidgetCount} widgets (desktop=${widgetViewportChecks.desktop}, mobile=${widgetViewportChecks.mobile}), 0 overflow`
				: widgetFailures.join(' | '),
		);

		record(
			'Smoke 2b (Prompt Code Wrap & Persistent Copy Button)',
			promptCodeFailures.length === 0,
			promptCodeFailures.length === 0
				? `${lessonRoutes.length} lessons x 2 viewports (desktop=${promptViewportChecks.desktop}, mobile=${promptViewportChecks.mobile} blocks), all .wrap + 0 horizontal overflow + copy button opacity>=0.5`
				: promptCodeFailures.join(' | '),
		);

		// ================================================================
		// 3. Fullscreen top-layer occlusion regression gate
		// ================================================================
		const fsFailures = [];
		const fsRoute = lessonRoutes[0];
		if (!fsRoute) {
			fsFailures.push('No lesson route discovered for fullscreen top-layer check');
		} else {
			activeRoute = `${fsRoute} [fullscreen]`;
			await page.setViewportSize({ width: 1280, height: 800 });
			await page.goto(`${origin}${fsRoute}`, { waitUntil: 'networkidle' });

			const fsBtn = page.locator('.widget-fs-btn').first();
			await fsBtn.scrollIntoViewIfNeeded();
			await fsBtn.click();
			await page.waitForTimeout(350);

			const fsEnterState = await page.evaluate(() => {
				const btn = document.querySelector('.widget-fs-btn');
				if (!btn) return { ok: false, reason: 'missing .widget-fs-btn' };
				const pressed = btn.getAttribute('aria-pressed');
				const r = btn.getBoundingClientRect();
				const cx = r.left + r.width / 2;
				const cy = r.top + r.height / 2;
				const hit = document.elementFromPoint(cx, cy);
				const hitBtn = hit === btn || (hit !== null && btn.contains(hit));
				return {
					ok: pressed === 'true' && hitBtn,
					pressed,
					cx: Math.round(cx),
					cy: Math.round(cy),
					hitTag: hit ? `${hit.tagName}.${hit.className}` : 'null',
					hitBtn,
				};
			});

			if (!fsEnterState.ok) {
				fsFailures.push(
					`Enter fullscreen failed: pressed=${fsEnterState.pressed}, hitBtn=${fsEnterState.hitBtn}, hit=${fsEnterState.hitTag} at (${fsEnterState.cx},${fsEnterState.cy})`,
				);
			}

			await fsBtn.click();
			await page.waitForTimeout(350);

			const fsExitPressed = await fsBtn.getAttribute('aria-pressed');
			if (fsExitPressed !== 'false') {
				fsFailures.push(`Exit fullscreen failed: aria-pressed="${fsExitPressed}" (expected "false")`);
			}
		}

		record(
			'Smoke 3 (Fullscreen Top-Layer Gate)',
			fsFailures.length === 0,
			fsFailures.length === 0
				? `${fsRoute} enter(aria-pressed=true, elementFromPoint=hit) -> exit(aria-pressed=false)`
				: fsFailures.join(' | '),
		);

		// ================================================================
		// 4. Pagefind Chinese full-text search
		// ================================================================
		activeRoute = `${BASE_PREFIX}/ [pagefind]`;
		await page.goto(`${origin}${BASE_PREFIX}/`, { waitUntil: 'networkidle' });
		const pagefindResult = await page.evaluate(
			async ({ prefix, queries }) => {
				const pf = await import(`${prefix}/pagefind/pagefind.js`);
				await pf.init();
				const counts = {};
				for (const q of queries) {
					const search = await pf.search(q);
					counts[q] = Array.isArray(search?.results) ? search.results.length : 0;
				}
				return counts;
			},
			{ prefix: BASE_PREFIX, queries: PAGEFIND_QUERIES },
		);

		const pfFailures = [];
		for (const q of PAGEFIND_QUERIES) {
			if (!pagefindResult[q] || pagefindResult[q] <= 0) {
				pfFailures.push(`query "${q}" returned ${pagefindResult[q] ?? 0} results`);
			}
		}
		record(
			'Smoke 4 (Pagefind Chinese Search)',
			pfFailures.length === 0,
			pfFailures.length === 0
				? PAGEFIND_QUERIES.map((q) => `"${q}"=${pagefindResult[q]}`).join(', ')
				: pfFailures.join(' | '),
		);

		// ================================================================
		// 6. Curriculum Roadmap & Progressive Deep-Dive Gate (run before Smoke 5 so runtime errors are captured)
		// ================================================================
		const roadmapFailures = [];
		let roadmapCounts = { lit: 0, pending: 0, total: 0 };
		let deepDiveToggleCount = 0;

		let expectedRoadmap = null;
		if (!existsSync(ROADMAP_JSON)) {
			roadmapFailures.push('missing public/_roadmap/roadmap.json');
		} else {
			try {
				const parsed = JSON.parse(readFileSync(ROADMAP_JSON, 'utf8'));
				expectedRoadmap = {
					lit: Number(parsed?.lit ?? 0),
					pending: Number(parsed?.pending ?? 0),
					total: Number(parsed?.total ?? 0),
				};
			} catch (err) {
				roadmapFailures.push(`failed to parse public/_roadmap/roadmap.json: ${err.message}`);
			}
		}

		for (const vp of VIEWPORTS) {
			activeRoute = `${BASE_PREFIX}/ [roadmap:${vp.name}]`;
			await page.setViewportSize({ width: vp.width, height: vp.height });
			await page.goto(`${origin}${BASE_PREFIX}/`, { waitUntil: 'networkidle' });
			if (vp.name === 'desktop') {
				await auditInternalLinks(`${BASE_PREFIX}/`);
			}

			const homeAudit = await page.evaluate(() => {
				const root = document.querySelector('[data-curriculum-roadmap]');
				const emptyEl = root ? root.querySelector('.cr-empty') : null;
				const emptyStyle = emptyEl ? getComputedStyle(emptyEl) : null;
				const emptyVisible = Boolean(
					emptyEl &&
						!emptyEl.hidden &&
						emptyStyle &&
						emptyStyle.display !== 'none' &&
						emptyStyle.visibility !== 'hidden',
				);
				const outerScrollW = document.documentElement.scrollWidth;
				const innerW = window.innerWidth;
				const pres = Array.from(document.querySelectorAll('.expressive-code pre')).map((pre, idx) => ({
					idx,
					hasWrap: pre.classList.contains('wrap'),
					scrollWidth: pre.scrollWidth,
					clientWidth: pre.clientWidth,
				}));
				const btns = Array.from(document.querySelectorAll('.expressive-code .copy button')).map(
					(btn, idx) => {
						const copyWrap = btn.closest('.copy');
						return {
							idx,
							codeLen: (btn.dataset.code || '').trim().length,
							btnOpacity: Number.parseFloat(getComputedStyle(btn).opacity || '0'),
							wrapOpacity: copyWrap ? Number.parseFloat(getComputedStyle(copyWrap).opacity || '0') : 1,
						};
					},
				);
				return {
					hasRoot: Boolean(root),
					emptyVisible,
					total: root ? Number(root.getAttribute('data-total') || '0') : 0,
					lit: root ? Number(root.getAttribute('data-lit') || '0') : 0,
					pending: root ? Number(root.getAttribute('data-pending') || '0') : 0,
					outerScrollW,
					innerW,
					pres,
					btns,
				};
			});

			if (!homeAudit.hasRoot) {
				roadmapFailures.push(`home [${vp.name}]: missing [data-curriculum-roadmap]`);
			} else {
				roadmapCounts = { lit: homeAudit.lit, pending: homeAudit.pending, total: homeAudit.total };
				if (homeAudit.lit !== lessonRoutes.length) {
					roadmapFailures.push(
						`home [${vp.name}]: roadmap lit=${homeAudit.lit} does not match discovered lessonRoutes=${lessonRoutes.length}`,
					);
				}
				if (homeAudit.total !== homeAudit.lit + homeAudit.pending) {
					roadmapFailures.push(
						`home [${vp.name}]: roadmap total=${homeAudit.total} != lit(${homeAudit.lit}) + pending(${homeAudit.pending})`,
					);
				}
				if (expectedRoadmap) {
					if (homeAudit.lit !== expectedRoadmap.lit) {
						roadmapFailures.push(
							`home [${vp.name}]: roadmap lit=${homeAudit.lit} != roadmap.json lit=${expectedRoadmap.lit}`,
						);
					}
					if (homeAudit.pending !== expectedRoadmap.pending) {
						roadmapFailures.push(
							`home [${vp.name}]: roadmap pending=${homeAudit.pending} != roadmap.json pending=${expectedRoadmap.pending}`,
						);
					}
					if (homeAudit.total !== expectedRoadmap.total) {
						roadmapFailures.push(
							`home [${vp.name}]: roadmap total=${homeAudit.total} != roadmap.json total=${expectedRoadmap.total}`,
						);
					}
				}
				if (homeAudit.total === 0 && !homeAudit.emptyVisible) {
					roadmapFailures.push(`home [${vp.name}]: empty roadmap missing visible .cr-empty`);
				}
			}

			if (homeAudit.outerScrollW > homeAudit.innerW) {
				roadmapFailures.push(
					`home [${vp.name}]: outer horizontal overflow scrollWidth=${homeAudit.outerScrollW} > innerWidth=${homeAudit.innerW}`,
				);
			}

			if (homeAudit.pres.length < 1) {
				roadmapFailures.push(`home [${vp.name}]: missing tutor prompt .expressive-code pre`);
			} else {
				for (const pr of homeAudit.pres) {
					if (!pr.hasWrap) {
						roadmapFailures.push(`home [${vp.name}]: pre[${pr.idx}] missing .wrap`);
					}
					if (pr.scrollWidth > pr.clientWidth + 1) {
						roadmapFailures.push(
							`home [${vp.name}]: pre[${pr.idx}] horizontal overflow scrollWidth=${pr.scrollWidth} > clientWidth=${pr.clientWidth}`,
						);
					}
				}
			}
			if (homeAudit.btns.length < 1) {
				roadmapFailures.push(`home [${vp.name}]: missing tutor prompt copy button`);
			} else {
				for (const br of homeAudit.btns) {
					if (br.codeLen <= 0) {
						roadmapFailures.push(`home [${vp.name}]: copy button[${br.idx}] has empty dataset.code`);
					}
					if (!(br.btnOpacity >= 0.5) || !(br.wrapOpacity >= 0.5)) {
						roadmapFailures.push(
							`home [${vp.name}]: copy button[${br.idx}] opacity too low (btn=${br.btnOpacity}, wrap=${br.wrapOpacity})`,
						);
					}
				}
			}

			if (homeAudit.total > 0 && homeAudit.hasRoot) {
				const countVisible = () =>
					page.evaluate(() => {
						const isShown = (el) => !el.hidden && !el.closest('[hidden]');
						const litVisible = Array.from(document.querySelectorAll('[data-cr-item="lit"]')).filter(
							isShown,
						).length;
						const pendingVisible = Array.from(
							document.querySelectorAll('[data-cr-item="pending"]'),
						).filter(isShown).length;
						return { litVisible, pendingVisible };
					});

				await page.locator('[data-cr-filter="lit"]').click();
				const litState = await countVisible();
				if (litState.litVisible !== homeAudit.lit || litState.pendingVisible !== 0) {
					roadmapFailures.push(
						`home [${vp.name}]: filter="lit" mismatch (lit=${litState.litVisible}/${homeAudit.lit}, pending=${litState.pendingVisible})`,
					);
				}

				await page.locator('[data-cr-filter="pending"]').click();
				const pendingState = await countVisible();
				if (pendingState.pendingVisible !== homeAudit.pending || pendingState.litVisible !== 0) {
					roadmapFailures.push(
						`home [${vp.name}]: filter="pending" mismatch (pending=${pendingState.pendingVisible}/${homeAudit.pending}, lit=${pendingState.litVisible})`,
					);
				}

				await page.locator('[data-cr-filter="all"]').click();
				const allState = await countVisible();
				if (allState.litVisible !== homeAudit.lit || allState.pendingVisible !== homeAudit.pending) {
					roadmapFailures.push(
						`home [${vp.name}]: filter="all" mismatch (lit=${allState.litVisible}/${homeAudit.lit}, pending=${allState.pendingVisible}/${homeAudit.pending})`,
					);
				}
			}
		}

		if (lessonRoutes.length > 0 && deepDiveRoutes.length < 2) {
			roadmapFailures.push(
				`deep-dive coverage: found ${deepDiveRoutes.length} lesson(s) with details.deep-dive (expected >=2)`,
			);
		}

		for (const vp of VIEWPORTS) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			for (const route of deepDiveRoutes) {
				activeRoute = `${route} [deep-dive:${vp.name}]`;
				await page.goto(`${origin}${route}`, { waitUntil: 'networkidle' });

				const drawers = page.locator('details.deep-dive');
				const drawerCount = await drawers.count();
				for (let idx = 0; idx < drawerCount; idx += 1) {
					const drawer = drawers.nth(idx);
					const summary = drawer.locator(':scope > summary');

					const initialOpen = await drawer.evaluate((el) => el.open);
					if (initialOpen !== false) {
						roadmapFailures.push(`${route} [${vp.name}]: details.deep-dive[${idx}] should start closed`);
					}

					await summary.scrollIntoViewIfNeeded();
					await summary.click();

					const expandedAudit = await drawer.evaluate((el) => {
						const pres = Array.from(el.querySelectorAll('.expressive-code pre')).map((pre, pIdx) => ({
							pIdx,
							hasWrap: pre.classList.contains('wrap'),
							scrollWidth: pre.scrollWidth,
							clientWidth: pre.clientWidth,
						}));
						return {
							open: el.open,
							outerScrollW: document.documentElement.scrollWidth,
							innerW: window.innerWidth,
							pres,
						};
					});

					if (expandedAudit.open !== true) {
						roadmapFailures.push(`${route} [${vp.name}]: details.deep-dive[${idx}] failed to open on click`);
					}
					if (expandedAudit.outerScrollW > expandedAudit.innerW) {
						roadmapFailures.push(
							`${route} [${vp.name}]: details.deep-dive[${idx}] open caused horizontal overflow scrollWidth=${expandedAudit.outerScrollW} > innerWidth=${expandedAudit.innerW}`,
						);
					}
					for (const pr of expandedAudit.pres) {
						if (!pr.hasWrap) {
							roadmapFailures.push(
								`${route} [${vp.name}]: details.deep-dive[${idx}] pre[${pr.pIdx}] missing .wrap`,
							);
						}
						if (pr.scrollWidth > pr.clientWidth + 1) {
							roadmapFailures.push(
								`${route} [${vp.name}]: details.deep-dive[${idx}] pre[${pr.pIdx}] horizontal overflow scrollWidth=${pr.scrollWidth} > clientWidth=${pr.clientWidth}`,
							);
						}
					}

					await summary.click();
					const closedAgain = await drawer.evaluate((el) => el.open);
					if (closedAgain !== false) {
						roadmapFailures.push(`${route} [${vp.name}]: details.deep-dive[${idx}] failed to close on second click`);
					}
					deepDiveToggleCount += 1;
				}
			}
		}

		// ================================================================
		// 7. Adversarial UI Boundary Gate (runs before Smoke 5 so runtime errors are captured)
		// ================================================================
		const boundaryFailures = [];
		const boundarySummaryParts = [];

		// 7a. Ultra-narrow 320x568 viewport overflow guard
		await page.setViewportSize({ width: 320, height: 568 });
		activeRoute = `${BASE_PREFIX}/ [boundary:320]`;
		await page.goto(`${origin}${BASE_PREFIX}/`, { waitUntil: 'networkidle' });

		const narrowHome = await page.evaluate(() => {
			const outerScrollW = document.documentElement.scrollWidth;
			const innerW = window.innerWidth;
			const pres = Array.from(document.querySelectorAll('.expressive-code pre')).map((pre, idx) => ({
				idx,
				scrollWidth: pre.scrollWidth,
				clientWidth: pre.clientWidth,
			}));
			return { outerScrollW, innerW, pres };
		});
		if (narrowHome.outerScrollW > narrowHome.innerW) {
			boundaryFailures.push(
				`home [320x568]: outer overflow scrollWidth=${narrowHome.outerScrollW} > innerWidth=${narrowHome.innerW}`,
			);
		}
		if (narrowHome.pres.length < 1) {
			boundaryFailures.push('home [320x568]: missing tutor prompt .expressive-code pre');
		} else {
			for (const pr of narrowHome.pres) {
				if (pr.scrollWidth > pr.clientWidth + 1) {
					boundaryFailures.push(
						`home [320x568]: pre[${pr.idx}] horizontal overflow scrollWidth=${pr.scrollWidth} > clientWidth=${pr.clientWidth}`,
					);
				}
			}
		}

		if (deepDiveRoutes.length > 0) {
			const narrowDeepRoute = deepDiveRoutes[0];
			activeRoute = `${narrowDeepRoute} [boundary:320]`;
			await page.goto(`${origin}${narrowDeepRoute}`, { waitUntil: 'networkidle' });
			const drawer = page.locator('details.deep-dive').first();
			const summary = drawer.locator(':scope > summary');
			await summary.scrollIntoViewIfNeeded();
			await summary.click();
			const narrowDrawerAudit = await drawer.evaluate((el) => ({
				open: el.open,
				outerScrollW: document.documentElement.scrollWidth,
				innerW: window.innerWidth,
			}));
			if (narrowDrawerAudit.open !== true) {
				boundaryFailures.push(`${narrowDeepRoute} [320x568]: details.deep-dive failed to open`);
			}
			if (narrowDrawerAudit.outerScrollW > narrowDrawerAudit.innerW) {
				boundaryFailures.push(
					`${narrowDeepRoute} [320x568]: expanded details.deep-dive overflow scrollWidth=${narrowDrawerAudit.outerScrollW} > innerWidth=${narrowDrawerAudit.innerW}`,
				);
			}
			await summary.click();
			const closedAfterNarrow = await drawer.evaluate((el) => el.open);
			if (closedAfterNarrow !== false) {
				boundaryFailures.push(`${narrowDeepRoute} [320x568]: details.deep-dive failed to close`);
			}
		}
		boundarySummaryParts.push('320px 0-overflow');

		// 7b. Roadmap search & <details> open-state preservation adversarial test
		if (roadmapCounts.total > 0) {
			await page.setViewportSize({ width: 1280, height: 800 });
			activeRoute = `${BASE_PREFIX}/ [boundary:roadmap-search]`;
			await page.goto(`${origin}${BASE_PREFIX}/`, { waitUntil: 'networkidle' });

			const searchInput = page.locator('[data-cr-search]');
			const academies = page.locator('[data-cr-academy]');
			const academyCount = await academies.count();

			const readSearchState = () =>
				page.evaluate(() => {
					const isShown = (el) => !el.hidden && !el.closest('[hidden]');
					const visibleItems = Array.from(document.querySelectorAll('[data-cr-item]')).filter(
						isShown,
					).length;
					const emptyEl = document.querySelector('[data-cr-empty]');
					const emptyVisible = Boolean(
						emptyEl && !emptyEl.hidden && getComputedStyle(emptyEl).display !== 'none',
					);
					const academyStates = Array.from(document.querySelectorAll('[data-cr-academy]')).map((el) => ({
						hidden: el.hidden,
						open: el.open,
					}));
					const inputEl = document.querySelector('[data-cr-search]');
					return {
						visibleItems,
						emptyVisible,
						academyStates,
						inputValue: inputEl ? inputEl.value : '',
						xssFlag: typeof window.__xss !== 'undefined',
						outerScrollW: document.documentElement.scrollWidth,
						innerW: window.innerWidth,
					};
				});

			if (academyCount > 0) {
				await academies.nth(0).locator(':scope > summary').click();
				const collapsedFirst = await academies.nth(0).evaluate((el) => el.open);
				if (collapsedFirst !== false) {
					boundaryFailures.push('roadmap-search: failed to collapse 1st academy before search');
				}
			}

			// XSS + regex metacharacter payload
			const xssRegexPayload = '<img src=x onerror=window.__xss=1>.*+?^${}()|[]\\';
			await searchInput.fill(xssRegexPayload);
			const xssState = await readSearchState();
			if (xssState.xssFlag) {
				boundaryFailures.push('roadmap-search: XSS payload executed (window.__xss defined)');
			}
			if (xssState.visibleItems !== 0) {
				boundaryFailures.push(
					`roadmap-search: XSS+regex payload expected 0 visible items, got ${xssState.visibleItems}`,
				);
			}
			if (!xssState.emptyVisible) {
				boundaryFailures.push('roadmap-search: XSS+regex payload expected visible [data-cr-empty]');
			}
			if (xssState.academyStates.some((a) => !a.hidden)) {
				boundaryFailures.push('roadmap-search: XSS+regex payload left some academies visible');
			}

			// Escape key clears search and restores user's pre-search <details> open states
			await searchInput.focus();
			await page.keyboard.press('Escape');
			const afterEsc = await readSearchState();
			if (afterEsc.inputValue !== '') {
				boundaryFailures.push(`roadmap-search: Escape did not clear input (value="${afterEsc.inputValue}")`);
			}
			if (afterEsc.visibleItems !== roadmapCounts.total) {
				boundaryFailures.push(
					`roadmap-search: Escape expected ${roadmapCounts.total} visible items, got ${afterEsc.visibleItems}`,
				);
			}
			if (afterEsc.emptyVisible) {
				boundaryFailures.push('roadmap-search: Escape left [data-cr-empty] visible');
			}
			if (academyCount > 0 && afterEsc.academyStates[0].open !== false) {
				boundaryFailures.push('roadmap-search: Escape broke 1st academy collapsed state (expected open=false)');
			}
			if (academyCount > 1 && afterEsc.academyStates[1].open !== true) {
				boundaryFailures.push('roadmap-search: Escape broke 2nd academy expanded state (expected open=true)');
			}
			if (academyCount > 0) {
				await academies.nth(0).locator(':scope > summary').click();
			}

			// Pure ASCII + full-width spaces
			await searchInput.fill('   \u3000  ');
			const wsState = await readSearchState();
			if (wsState.visibleItems !== roadmapCounts.total || wsState.emptyVisible) {
				boundaryFailures.push(
					`roadmap-search: whitespace+fullwidth expected ${roadmapCounts.total} items & hidden empty, got visible=${wsState.visibleItems}, emptyVisible=${wsState.emptyVisible}`,
				);
			}

			// Dynamic multi-word non-contiguous search (zero hardcoded domain terms)
			const sampleTokens = await page.evaluate(() => {
				const isShown = (el) => !el.hidden && !el.closest('[hidden]');
				const litEl =
					Array.from(document.querySelectorAll('[data-cr-item="lit"]')).find(isShown) ||
					Array.from(document.querySelectorAll('[data-cr-item]')).find(isShown);
				if (!litEl) return [];
				const text = (litEl.getAttribute('data-cr-text') || '').trim();
				return text.split(/\s+/).filter(Boolean);
			});
			if (sampleTokens.length >= 2) {
				const w1 = sampleTokens[0];
				const w2 = sampleTokens[sampleTokens.length - 1];
				await searchInput.fill(`${w1}   ${w2}`);
				const multiState = await readSearchState();
				if (multiState.visibleItems < 1 || multiState.emptyVisible) {
					boundaryFailures.push(
						`roadmap-search: multi-word query "${w1}   ${w2}" expected >=1 hit, got visible=${multiState.visibleItems}, emptyVisible=${multiState.emptyVisible}`,
					);
				}
			} else {
				boundaryFailures.push('roadmap-search: unable to extract >=2 dynamic tokens from first lit item');
			}

			// 2000-char extreme paste
			await searchInput.fill('z'.repeat(2000));
			const longState = await readSearchState();
			if (longState.visibleItems !== 0 || !longState.emptyVisible) {
				boundaryFailures.push(
					`roadmap-search: 2000-char paste expected 0 hits & visible empty, got visible=${longState.visibleItems}, emptyVisible=${longState.emptyVisible}`,
				);
			}
			if (longState.outerScrollW > longState.innerW) {
				boundaryFailures.push(
					`roadmap-search: 2000-char paste caused overflow scrollWidth=${longState.outerScrollW} > innerWidth=${longState.innerW}`,
				);
			}
			await searchInput.fill('');
			const restoredLong = await readSearchState();
			if (restoredLong.visibleItems !== roadmapCounts.total || restoredLong.emptyVisible) {
				boundaryFailures.push(
					`roadmap-search: clear after 2000-char paste failed (visible=${restoredLong.visibleItems}/${roadmapCounts.total})`,
				);
			}

			boundarySummaryParts.push('search XSS/regex/Escape/fold-preserve/multi-word/2000-char');
		}

		// 7c. Fullscreen Escape unlock & rapid deep-dive drawer clicks
		if (lessonRoutes.length > 0) {
			const escFsRoute = lessonRoutes[0];
			await page.setViewportSize({ width: 1280, height: 800 });
			activeRoute = `${escFsRoute} [boundary:fs-escape]`;
			await page.goto(`${origin}${escFsRoute}`, { waitUntil: 'networkidle' });

			const fsBtn = page.locator('.widget-fs-btn').first();
			await fsBtn.scrollIntoViewIfNeeded();
			await fsBtn.click();
			await page.waitForTimeout(350);

			const enteredPressed = await fsBtn.getAttribute('aria-pressed');
			if (enteredPressed !== 'true') {
				boundaryFailures.push(`${escFsRoute}: fullscreen enter failed before Escape test (aria-pressed=${enteredPressed})`);
			}

			await page.keyboard.press('Escape');
			await page.waitForTimeout(350);

			const escFsState = await page.evaluate(() => {
				const btn = document.querySelector('.widget-fs-btn');
				return {
					pressed: btn ? btn.getAttribute('aria-pressed') : null,
					pseudoFsAttr: document.documentElement.dataset.widgetPseudoFs ?? null,
					overflowStyle: document.documentElement.style.overflow,
				};
			});
			if (
				escFsState.pressed !== 'false' ||
				escFsState.pseudoFsAttr !== null ||
				escFsState.overflowStyle !== ''
			) {
				boundaryFailures.push(
					`${escFsRoute}: Escape fullscreen unlock incomplete (pressed=${escFsState.pressed}, pseudoFs=${escFsState.pseudoFsAttr}, overflow="${escFsState.overflowStyle}")`,
				);
			}
			boundarySummaryParts.push('fs-Escape-unlock');
		}

		if (deepDiveRoutes.length > 0) {
			const rapidRoute = deepDiveRoutes[0];
			await page.setViewportSize({ width: 1280, height: 800 });
			activeRoute = `${rapidRoute} [boundary:rapid-drawer]`;
			await page.goto(`${origin}${rapidRoute}`, { waitUntil: 'networkidle' });

			const drawer = page.locator('details.deep-dive').first();
			const summary = drawer.locator(':scope > summary');
			await summary.scrollIntoViewIfNeeded();
			for (let i = 0; i < 4; i += 1) {
				await summary.click();
			}
			const finalOpen = await drawer.evaluate((el) => el.open);
			if (finalOpen !== false) {
				boundaryFailures.push(`${rapidRoute}: 4 rapid clicks on details.deep-dive left open=${finalOpen} (expected false)`);
			}
			boundarySummaryParts.push('drawer-4x-rapid');
		}

		// ================================================================
		// 5. Runtime errors, HTTP >= 400, and broken internal links
		// ================================================================
		const runtimeProblems = [
			...consoleErrors.map((e) => `console.error: ${e}`),
			...pageErrors.map((e) => `pageerror: ${e}`),
			...httpErrors.map((e) => `http: ${e}`),
			...brokenLinks.map((e) => `link: ${e}`),
		];
		record(
			'Smoke 5 (Links, HTTP & Console Cleanliness)',
			runtimeProblems.length === 0,
			runtimeProblems.length === 0
				? `${checkedLinks.size} unique internal link(s) verified, 0 HTTP>=400, 0 console.error, 0 pageerror`
				: `${runtimeProblems.length} issue(s): ${runtimeProblems.slice(0, 10).join(' | ')}`,
		);

		record(
			'Smoke 6 (Curriculum Roadmap & Progressive Deep-Dive Gate)',
			roadmapFailures.length === 0,
			roadmapFailures.length === 0
				? `roadmap lit=${roadmapCounts.lit} pending=${roadmapCounts.pending} filters+prompt clean x2 viewports; ${deepDiveRoutes.length} deep-dive lesson(s) toggled cleanly (${deepDiveToggleCount} checks)`
				: roadmapFailures.join(' | '),
		);

		record(
			'Smoke 7 (Adversarial UI Boundary Gate)',
			boundaryFailures.length === 0,
			boundaryFailures.length === 0
				? boundarySummaryParts.join(' + ')
				: boundaryFailures.join(' | '),
		);

		await context.close();
	} finally {
		if (browser) {
			await browser.close().catch(() => {});
		}
		if (serverInfo?.server) {
			await new Promise((resolve) => serverInfo.server.close(resolve));
		}
		if (chromeTmpDir) {
			try {
				rmSync(chromeTmpDir, { recursive: true, force: true });
			} catch {
				// Best-effort cleanup
			}
		}
	}

	const failed = results.filter((r) => !r.ok);
	if (failed.length > 0) {
		console.error(`[FAIL] Smoke Summary: ${failed.length}/${results.length} check(s) failed.`);
		process.exit(1);
	}
	console.log(`[PASS] Smoke Summary: ${results.length}/${results.length} check(s) passed.`);
}

main().catch((err) => {
	console.error(`[FAIL] Smoke Unhandled Error: ${err?.stack || err}`);
	process.exit(1);
});
