// The audit as a designed, self-contained HTML page (no external assets), so
// it can be opened locally, emailed or attached as-is. Same data as
// audit-md.ts; this is the version an owner or agency client reads.
// Monochrome like the Atria site; colour only for status, always with an icon and a word.
import type { Audit } from '../manifest.ts';
import { esc } from './html.ts';

const EFFORT: Record<string, [number, string]> = { none: [0, 'none'], S: [1, 'small'], M: [2, 'medium'], L: [3, 'large'], XL: [4, 'out of scope'] };
const STATUS: Record<string, [string, string, string]> = {
  ready: ['good', '✓', 'Ready'],
  needed: ['todo', '○', 'Needed'],
  decide: ['warn', '?', 'Your call'],
  optional: ['muted', '–', 'Optional'],
  parked: ['muted', '–', 'Parked'],
};
const FIT = {
  M1: { title: 'Ready to migrate now', body: 'A business or brochure site: pages, forms, search and SEO move today.' },
  M2: { title: 'Content site', body: 'Pages and entries migrate now as files in your repository. Editing them in a CMS (EmDash) arrives with M2.' },
  M3: { title: 'Online store', body: 'Store migration arrives with M3. Pages can move earlier; the shop stays on WordPress until then.' },
  refer: { title: 'Application, not a migration', body: 'Logins, memberships or bookings make this a rebuild. Human-assisted only.' },
} as const;
const STAGES = [
  { id: 'M1', label: 'M1', title: 'Pages & brochure sites', note: 'Available now' },
  { id: 'M2', label: 'M2', title: 'Content sites + CMS', note: 'EmDash, next' },
  { id: 'M3', label: 'M3', title: 'Online stores', note: 'WooCommerce, waitlist' },
];
const CATEGORY: Record<string, string> = { builder: 'Page builder', forms: 'Forms', newsletter: 'Newsletter', popups: 'Popups', seo: 'SEO', analytics: 'Analytics', search: 'Search', commerce: 'Store', membership: 'Members', multilingual: 'Languages', embeds: 'Embeds', chat: 'Chat', booking: 'Booking', maps: 'Maps', media: 'Media', performance: 'Performance', security: 'Security', comments: 'Comments' };

const n = (v: number) => v.toLocaleString('en-US');
const effortMeter = (e: string) => {
  const [k, label] = EFFORT[e] ?? [0, e];
  return `<span class="effort" title="Effort: ${esc(label)}"><span class="dots">${[1, 2, 3, 4].map((i) => `<i class="${i <= k ? 'on' : ''}"></i>`).join('')}</span>${esc(label)}</span>`;
};

