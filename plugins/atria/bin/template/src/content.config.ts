// Every migrated page and entry is one Markdown file under src/content/<type>/.
// The URL is stored explicitly (`path`) so it never depends on file names.
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const entries = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content' }),
  schema: z.object({
    title: z.string(),
    path: z.string(),
    type: z.string(),
    date: z.string().nullable().optional(),
    modified: z.string().nullable().optional(),
    author: z.string().nullable().optional(),
    excerpt: z.string().nullable().optional(),
    terms: z.record(z.string(), z.array(z.string())).default({}),
    featuredImage: z.string().nullable().optional(),
    order: z.number().nullable().optional(),
    prev: z.string().nullable().optional(),
    next: z.string().nullable().optional(),
    hasH1: z.boolean().default(false),
  }),
});

export const collections = { entries };
