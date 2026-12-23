import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

export const collections = {
	docs: defineCollection({
		loader: docsLoader(),
		schema: docsSchema({
			extend: z.object({
				summary: z.string().min(10).max(160),
				widgets: z.array(z.string().regex(/^[a-z0-9-]+$/)).default([]),
				legacy_source: z.string().optional(),
			}),
		}),
	}),
};
