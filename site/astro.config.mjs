import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

const docsRoot = fileURLToPath(new URL('./src/content/docs', import.meta.url));

function hasMarkdownDoc(dirPath) {
	const entries = readdirSync(dirPath, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
		const fullPath = path.join(dirPath, entry.name);
		if (entry.isDirectory()) {
			if (hasMarkdownDoc(fullPath)) return true;
		} else if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
			return true;
		}
	}
	return false;
}

function asciiCompare(a, b) {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

function readDirMeta(dirPath, fallbackLabel) {
	const metaPath = path.join(dirPath, '_meta.json');
	let label = fallbackLabel;
	let order = 999;

	if (!existsSync(metaPath)) {
		return { label, order };
	}

	try {
		const parsed = JSON.parse(readFileSync(metaPath, 'utf8'));
		if (typeof parsed?.label === 'string' && parsed.label.trim().length > 0) {
			label = parsed.label.trim();
		}
		if (typeof parsed?.order === 'number' && Number.isFinite(parsed.order)) {
			order = parsed.order;
		}
	} catch (error) {
		console.warn(`[sidebar] Failed to parse ${metaPath}; using defaults.`, error);
	}

	return { label, order };
}

function discoverSubjectSidebars(rootDir) {
	if (!existsSync(rootDir)) return [];

	const subjects = [];
	const entries = readdirSync(rootDir, { withFileTypes: true });

	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;

		const subjectDir = path.join(rootDir, entry.name);
		if (!hasMarkdownDoc(subjectDir)) continue;

		const { label, order } = readDirMeta(subjectDir, entry.name);
		subjects.push({ dir: entry.name, fullPath: subjectDir, label, order });
	}

	subjects.sort((a, b) => {
		if (a.order !== b.order) return a.order - b.order;
		return asciiCompare(a.dir, b.dir);
	});

	return subjects.map(({ label, dir, fullPath }) => {
		const subEntries = readdirSync(fullPath, { withFileTypes: true }).sort((a, b) =>
			asciiCompare(a.name, b.name),
		);

		const stages = [];
		const topLevelSlugs = [];
		let hasIndex = false;

		for (const sub of subEntries) {
			if (sub.name.startsWith('.') || sub.name.startsWith('_')) continue;
			const subPath = path.join(fullPath, sub.name);
			if (sub.isDirectory()) {
				if (!hasMarkdownDoc(subPath)) continue;
				const stageMeta = readDirMeta(subPath, sub.name);
				stages.push({ dir: sub.name, label: stageMeta.label, order: stageMeta.order });
			} else if (sub.isFile() && /\.mdx?$/i.test(sub.name)) {
				const baseName = sub.name.replace(/\.mdx?$/i, '');
				if (baseName.toLowerCase() === 'index') {
					hasIndex = true;
				} else {
					topLevelSlugs.push(baseName);
				}
			}
		}

		if (stages.length === 0) {
			return {
				label,
				items: [{ autogenerate: { directory: dir } }],
			};
		}

		stages.sort((a, b) => {
			if (a.order !== b.order) return a.order - b.order;
			return asciiCompare(a.dir, b.dir);
		});
		topLevelSlugs.sort(asciiCompare);

		const items = [];
		if (hasIndex) {
			items.push({ slug: dir });
		}
		for (const baseName of topLevelSlugs) {
			items.push({ slug: `${dir}/${baseName}` });
		}
		for (const stage of stages) {
			items.push({
				label: stage.label,
				items: [{ autogenerate: { directory: `${dir}/${stage.dir}` } }],
			});
		}

		return { label, items };
	});
}

export default defineConfig({
	site: 'https://justin-hg.github.io',
	base: '/ai-skill-course/learn',
	integrations: [
		starlight({
			title: 'AI 技能学院',
			defaultLocale: 'root',
			locales: {
				root: {
					label: '简体中文',
					lang: 'zh-CN',
				},
			},
			expressiveCode: {
				defaultProps: {
					wrap: true,
				},
			},
			customCss: ['./src/styles/custom.css'],
			sidebar: discoverSubjectSidebars(docsRoot),
		}),
	],
});
