// The remote MCP server (Streamable HTTP, stateless). Three read-only tools;
// nothing here changes a site, deploys anything or touches DNS. Migration
// steps stay in the local skills.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ServiceError, type AuditService, type AuditView } from './service.ts';
import { ChecklistSchema, SummarySchema, summaryText } from './summary.ts';

export const SERVER_NAME = 'atria';

const ViewShape = {
  id: z.string().describe('Audit id. Pass it to get_audit or readiness_checklist.'),
  site: z.string().describe('The site that was audited (its root URL).'),
  status: z.enum(['queued', 'running', 'done', 'failed']),
  position: z.number().nullable().describe('Place in the queue: 0 while running, 1 when next. Null once finished.'),
  reportUrl: z.string().nullable().describe('Link to the full HTML report once the audit is done.'),
  expiresAt: z.string().describe('When the stored report is deleted.'),
  summary: SummarySchema.nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true } as const;

function viewText(v: AuditView): string {
  if (v.status === 'done' && v.summary && v.reportUrl) return summaryText(v.summary, v.reportUrl);
  if (v.status === 'failed') return `The audit of ${v.site} failed: ${v.error?.message ?? 'unknown error'}`;
  const where = v.status === 'running' ? 'is running now' : `is queued (position ${v.position ?? '?'})`;
  return `The audit of ${v.site} ${where}. Audit id: ${v.id}. Audits usually take one to three minutes; get_audit with this id returns the result when it is ready.`;
}

const structured = (v: AuditView) => ({
  id: v.id,
  site: v.site,
  status: v.status,
  position: v.position,
  reportUrl: v.reportUrl,
  expiresAt: v.expiresAt,
  summary: v.summary,
  error: v.error,
});

function fail(err: unknown) {
  const message = err instanceof ServiceError ? err.message : 'Something went wrong on the Atria server. Try again later.';
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

export function createMcpServer(service: AuditService, clientIp: string, version: string): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, title: 'Atria', version, websiteUrl: 'https://atria.hyphnlabs.com' },
    {
      instructions:
        'Atria audits public WordPress sites for a migration to Astro on Cloudflare. The audit is read-only: it reads 5 to 15 sample pages, the sitemaps and the public REST API, and respects robots.txt. Results are kept for a limited time and then deleted. The migration itself runs locally with the open-source Atria CLI and plugins, not through this server.',
    },
  );

  server.registerTool(
    'audit_site',
    {
      title: 'Audit a WordPress site',
      description:
        'Runs a read-only migration audit of a public WordPress website: what is on the site (content types and counts, theme, page builders, forms, plugins and features), what each feature becomes on Astro and Cloudflare, complexity, fit, findings and a readiness summary. Reads a sample of 5 to 15 pages plus sitemaps and the public REST API, and respects robots.txt. Returns a summary and a link to the full HTML report; if the audit is still running when the wait ends, returns its id and status for get_audit. A recent audit of the same site may be returned instead of a new one. Does not change the site.',
      inputSchema: {
        url: z.string().min(1).max(2048).describe('The public website address, for example https://example.com. A WordPress install in a subfolder (https://example.com/blog) is fine.'),
      },
      outputSchema: { ...ViewShape, reused: z.boolean().describe('True when a recent audit of the same site was returned instead of a new crawl.') },
      annotations: { title: 'Audit a WordPress site', ...READ_ONLY, openWorldHint: true },
    },
    async ({ url }) => {
      try {
        const { record, reused } = await service.request(url, 'mcp', clientIp);
        const settled = (await service.waitFor(record.id, service.config.audit.mcpWaitMs)) ?? record;
        const view = service.view(settled);
        return { content: [{ type: 'text', text: viewText(view) }], structuredContent: { ...structured(view), reused } };
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_audit',
    {
      title: 'Get an audit',
      description: 'Returns the status and, once finished, the summary and report link of an audit started with audit_site, by its id. Audits are deleted after the retention period.',
      inputSchema: { id: z.string().min(1).max(64).describe('The audit id returned by audit_site.') },
      outputSchema: ViewShape,
      annotations: { title: 'Get an audit', ...READ_ONLY, openWorldHint: false },
    },
    async ({ id }) => {
      const rec = service.store.get(id);
      if (!rec) return fail(new ServiceError('not_found', 404, `No audit with id ${id}. It may have expired; run audit_site again.`));
      const view = service.view(rec);
      return { content: [{ type: 'text', text: viewText(view) }], structuredContent: structured(view) };
    },
  );

  server.registerTool(
    'readiness_checklist',
    {
      title: 'Get the readiness checklist',
      description:
        'Returns the migration readiness checklist for a finished audit: each item the site owner needs before a migration (accounts, access, decisions), whether it is ready, needed or a decision, why, and what to provide; plus the ordered migration steps that apply to this site.',
      inputSchema: { id: z.string().min(1).max(64).describe('The audit id returned by audit_site.') },
      outputSchema: { id: z.string(), site: z.string(), reportUrl: z.string(), ...ChecklistSchema.shape },
      annotations: { title: 'Get the readiness checklist', ...READ_ONLY, openWorldHint: false },
    },
    async ({ id }) => {
      const rec = service.store.get(id);
      if (!rec) return fail(new ServiceError('not_found', 404, `No audit with id ${id}. It may have expired; run audit_site again.`));
      if (rec.status !== 'done' || !rec.checklist) return fail(new ServiceError('not_ready', 409, `The audit of ${rec.site} is ${rec.status}; the checklist is available once it is done.`));
      const c = rec.checklist;
      const mark: Record<string, string> = { ready: '[ready]', needed: '[needed]', decide: '[decide]', optional: '[optional]' };
      const text = [
        `Readiness checklist for ${new URL(rec.site).host}:`,
        ...c.items.map((i) => `- ${mark[i.status] ?? `[${i.status}]`} ${i.label}: ${i.ask}`),
        '',
        'Migration steps that apply:',
        ...c.plan.filter((p) => p.applies).map((p) => `${p.n}. ${p.title}: ${p.does}`),
        '',
        `Full report: ${service.reportUrl(rec.id)}`,
      ].join('\n');
      return { content: [{ type: 'text', text }], structuredContent: { id: rec.id, site: rec.site, reportUrl: service.reportUrl(rec.id), ...c } };
    },
  );

  return server;
}
