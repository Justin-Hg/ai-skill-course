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

function readSubjectMeta(subjectDir, fallbackLabel) {
	const metaPath = path.join(subjectDir, '_meta.json');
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

		const { label, order } = readSubjectMeta(subjectDir, entry.name);
		subjects.push({ dir: entry.name, label, order });
	}

	subjects.sort((a, b) => {
		if (a.order !== b.order) return a.order - b.order;
		if (a.dir < b.dir) return -1;
		if (a.dir > b.dir) return 1;
		return 0;
	});

	return subjects.map(({ label, dir }) => ({
		label,
		items: [{ autogenerate: { directory: dir } }],
	}));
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