// showEstimate: false for public samples (pricing is not published).
export function auditPage(a: Audit, opts: { showEstimate?: boolean } = {}): string {
  const host = a.host as Record<string, any>;
  const seo = a.seo as Record<string, any>;
  const site = new URL(a.origin).host;
  const date = new Date(a.auditedAt);
  const dateLabel = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  // ---- numbers ----
  const types = Object.entries(a.counts).filter(([t]) => t !== 'media').sort((x, y) => y[1] - x[1]);
  const media = a.counts.media ?? 0;
  const urls = types.reduce((s, [, v]) => s + v, 0);
  const maxType = Math.max(1, ...types.map(([, v]) => v));
  const needed = a.readiness.filter((r) => r.status === 'needed' || r.status === 'decide').length;
  const blockers = a.features.filter((f) => f.blocker);
  const fit = FIT[a.milestone as keyof typeof FIT] ?? FIT.M1;
  const stageIndex = STAGES.findIndex((s) => s.id === a.milestone);
  const alt = typeof seo.imageAltCoverage === 'number' ? seo.imageAltCoverage : null;

  // ---- sections ----
  const contentChart = `
  <div class="bars" role="table" aria-label="URLs by content type">
    ${types
      .map(
        ([t, v]) => `<div class="bar-row" role="row" data-tip="${esc(t)}: ${n(v)} URL${v === 1 ? '' : 's'} · ${Math.round((v / urls) * 100)}% of pages">
      <span class="bar-label" role="cell">${esc(t)}</span>
      <span class="bar-track" role="cell"><span class="bar" style="--w:${Math.max(0.6, (v / maxType) * 100)}%"></span><span class="bar-value">${n(v)}</span></span>
    </div>`,
      )
      .join('')}
  </div>
  <p class="note">${media ? `Plus ${n(media)} media files (images, PDFs), carried over at their old addresses.` : ''} Sitemaps: ${a.sitemaps.length ? a.sitemaps.map((s) => `<code>${esc(s.replace(a.origin, '') || s)}</code>`).join(' ') : 'none found'}.</p>`;

  const fitTrack = `
  <div class="track">
    ${STAGES.map(
      (s, i) => `<div class="stage ${i === stageIndex ? 'active' : i < stageIndex ? 'past' : ''}">
      <span class="stage-k">${s.label}</span><span class="stage-t">${esc(s.title)}</span><span class="stage-n">${esc(s.note)}</span>
      ${i === stageIndex ? '<span class="stage-you">This site</span>' : ''}
    </div>`,
    ).join('')}
  </div>
  <p class="lede-sm"><strong>${esc(fit.title)}.</strong> ${esc(fit.body)}</p>`;

  const groups = new Map<string, typeof a.features>();
  for (const f of a.features) groups.set(f.category, [...(groups.get(f.category) ?? []), f]);
  const featureCards = [...groups]
    .sort((x, y) => Number(y[1].some((f) => f.blocker)) - Number(x[1].some((f) => f.blocker)) || x[0].localeCompare(y[0]))
    .flatMap(([cat, list]) =>
      list.map(
        (f) => `<article class="feature${f.blocker ? ' blocker' : ''}">
      <header><span class="eyebrow">${esc(CATEGORY[cat] ?? cat)}</span>${f.blocker ? '<span class="status crit"><b>!</b>Blocks M1</span>' : ''}</header>
      <h3>${esc(f.name)}</h3>
      <p>${esc(f.becomes)}</p>
      <footer>${effortMeter(f.effort)}${f.skill && f.skill !== 'none' ? `<code>${esc(f.skill)}</code>` : ''}</footer>
    </article>`,
      ),
    )
    .join('');

  const seoIssues = new Map<string, string[]>();
  for (const i of (seo.issues ?? []) as { page: string; issue: string }[]) {
    const key = i.issue.replace(/\d+ characters/, 'too long').replace(/^\d+ H1 headings$/, 'More than one H1');
    seoIssues.set(key, [...(seoIssues.get(key) ?? []), i.page]);
  }
  const risks = [
    ...a.findings.filter((f) => f.severity !== 'info').map((f) => ({ level: f.severity === 'block' || f.severity === 'high' ? 'crit' : 'warn', area: f.area, text: f.message })),
    ...a.findings.filter((f) => f.severity === 'info').map((f) => ({ level: 'muted', area: f.area, text: f.message })),
  ];

  const urlFacts: [string, string, boolean][] = [
    ['HTTPS', host.httpsRedirect === true ? 'Redirects to https' : host.httpsRedirect === false ? 'No https redirect' : 'Unknown', host.httpsRedirect === false],
    ['www', String(host.wwwBehaviour ?? 'Unknown'), false],
    ['Trailing slash', String(host.trailingSlash ?? 'Unknown').replace(/-/g, ' '), false],
    ['Unknown URLs', host.notFound ? `Return ${host.notFound.status}${host.notFound.soft404 ? ' (soft 404)' : ''}` : 'Unknown', Boolean(host.notFound?.soft404)],
    ['Hosting', String(host.hosting ?? host.server ?? 'Unknown'), false],
    ['DNS', `${host.dnsProvider ?? 'Unknown'}${host.onCloudflare ? ' · already on Cloudflare' : ''}`, false],
  ];

  const platform: [string, string][] = [
    ['WordPress', a.tech.wordpress ? `Yes${a.tech.version ? ` ${a.tech.version}` : ''}` : 'Not detected'],
    ['Theme', `${a.tech.theme ?? 'Unknown'} (${a.themeType} theme)`],
    ['Builder', a.tech.builders.join(', ') || 'None'],
    ['Extraction', a.extractPlaybook],
    ['SEO plugin', a.tech.seoPlugin ?? 'None'],
    ['Analytics', a.tech.analytics.join(', ') || 'None'],
  ];

  const readiness = a.readiness
    .map((r) => {
      const [cls, icon, word] = STATUS[r.status] ?? ['muted', '·', r.status];
      return `<li class="check">
      <span class="status ${cls}"><b>${icon}</b>${word}</span>
      <div><h3>${esc(r.label)}</h3><p>${esc(r.ask)}</p>${r.detected ? `<p class="found">Found: ${esc(r.detected)}</p>` : ''}</div>
      <p class="why">${esc(r.why)}</p>
    </li>`;
    })
    .join('');

  const plan = a.plan
    .filter((s) => s.applies)
    .map(
      (s, i) => `<li class="step">
      <span class="step-n">${String(i + 1).padStart(2, '0')}</span>
      <div class="step-body">
        <div class="step-head"><h3>${esc(s.title)}</h3><code class="cmd">${esc(s.skill)}</code></div>
        <p>${esc(s.does)}</p>
        ${s.choice ? `<p class="choice">You choose: ${s.choice.map((c) => `<span class="chip">${esc(c)}</span>`).join('<span class="or">or</span>')}</p>` : ''}
        <div class="step-meta">${effortMeter(s.effort)}${s.needs.length ? `<span class="needs">Needs ${s.needs.map((x) => `<span class="chip">${esc(x.replace(/-/g, ' '))}</span>`).join('')}</span>` : ''}</div>
      </div>
    </li>`,
    )
    .join('');

  const body = `
<header class="top">
  <div class="brand"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="currentColor"/><circle cx="17" cy="17" r="4.5" fill="currentColor"/><circle cx="17" cy="7" r="2.5" fill="currentColor"/><circle cx="7" cy="17" r="2.5" fill="currentColor"/></svg>Atria</div>
  <div class="top-meta">Migration audit · ${esc(dateLabel)}</div>
</header>

<section class="hero">
  <div>
    <p class="eyebrow">Migration audit</p>
    <h1>${esc(site)}</h1>
    <p class="lede">${esc(fit.title)}. ${a.complexity.level === 'refer' ? '' : `Complexity is <strong>${esc(a.complexity.level)}</strong>${a.complexity.reasons.length ? `: ${esc(a.complexity.reasons.join('; '))}` : ''}.`}</p>
    <p class="read-only"><span class="pulse"></span>Read-only. We read ${a.sample.length} sample pages; nothing on your site changed.</p>
  </div>
  <div class="hero-figure">
    <span class="label">Pages to carry over</span>
    <span class="figure">${n(urls)}</span>
    <span class="sub">${media ? `+ ${n(media)} media files` : 'URLs found in the sitemaps'}</span>
  </div>
</section>

<section class="tiles">
  <div class="tile"><span class="label">Features to rebuild</span><span class="value">${a.features.length}</span><span class="sub">${blockers.length ? `${blockers.length} blocking` : 'none blocking'}</span></div>
  <div class="tile"><span class="label">Needed from you</span><span class="value">${needed}</span><span class="sub">of ${a.readiness.length} checklist items</span></div>
  ${
    opts.showEstimate === false
      ? `<div class="tile"><span class="label">Pages read</span><span class="value">${a.sample.length}</span><span class="sub">a sample, read-only</span></div>`
      : `<div class="tile"><span class="label">Estimate</span><span class="value">${a.estimate.priceHigh ? `$${n(a.estimate.priceLow / 1000)}–${n(a.estimate.priceHigh / 1000)}k` : 'On call'}</span><span class="sub">${a.estimate.hoursLow}–${a.estimate.hoursHigh} hours · ${esc(a.estimate.tier)}</span></div>`
  }
  <div class="tile"><span class="label">Page weight today</span><span class="value">${seo.avgHtmlKb ?? '–'}<small> KB</small></span><span class="sub">${seo.avgScripts ?? '–'} scripts · ${seo.avgStylesheets ?? '–'} stylesheets per page</span></div>
</section>

<section class="block">
  <div class="block-head"><p class="eyebrow">01 · Fit</p><h2>Where this site fits</h2></div>
  ${fitTrack}
</section>

<section class="block">
  <div class="block-head"><p class="eyebrow">02 · Content</p><h2>What is there</h2></div>
  <div class="split">
    <div class="panel">${contentChart}</div>
    <div class="panel">
      <h3 class="panel-title">Built with</h3>
      <dl class="facts">${platform.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    </div>
  </div>
</section>

<section class="block">
  <div class="block-head"><p class="eyebrow">03 · Features</p><h2>What each feature becomes</h2><p class="block-sub">Found on the sampled pages, and how it works on Astro and Cloudflare.</p></div>
  <div class="features">${featureCards || '<p class="note">No plugins or features that need rebuilding.</p>'}</div>
</section>

<section class="block">
  <div class="block-head"><p class="eyebrow">04 · Risk</p><h2>What is missing or at risk</h2></div>
  <div class="split">
    <div class="panel">
      <h3 class="panel-title">Search health on ${seo.pagesChecked ?? a.sample.length} sampled pages</h3>
      ${
        alt !== null
          ? `<div class="meter-row"><span>Images with alt text</span><strong>${alt}%</strong></div><div class="meter ${alt >= 90 ? 'good' : alt >= 70 ? 'warn' : 'crit'}" role="img" aria-label="${alt}% of images have alt text"><span style="width:${alt}%"></span></div>`
          : ''
      }
      <ul class="issues">${[...seoIssues].map(([issue, pages]) => `<li><span>${esc(issue)}</span><span class="pages">${pages.map((p) => `<code>${esc(p)}</code>`).join(' ')}</span></li>`).join('') || '<li><span>No title, description or heading issues found.</span></li>'}</ul>
      ${(seo.schemaTypes ?? []).length ? `<p class="note">Structured data: ${(seo.schemaTypes as string[]).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</p>` : ''}
    </div>
    <div class="panel">
      <h3 class="panel-title">URL behaviour, frozen and kept</h3>
      <dl class="facts">${urlFacts.map(([k, v, bad]) => `<div><dt>${esc(k)}</dt><dd${bad ? ' class="bad"' : ''}>${esc(v)}</dd></div>`).join('')}</dl>
    </div>
  </div>
  ${risks.length ? `<ul class="risks">${risks.map((r) => `<li><span class="status ${r.level === 'crit' ? 'crit' : r.level === 'warn' ? 'warn' : 'muted'}"><b>${r.level === 'muted' ? 'i' : '!'}</b>${esc(r.area)}</span><p>${esc(r.text)}</p></li>`).join('')}</ul>` : ''}
</section>

<section class="block">
  <div class="block-head"><p class="eyebrow">05 · Readiness</p><h2>What you need before migrating</h2><p class="block-sub">Anything you don't have yet can be parked; it stays visible in every later report.</p></div>
  <ul class="checks">${readiness}</ul>
</section>

<section class="block">
  <div class="block-head"><p class="eyebrow">06 · Plan</p><h2>What the migration looks like</h2><p class="block-sub">One step at a time in Claude Code. Each step shows its result and asks before the next.</p></div>
  <ol class="steps">${plan}</ol>
</section>

<section class="block next">
  <div class="choice-card">
    <p class="eyebrow">Option A</p><h3>Stop here</h3><p>Keep this report. Nothing on your site has changed, and nothing is stored anywhere else.</p>
  </div>
  <div class="choice-card ink">
    <p class="eyebrow">Option B</p><h3>Continue step by step</h3><p>Start with the checklist. Every later step asks before it runs.</p>
    <code class="pill">/atria:readiness ${esc(site)}</code>
  </div>
</section>

<details class="block appendix">
  <summary>Sampled pages (${a.sample.length})</summary>
  <table><thead><tr><th>Page</th><th>Type</th><th>Status</th><th>Built with</th></tr></thead><tbody>
  ${a.sample.map((s) => `<tr><td><code>${esc(s.path)}</code></td><td>${esc(s.type)}</td><td class="num">${s.status}</td><td>${esc(s.builders.join(', ') || (a.themeType === 'block' ? 'block theme' : 'theme template'))}</td></tr>`).join('')}
  </tbody></table>
</details>

<footer class="foot"><span>Atria · audited ${esc(a.auditedAt.slice(0, 16).replace('T', ' '))} UTC</span><span>${esc(a.origin)}</span></footer>
<div class="tip" role="tooltip" hidden></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Audit · ${esc(site)}</title>
<style>${CSS}</style></head><body><main>${body}</main>
<script>${JS}</script></body></html>`;
}

const CSS = `
:root{--bg:#f8f8f7;--surface:#fff;--ink:#191919;--ink-2:rgb(25 25 25/.72);--muted:rgb(25 25 25/.52);--line:rgb(0 0 0/.08);--line-2:rgb(0 0 0/.14);--track:#efefed;--bar:#191919;
--good:#0ca30c;--warn:#fab219;--crit:#d03b3b;--radius:16px;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111110;--surface:#1a1a19;--ink:#ededec;--ink-2:rgb(237 237 236/.74);--muted:rgb(237 237 236/.52);--line:rgb(255 255 255/.08);--line-2:rgb(255 255 255/.16);--track:#262624;--bar:#e6e6e4;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 ui-sans-serif,-apple-system,"SF Pro Text","Inter","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:1120px;margin:0 auto;padding:0 24px 72px}
code{font:12.5px/1.4 ui-monospace,"SF Mono",Menlo,monospace}
h1,h2,h3{margin:0;font-weight:600}
.eyebrow{margin:0 0 10px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:500}
.top{display:flex;justify-content:space-between;align-items:center;padding:22px 0;border-bottom:1px solid var(--line)}
.brand{display:flex;gap:8px;align-items:center;font-weight:600;letter-spacing:-.01em}
.top-meta{color:var(--muted);font-size:13px}
.hero{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:48px;align-items:end;padding:72px 0 40px}
.hero h1{font-size:clamp(40px,7vw,68px);line-height:1;letter-spacing:-.045em;word-break:break-word}
.lede{font-size:19px;line-height:1.5;color:var(--ink-2);max-width:620px;margin:20px 0 0}
.lede strong{color:var(--ink)}
.read-only{display:inline-flex;align-items:center;gap:10px;margin:22px 0 0;font-size:13px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:6px 14px 6px 12px;background:var(--surface)}
.pulse{width:7px;height:7px;border-radius:50%;background:var(--good);box-shadow:0 0 0 0 rgb(12 163 12/.4);animation:pulse 2.4s infinite}
@keyframes pulse{70%{box-shadow:0 0 0 7px rgb(12 163 12/0)}100%{box-shadow:0 0 0 0 rgb(12 163 12/0)}}
.hero-figure{display:flex;flex-direction:column;align-items:flex-end;text-align:right}
.hero-figure .figure{font-size:88px;line-height:1;font-weight:600;letter-spacing:-.05em}
.label{font-size:13px;color:var(--muted)}.sub{font-size:13px;color:var(--muted)}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
.tile{background:var(--surface);padding:22px 22px 20px;display:flex;flex-direction:column;gap:4px}
.tile .value{font-size:30px;font-weight:600;letter-spacing:-.03em;line-height:1.15}
.tile small{font-size:15px;color:var(--muted);font-weight:500}
.block{padding:72px 0 0}
.block-head{margin-bottom:24px}.block-head h2{font-size:30px;letter-spacing:-.03em;line-height:1.15}
.block-sub{margin:8px 0 0;color:var(--muted);max-width:640px}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:24px}
.panel-title{font-size:14px;font-weight:600;margin-bottom:16px}
.split{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px}
.track{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
.stage{position:relative;background:var(--surface);padding:22px;display:flex;flex-direction:column;gap:2px;min-height:132px}
.stage-k{font:600 13px ui-monospace,"SF Mono",Menlo,monospace;color:var(--muted);margin-bottom:auto}
.stage-t{font-weight:600;font-size:17px;letter-spacing:-.01em;margin-top:28px}
.stage-n{font-size:13px;color:var(--muted)}
.stage.active{background:var(--ink);color:var(--surface)}
.stage.active .stage-k,.stage.active .stage-n{color:color-mix(in srgb,var(--surface) 64%,transparent)}
.stage-you{position:absolute;top:18px;right:18px;font-size:12px;border:1px solid color-mix(in srgb,var(--surface) 30%,transparent);border-radius:999px;padding:2px 10px}
.lede-sm{margin:16px 0 0;color:var(--ink-2);max-width:720px}
.bars{display:flex;flex-direction:column;gap:6px}
.bar-row{display:grid;grid-template-columns:120px minmax(0,1fr);gap:16px;align-items:center;padding:4px 0;border-radius:8px;cursor:default}
.bar-label{font-size:14px;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar-track{display:flex;align-items:center;gap:10px;min-width:0}
.bar{display:block;height:20px;width:var(--w);background:var(--bar);border-radius:0 4px 4px 0;transition:opacity .15s}
.bar-value{font-size:13px;color:var(--ink);font-variant-numeric:tabular-nums}
.bars:hover .bar{opacity:.35}.bars .bar-row:hover .bar{opacity:1}
.note{margin:18px 0 0;color:var(--muted);font-size:13px;line-height:1.8}
.note code{color:var(--ink-2);background:var(--track);border-radius:6px;padding:1px 6px}
.facts{margin:0;display:flex;flex-direction:column}
.facts div{display:grid;grid-template-columns:116px minmax(0,1fr);gap:12px;padding:10px 0;border-top:1px solid var(--line)}
.facts div:first-child{border-top:0;padding-top:0}
.facts dt{color:var(--muted);font-size:13px}.facts dd{margin:0;font-size:14px}
.facts dd.bad{color:var(--crit)}
.features{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.feature{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:20px;display:flex;flex-direction:column;gap:8px;transition:border-color .15s,transform .15s}
.feature:hover{border-color:var(--line-2);transform:translateY(-1px)}
.feature header{display:flex;justify-content:space-between;align-items:center}
.feature .eyebrow{margin:0}
.feature h3{font-size:16px;letter-spacing:-.01em}
.feature p{margin:0;color:var(--ink-2);font-size:14px;line-height:1.55;flex:1}
.feature footer{display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:12px;margin-top:4px;border-top:1px solid var(--line)}
.feature footer code{color:var(--muted);font-size:11.5px;text-align:right}
.feature.blocker{border-color:color-mix(in srgb,var(--crit) 45%,transparent)}
.effort{display:inline-flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);white-space:nowrap}
.dots{display:inline-flex;gap:3px}.dots i{width:6px;height:6px;border-radius:50%;background:var(--track);border:1px solid var(--line-2)}
.dots i.on{background:var(--ink);border-color:var(--ink)}
.status{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;white-space:nowrap;color:var(--ink-2)}
.status b{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;font-size:11px;color:#fff;background:var(--muted)}
.status.good b{background:var(--good)}.status.warn b{background:var(--warn);color:#191919}.status.crit b{background:var(--crit)}
.status.todo b{background:transparent;border:1.5px solid var(--ink-2);color:transparent}
.meter-row{display:flex;justify-content:space-between;font-size:14px;margin-bottom:8px}
.meter{height:8px;border-radius:4px;background:var(--track);overflow:hidden;margin-bottom:20px}
.meter span{display:block;height:100%;border-radius:0 4px 4px 0;background:var(--ink)}
.meter.warn span{background:var(--warn)}.meter.crit span{background:var(--crit)}
.issues{list-style:none;margin:0;padding:0}
.issues li{display:flex;flex-direction:column;gap:4px;padding:10px 0;border-top:1px solid var(--line);font-size:14px}
.pages{display:flex;flex-wrap:wrap;gap:6px}.pages code{color:var(--muted);font-size:12px}
.chip{display:inline-block;font-size:12px;padding:2px 9px;margin:2px 4px 2px 0;border:1px solid var(--line-2);border-radius:999px;color:var(--ink-2);background:var(--surface)}
.risks{list-style:none;margin:16px 0 0;padding:0;display:grid;gap:8px}
.risks li{display:grid;grid-template-columns:140px minmax(0,1fr);gap:16px;align-items:start;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 18px}
.risks p{margin:0;font-size:14px;color:var(--ink-2)}
.risks .status{text-transform:capitalize}
.checks{list-style:none;margin:0;padding:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius)}
.check{display:grid;grid-template-columns:120px minmax(0,1.1fr) minmax(0,1fr);gap:24px;padding:18px 24px;border-top:1px solid var(--line);align-items:start}
.check:first-child{border-top:0}
.check h3{font-size:15px}.check p{margin:4px 0 0;font-size:14px;color:var(--ink-2)}
.check .why{margin:0;color:var(--muted);font-size:13px}
.check .found{color:var(--muted);font-size:12.5px}
.steps{list-style:none;margin:0;padding:0;position:relative}
.steps:before{content:"";position:absolute;left:19px;top:20px;bottom:20px;width:1px;background:var(--line-2)}
.step{position:relative;display:grid;grid-template-columns:40px minmax(0,1fr);gap:20px;padding:0 0 16px}
.step-n{position:relative;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;background:var(--surface);border:1px solid var(--line-2);font:600 12px ui-monospace,"SF Mono",Menlo,monospace}
.step-body{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:18px 22px}
.step-head{display:flex;justify-content:space-between;gap:16px;align-items:center;flex-wrap:wrap}
.step h3{font-size:16px;letter-spacing:-.01em}
.step p{margin:6px 0 0;color:var(--ink-2);font-size:14px}
.cmd{background:var(--track);border-radius:999px;padding:3px 10px;color:var(--ink)}
.step-meta{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin-top:12px}
.needs{font-size:12px;color:var(--muted)}.needs .chip{margin-left:4px}
.choice .or{color:var(--muted);font-size:12px;margin:0 6px 0 2px}
.next{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.choice-card{border:1px solid var(--line);background:var(--surface);border-radius:var(--radius);padding:28px;display:flex;flex-direction:column;gap:8px}
.choice-card h3{font-size:22px;letter-spacing:-.02em}.choice-card p{margin:0;color:var(--ink-2)}
.choice-card.ink{background:var(--ink);color:var(--surface);border-color:var(--ink)}
.choice-card.ink p,.choice-card.ink .eyebrow{color:color-mix(in srgb,var(--surface) 68%,transparent)}
.pill{align-self:flex-start;margin-top:12px;background:var(--surface);color:var(--ink);border-radius:999px;padding:9px 16px;font-size:13px}
.appendix summary{cursor:pointer;font-weight:600;font-size:15px;list-style:none}
.appendix summary:before{content:"+";display:inline-block;width:18px;color:var(--muted)}
.appendix[open] summary:before{content:"–"}
table{width:100%;border-collapse:collapse;margin-top:16px;background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden;font-size:14px}
th,td{text-align:left;padding:10px 16px;border-top:1px solid var(--line)}th{color:var(--muted);font-weight:500;font-size:13px;border-top:0}
td.num{font-variant-numeric:tabular-nums}
.foot{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-top:72px;padding-top:20px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}
.tip{position:fixed;pointer-events:none;background:var(--ink);color:var(--surface);font-size:12.5px;padding:6px 10px;border-radius:8px;white-space:nowrap;z-index:10;transform:translate(-50%,calc(-100% - 10px))}
@media (max-width:860px){.hero{grid-template-columns:1fr;padding-top:48px;gap:32px}.hero-figure{align-items:flex-start;text-align:left}
.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.split,.next{grid-template-columns:1fr}.check{grid-template-columns:1fr;gap:8px}.check .why{display:none}
.risks li{grid-template-columns:1fr;gap:6px}.block{padding-top:56px}}
@media (max-width:560px){main{padding:0 16px 56px}.track{grid-template-columns:1fr}.stage{min-height:0}.stage-t{margin-top:8px}
.hero-figure .figure{font-size:64px}.bar-row{grid-template-columns:92px minmax(0,1fr);gap:10px}.tile{padding:16px}.tile .value{font-size:24px}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media print{body{background:#fff}.block{break-inside:avoid;padding-top:40px}.appendix{display:block}.tip,.pulse{display:none}}
`;

// Hover tooltips for the chart rows (the values are also printed, so nothing depends on hover).
const JS = `
(()=>{const tip=document.querySelector('.tip');if(!tip)return;
document.querySelectorAll('[data-tip]').forEach(el=>{
el.addEventListener('mousemove',e=>{tip.textContent=el.dataset.tip;tip.hidden=false;tip.style.left=e.clientX+'px';tip.style.top=e.clientY+'px'});
el.addEventListener('mouseleave',()=>{tip.hidden=true})})})();`;
