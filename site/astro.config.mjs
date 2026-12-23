import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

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
			sidebar: [
				{
					label: 'AI 工程学院',
					items: [{ autogenerate: { directory: 'ai-agent' } }],
				},
				{
					label: '动漫视听语言',
					items: [{ autogenerate: { directory: 'anime' } }],
				},
			],
		}),
	],
});
