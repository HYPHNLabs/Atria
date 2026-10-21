// The migration report: the document a customer (or agency) receives as
// proof. Summary first, then what blocks launch, then the evidence.
import { esc, shell } from '../report/html.ts';
import type { VerifyResult } from './index.ts';

const mark = { pass: '<span class="ok">✓</span>', warn: '<span class="warn">!</span>', fail: '<span class="bad">✗</span>' } as const;
const short = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s == null ? '∅' : s.length > 140 ? `${s.slice(0, 137)}…` : s;
};
const LABEL: Record<string, string> = { urls: 'URLs & redirects', seo: 'Titles, meta & canonicals', schema: 'Structured data', links: 'Internal links', images: 'Images & alt text', content: 'Content', site: 'Sitemaps, robots, feeds, 404', visual: 'Visual match' };

export function verifyHtml(r: VerifyResult, baselineShotsRel: string): string {
  const scoreClass = r.pass && r.score >= 95 ? 'ok' : r.score >= 85 ? 'warn' : 'bad';
  const cats = Object.entries(r.categories).filter(([, c]) => c.checks > 0 && (c.weight > 0 || c.checks));
  const byRule = new Map<string, { reason: string; n: number }>();
  for (const a of r.approved) byRule.set(a.rule!, { reason: a.reason!, n: (byRule.get(a.rule!)?.n ?? 0) + 1 });
  const unapprovedRows = r.unapproved
    .slice(0, 400)
    .map((d) => `<tr><td><span class="pill ${d.severity === 'block' ? 'bad' : 'warn'}">${d.severity === 'block' ? 'blocks launch' : 'review'}</span></td><td class="mono">${esc(d.path)}</td><td>${esc(d.kind)}</td><td class="mono">${esc(short(d.key))}</td><td class="mono">${esc(short(d.old))}</td><td class="mono">${esc(short(d.new))}</td></tr>`)
    .join('');
  const visualRows = r.visual.length
    ? `<h2>Visual comparison</h2><p class="muted">${r.tier === 'refresh' ? 'Refresh tier: the design is intentionally new, so visual match is shown for review and does not gate launch.' : 'Lift tier: pages below 95% visual match block launch.'}</p>
<div class="scroll"><table><tr><th>Path</th><th>Width</th><th>Match</th><th>Height kept</th><th>Before</th><th>After</th><th>Diff</th></tr>${r.visual
        .map((v) => {
          const key = v.diffFile!.replace(/\.diff\.png$/, '.png');
          const before = `${baselineShotsRel}/${key.split('/').pop()}`;
          return `<tr><td class="mono">${esc(v.path)}</td><td>${v.width}</td><td>${v.match}%</td><td>${Math.round(v.heightRatio * 100)}%</td><td><a href="${esc(before)}">before</a></td><td><a href="${esc(key)}">after</a></td><td><a href="${esc(v.diffFile)}">diff</a></td></tr>`;
        })
        .join('')}</table></div>`
    : '';

  const body = `
<h1>Migration report</h1>
<p class="muted">${esc(r.production)} → <span class="mono">${esc(r.candidate)}</span> · ${esc(r.tier)} · ${esc(r.verifiedAt.slice(0, 16).replace('T', ' '))} UTC</p>
<div class="grid">
  <div class="card"><div class="muted">Migration confidence</div><div class="big ${scoreClass}">${r.score}<span class="muted" style="font-size:16px">/100</span></div></div>
  <div class="card"><div class="muted">Launch</div><div class="big ${r.pass ? 'ok' : 'bad'}">${r.pass ? 'ready' : 'blocked'}</div><div class="muted">${r.failures} blocking difference${r.failures === 1 ? '' : 's'}</div></div>
  <div class="card"><div class="muted">URLs checked</div><div class="big">${r.rows.length}</div></div>
  <div class="card"><div class="muted">Approved differences</div><div class="big">${r.approved.length}</div><div class="muted">${byRule.size} rules</div></div>
</div>

<h2>Scores by area</h2>
<table><tr><th>Area</th><th>Checks</th><th>Passed</th><th>Score</th><th>Weight</th></tr>${cats
    .map(([k, c]) => `<tr><td>${esc(LABEL[k] ?? k)}</td><td>${c.checks}</td><td>${Math.round(c.passed * 10) / 10}</td><td class="${c.score >= 0.98 ? 'ok' : c.score >= 0.9 ? 'warn' : 'bad'}">${Math.round(c.score * 100)}%</td><td>${c.weight}</td></tr>`)
    .join('')}</table>

<h2>Differences to resolve (${r.unapproved.length})</h2>
${r.unapproved.length ? `<div class="scroll"><table><tr><th></th><th>Path</th><th>Kind</th><th>Key</th><th>Old</th><th>New</th></tr>${unapprovedRows}</table></div>${r.unapproved.length > 400 ? `<p class="muted">Showing 400 of ${r.unapproved.length}; all are in result.json.</p>` : ''}` : '<p class="ok">None. Every difference is approved.</p>'}

<h2>Approved differences</h2>
${byRule.size ? `<table><tr><th>Rule</th><th>Count</th><th>Reason</th></tr>${[...byRule].map(([id, v]) => `<tr><td class="mono">${esc(id)}</td><td>${v.n}</td><td>${esc(v.reason)}</td></tr>`).join('')}</table>` : '<p class="muted">No allowlist rules applied.</p>'}
${r.unusedRules.length ? `<p class="muted">Rules that matched nothing: <span class="mono">${esc(r.unusedRules.join(', '))}</span></p>` : ''}
${r.parked.length ? `<h2>Parked for later</h2><table>${r.parked.map((p) => `<tr><td>${esc(p.item)}</td><td class="muted">${esc(p.default)}</td></tr>`).join('')}</table>` : ''}

<h2>Every URL</h2>
<div class="scroll"><table><tr><th>Path</th><th>Type</th><th>Old</th><th>New</th><th>URL</th><th>SEO</th><th>Schema</th><th>Links</th><th>Images</th><th>Content</th><th>Visual</th></tr>${r.rows
    .map(
      (row) =>
        `<tr><td class="mono">${esc(row.path)}${row.finalPath !== row.path ? `<br><span class="muted">→ ${esc(row.finalPath)}</span>` : ''}</td><td>${esc(row.type)}</td><td>${row.oldStatus}</td><td>${row.newStatus}</td>${(['urls', 'seo', 'schema', 'links', 'images', 'content'] as const)
          .map((c) => `<td>${mark[row.categories[c] ?? 'pass']}</td>`)
          .join('')}<td>${row.visual == null ? '' : `${row.visual}%`}</td></tr>`,
    )
    .join('')}</table></div>
${visualRows}`;
  return shell(`Migration report — ${new URL(r.production).host}`, body);
}
