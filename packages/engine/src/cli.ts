#!/usr/bin/env node
// atria <command> <url> [options]
//
//   audit     inventory the site and score how it can be migrated
//   readiness record the owner's checklist answers in the manifest; show what is parked
//   extract   pull content, media, menus and forms into the manifest
//   baseline  freeze SEO fields and screenshots of every URL (before changes)
//   deploy    preflight checks and steps for a staging deploy
//   verify    compare a candidate site against the baseline and score it
//   run       audit + extract + baseline
import { writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { runAudit } from './audit/index.ts';
import { markdownHtml } from './report/html.ts';
import { auditMarkdown } from './report/audit-md.ts';
import { auditPage } from './report/audit-html.ts';
import { originOf } from './urls.ts';
import { loadManifest, saveManifest, workspaceFor } from './workspace.ts';
import { get, guardRobots, setConcurrency } from './http.ts';
import { robotsAllows, robotsRules } from './robots.ts';
import { blockingFor, parkedMarkdown, readinessMarkdown, syncReadiness, type ReadinessSync, type Step } from './readiness/index.ts';

const [, , command, target, ...rest] = process.argv;
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? (rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : 'true') : undefined;
};
const quiet = process.argv.includes('--json') || process.argv.includes('--md');
const log = (s: string) => (quiet ? console.error : console.log)(`· ${s}`);

function usage(code = 1): never {
  console.log(`Usage: atria <command> <url> [options]

  audit <url> [--md|--json]           sample-based audit: features, readiness, plan → reports/audit.{md,html,json}
  readiness <url> [--md]              sync readiness.json answers into the manifest → reports/readiness.{md,html}
  extract <url> [--limit n | --only /a/,/b/] [--wxr export.xml] [--md]
                                      content, layout outline, media, menus, forms → manifest
  seo <url> [--limit n | --only /a/,/b/] [--redirects plugin.csv] [--gsc pages.csv] [--screenshots] [--md]
                                      freeze the search footprint and plan redirects/issues
  look <url> [--mode faithful|refresh] [--only /a/,/b/ | --pages n] [--md]
                                      read the live design, plan components, write tokens
  look-compare <url> --candidate <new-site-url> [--only /a/]
                                      screenshot rebuilt sections next to the originals
  features <url> [--md]               plan forms, popups, search, analytics/consent (reads features-decisions.json)
  seo-decide <url>                    turn "fix" decisions (seo-decisions.json) into verification allowlist rules
  deploy <url> [--site <dir>] [--offline] [--md|--json]
                                      preflight for a Cloudflare staging deploy (creates nothing)
  launch <url> [--md]                 step-by-step go-live guide for the owner (changes nothing)
  baseline <url> [--no-screenshots]   freeze per-URL SEO fields and screenshots
  verify <url> --candidate <url>      compare candidate site with the baseline
          [--allowlist <file>] [--tier refresh|lift] [--staging] [--no-screenshots] [--md]
  build <url> [--out <dir>] [--no-uploads] [--reset-template]
                                      generate the Astro site (keeps refined components)
  run <url>                           audit + extract + baseline
  --version                           print the CLI version

Options: --concurrency <n> (default 4). Workspace: $ATRIA_HOME or ./.atria
         --ignore-robots   read a site whose robots.txt blocks crawlers; only for the owner's
                           own site (recorded in the manifest so later steps don't ask again)`);
  process.exit(code);
}

// Set by the npm package build (packages/cli/scripts/bundle.mjs); a source checkout reports "source".
declare const __ATRIA_VERSION__: string | undefined;
if (command === '--version' || command === '-v') {
  console.log(typeof __ATRIA_VERSION__ === 'string' ? __ATRIA_VERSION__ : 'source');
  process.exit(0);
}
if (!command || command === '--help' || command === 'help') usage(0);
if (!target) usage();
if (flag('concurrency')) setConcurrency(Number(flag('concurrency')));

const origin = originOf(target);
const ws = workspaceFor(origin);
const manifest = await loadManifest(ws, origin);

// Readiness answers travel with the manifest: every command re-syncs them so
// parked items show in its report.
let readinessSync: ReadinessSync | null = null;
async function refreshReadiness() {
  readinessSync = await syncReadiness(ws, manifest);
  if (readinessSync) await saveManifest(ws, manifest);
  for (const w of readinessSync?.warnings ?? []) console.error(`  [readiness] ${w}`);
}

/** Report Markdown plus the "Parked for later" section for this step. */
function withParked(md: string, step: Step) {
  const section = parkedMarkdown(manifest, step);
  return section ? `${md.trimEnd()}\n\n${section}` : md;
}
function warnBlocking(step: Step) {
  for (const label of blockingFor(manifest, step)) console.error(`  [parked] ${label} is needed before /atria:${step} can finish`);
}

// Honour the site's robots.txt for every request to the site being migrated.
async function respectRobots() {
  if (flag('ignore-robots')) {
    manifest.crawl = { ignoreRobots: true, at: new Date().toISOString() };
    await saveManifest(ws, manifest);
  }
  if (manifest.crawl?.ignoreRobots) {
    log('robots.txt not applied: the owner confirmed this is their own site (--ignore-robots)');
    return guardRobots(null);
  }
  const res = await get(new URL(origin).origin + '/robots.txt', { accept: 'text/plain' });
  if (res.status !== 200) return guardRobots(null);
  const rules = robotsRules(res.body);
  const home = new URL(origin).pathname.replace(/\/$/, '') + '/';
  if (!robotsAllows(rules, home))
    throw new Error(
      `robots.txt on ${new URL(res.url).origin} asks crawlers${rules.group === 'AtriaBot' ? ' (AtriaBot by name)' : ''} not to read ${home}. Atria respects that. If this is your own site and it is hidden on purpose (for example "Discourage search engines" is on), re-run with --ignore-robots.`,
    );
  guardRobots(new URL(res.url).origin, rules);
  if (rules.disallow.length) log(`robots.txt: ${rules.disallow.length} disallowed path rule${rules.disallow.length === 1 ? '' : 's'} respected`);
}

async function doAudit() {
  const audit = await runAudit(target, log);
  manifest.audit = audit;
  manifest.origin = audit.origin;
  await saveManifest(ws, manifest);
  await refreshReadiness();
  await mkdir(ws.reportsDir, { recursive: true });
  const md = auditMarkdown(audit);
  await writeFile(join(ws.reportsDir, 'audit.md'), md);
  await writeFile(join(ws.reportsDir, 'audit.html'), auditPage(audit));
  await writeFile(join(ws.reportsDir, 'audit.json'), JSON.stringify(audit, null, 2));
  if (flag('md')) return void process.stdout.write(md);
  if (flag('json')) return void process.stdout.write(JSON.stringify(audit, null, 2));
  console.log(`\nAudit: ${audit.inventory.length} URLs (${audit.sample.length} sampled), complexity ${audit.complexity.level}, fit ${audit.milestone}, playbook ${audit.extractPlaybook}`);
  console.log(`Readiness: ${audit.readiness.filter((r) => r.status === 'needed').length} needed, ${audit.readiness.filter((r) => r.status === 'decide').length} decisions, ${audit.readiness.filter((r) => r.status === 'ready').length} ready`);
  console.log(`Report: ${join(ws.reportsDir, 'audit.md')} (+ .html, .json)`);
}

async function doReadiness() {
  if (!manifest.audit) throw new Error(`No audit for ${origin}. Run: atria audit ${origin}`);
  const sync = readinessSync!;
  const md = readinessMarkdown(manifest, sync);
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'readiness.md'), md);
  await writeFile(join(ws.reportsDir, 'readiness.html'), markdownHtml(`Readiness — ${new URL(manifest.origin).host}`, md));
  // A secret in the answers is refused outright: the owner must remove it.
  if (sync.secrets.length) process.exitCode = 1;
  if (flag('md')) return void process.stdout.write(md);
  const count = (...s: string[]) => sync.rows.filter((r) => s.includes(r.status)).length;
  console.log(`Readiness: ${count('provided', 'decided', 'not-needed')} answered · ${manifest.parked.length} parked · ${count('open')} not answered · ${count('ready', 'optional')} ready or optional`);
  for (const p of manifest.parked) console.log(`  [parked] ${p.item}: ${p.default}`);
  console.log(`Recorded in ${ws.manifestFile}\nReport: ${join(ws.reportsDir, 'readiness.md')} (+ .html)`);
}

async function doExtract() {
  const { runExtract } = await import('./extract/index.ts');
  if (!manifest.audit) await doAudit();
  const only = flag('only')?.split(',').map((x) => x.trim()).filter(Boolean);
  const limit = flag('limit') ? Number(flag('limit')) : undefined;
  manifest.extraction = await runExtract(manifest.audit!, ws, log, { only, limit, wxr: flag('wxr') });
  await saveManifest(ws, manifest);
  const e = manifest.extraction;
  const { extractMarkdown } = await import('./report/extract-md.ts');
  const md = withParked(extractMarkdown(manifest.origin, e), 'extract');
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'extract.md'), md);
  await writeFile(join(ws.reportsDir, 'extract.html'), markdownHtml(`Extraction — ${new URL(manifest.origin).host}`, md));
  if (flag('md')) return void process.stdout.write(md);
  console.log(`\nExtracted ${e.entries.length}${e.entries.length < e.scope.total ? ` of ${e.scope.total}` : ''} entries (${e.method}), ${e.media.length} media, ${e.forms.length} forms, ${Object.keys(e.menus).length} menus`);
  for (const w of e.warnings) console.log(`  [warn] ${w}`);
  warnBlocking('extract');
  console.log(`Report: ${join(ws.reportsDir, 'extract.md')} (+ .html)`);
}

async function doBaseline() {
  const { runBaseline } = await import('./baseline/index.ts');
  if (!manifest.audit) await doAudit();
  const summary = await runBaseline(manifest.audit!, ws, { screenshots: flag("no-screenshots") === undefined, log, manifest });
  console.log(`\nBaseline: ${summary.pages} pages, ${summary.screenshots} screenshots → ${ws.baselineDir}`);
}

async function doBuild() {
  const { runBuild } = await import('./build/index.ts');
  const r = await runBuild(ws, manifest, { out: flag('out'), downloadUploads: flag('no-uploads') === undefined, resetTemplate: flag('reset-template') !== undefined, log });
  console.log(`\nBuilt ${r.routes} routes, ${r.redirects} redirects, ${r.uploads} uploads → ${r.out}`);
  if (r.uncovered) console.log(`  [warn] ${r.uncovered} live URLs have no route yet`);
  console.log(`Next: cd ${r.out} && pnpm install && pnpm build && pnpm preview, then atria verify ${origin} --candidate http://localhost:8787`);
}

async function doSeo() {
  const { runBaseline } = await import('./baseline/index.ts');
  const { buildSeoPlan } = await import('./seo/plan.ts');
  const { seoMarkdown } = await import('./report/seo-md.ts');
  if (!manifest.audit) await doAudit();
  const only = flag('only')?.split(',').map((x) => x.trim()).filter(Boolean);
  const limit = flag('limit') ? Number(flag('limit')) : undefined;
  // Freeze: per-URL SEO fields, redirect chains, sitemaps, robots, feeds, 404s.
  // Screenshots are optional here (the look and verify steps use them).
  const summary = await runBaseline(manifest.audit!, ws, { screenshots: flag('screenshots') !== undefined, log, manifest, limit, only });
  const plan = await buildSeoPlan(manifest.audit!, ws, { redirectsCsv: flag('redirects'), searchConsoleCsv: flag('gsc'), scoped: Boolean(only?.length || limit) });
  await writeFile(join(ws.root, 'seo.json'), JSON.stringify(plan, null, 2));
  const md = withParked(seoMarkdown(plan), 'seo');
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'seo.md'), md);
  await writeFile(join(ws.reportsDir, 'seo.html'), markdownHtml(`SEO freeze — ${new URL(manifest.origin).host}`, md));
  if (flag('md')) return void process.stdout.write(md);
  console.log(`\nFroze ${summary.pages} URLs · ${plan.redirects.length} redirects · ${plan.sitemaps.length} sitemaps · ${plan.issues.length} issues to decide`);
  console.log(`Report: ${join(ws.reportsDir, 'seo.md')} (+ .html) · plan: ${join(ws.root, 'seo.json')}`);
}

async function doLook() {
  const { captureDesign } = await import('./look/capture.ts');
  const { planComponents, deriveTokens, tokensCss } = await import('./look/plan.ts');
  const { lookMarkdown } = await import('./report/look-md.ts');
  const { sectionSelector } = await import('./extract/layout.ts');
  const { relative } = await import('node:path');
  if (!manifest.extraction) throw new Error(`No extraction for ${origin}. Run: atria extract ${origin}`);
  const mode = (flag('mode') ?? 'faithful') as 'faithful' | 'refresh';
  if (!['faithful', 'refresh'].includes(mode)) throw new Error('--mode must be faithful or refresh');
  const entries = manifest.extraction.entries;
  // Read the design from a few pages: named ones, else builder pages first (they carry the design).
  const only = flag('only')?.split(',').map((x) => x.trim()).filter(Boolean);
  const pages = only?.length ? only : [...entries].sort((a, b) => b.layout.length - a.layout.length).slice(0, Number(flag('pages') ?? 3)).map((e) => e.path);
  const playbook = (entries.find((e) => pages.includes(e.path) && e.playbook !== 'classic')?.playbook ?? 'classic') as import('./extract/layout.ts').Playbook;
  const designDir = join(ws.root, 'design');
  log(`Reading the design from ${pages.length} pages (${playbook})`);
  const design = await captureDesign(manifest.origin, pages, designDir, sectionSelector(playbook), log);
  const components = planComponents(entries, design.sectionShots);
  const tokens = deriveTokens(design, mode, manifest.extraction.brand.fonts);
  await writeFile(join(designDir, 'design.json'), JSON.stringify(design, null, 2));
  await writeFile(join(designDir, 'components.json'), JSON.stringify(components, null, 2));
  await writeFile(join(designDir, 'tokens.json'), JSON.stringify(tokens, null, 2));
  await writeFile(join(designDir, 'tokens.css'), tokensCss(tokens));
  const md = withParked(lookMarkdown(manifest.origin, design, tokens, components, (f) => relative(ws.reportsDir, f)), 'look');
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'look.md'), md);
  await writeFile(join(ws.reportsDir, 'look.html'), markdownHtml(`Look and feel — ${new URL(manifest.origin).host}`, md));
  if (flag('md')) return void process.stdout.write(md);
  console.log(`\nDesign: ${design.fonts.map((f) => f.family).slice(0, 3).join(', ')} · ${components.length} components · ${design.sectionShots.length} section shots · mode ${mode}`);
  console.log(`Report: ${join(ws.reportsDir, 'look.md')} (+ .html) · tokens: ${join(designDir, 'tokens.css')}`);
}

async function doLookCompare() {
  // Faithful loop: screenshot each rebuilt section and pair it with the original's.
  const { captureDesign } = await import('./look/capture.ts');
  const { compareImages } = await import('./verify/visual.ts');
  const { readJson } = await import('./workspace.ts');
  const candidate = flag('candidate');
  if (!candidate) throw new Error('--candidate <url of the new site> is required');
  const design = await readJson<import('./look/capture.ts').Design>(join(ws.root, 'design', 'design.json')).catch(() => {
    throw new Error(`No design capture for ${origin}. Run: atria look ${origin}`);
  });
  const pages = flag('only')?.split(',').map((x) => x.trim()) ?? design.pages;
  const outDir = join(ws.root, 'design', 'compare');
  // Builder pages render as [data-section] blocks; prose pages (classic and
  // block themes) render as one article, compared as the article and its body
  // like the old page's article and .entry-content.
  const prose = 'article:not(:has([data-section]))';
  const fresh = await captureDesign(originOf(candidate), pages, outDir, `[data-section], ${prose}, ${prose} > .prose`, log);
  const rows: string[] = ['# Section comparison', '', `Old site vs \`${candidate}\` (desktop, 1440px). Match is pixel similarity over the shared area; layout and copy matter more than exact pixels.`, '', '| Page | # | Heading | Match | Old | New |', '|---|---|---|---|---|---|'];
  const { relative } = await import('node:path');
  for (const page of pages) {
    const olds = design.sectionShots.filter((x) => x.page === page);
    const news = fresh.sectionShots.filter((x) => x.page === page);
    for (let i = 0; i < Math.max(olds.length, news.length); i++) {
      const o = olds[i];
      const n = news.find((x) => o?.style?.heading && x.style?.heading && x.style.heading.toLowerCase() === o.style.heading.toLowerCase()) ?? news[i];
      let match = '—';
      if (o && n) match = `${(await compareImages(o.file, n.file, null)).match}%`;
      rows.push(`| \`${page}\` | ${i + 1} | ${(o?.style?.heading ?? n?.style?.heading ?? '').slice(0, 50)} | ${match} | ${o ? `[old](${relative(ws.reportsDir, o.file)})` : 'missing'} | ${n ? `[new](${relative(ws.reportsDir, n.file)})` : 'missing'} |`);
    }
  }
  const md = rows.join('\n') + '\n';
  await writeFile(join(ws.reportsDir, 'look-compare.md'), md);
  await writeFile(join(ws.reportsDir, 'look-compare.html'), markdownHtml(`Section comparison — ${new URL(manifest.origin).host}`, md));
  console.log(md);
}

async function doFeatures() {
  const { buildFeaturePlan } = await import('./features/plan.ts');
  const { featuresMarkdown } = await import('./report/features-md.ts');
  if (!manifest.audit || !manifest.extraction) throw new Error(`Run atria audit and atria extract for ${origin} first.`);
  const plan = await buildFeaturePlan(manifest.audit, manifest.extraction, ws);
  await writeFile(join(ws.root, 'features.json'), JSON.stringify(plan, null, 2));
  const md = withParked(featuresMarkdown(new URL(manifest.origin).host, plan), 'features');
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'features.md'), md);
  await writeFile(join(ws.reportsDir, 'features.html'), markdownHtml(`Features — ${new URL(manifest.origin).host}`, md));
  if (flag('md')) return void process.stdout.write(md);
  console.log(`Forms ${plan.forms.length} · popups ${plan.popups.length} · search ${plan.search.enabled ? 'on' : 'off'} · tags ${plan.analytics.tags.length} (consent ${plan.analytics.consent}) · ${plan.open.length} open questions`);
  for (const o of plan.open) console.log(`  [needs input] ${o}`);
  warnBlocking('features');
  console.log(`Report: ${join(ws.reportsDir, 'features.md')} · plan: ${join(ws.root, 'features.json')}`);
}

async function doSeoDecide() {
  // Apply .atria/<host>/seo-decisions.json: every "fix" becomes an allowlist rule with its reason.
  const { rulesFor, writeAllowlist } = await import('./seo/decisions.ts');
  const { readJson } = await import('./workspace.ts');
  const plan = await readJson<import('./seo/plan.ts').SeoPlan>(join(ws.root, 'seo.json')).catch(() => {
    throw new Error(`No SEO freeze for ${origin}. Run: atria seo ${origin}`);
  });
  const decisions = await readJson<import('./seo/decisions.ts').Decisions>(join(ws.root, 'seo-decisions.json')).catch(() => {
    throw new Error(`No decisions file at ${join(ws.root, 'seo-decisions.json')}`);
  });
  const rules = rulesFor(plan, decisions);
  const total = await writeAllowlist(join(ws.root, 'allowlist.json'), rules);
  const fixes = Object.values(decisions.issues).filter((d) => d.choice === 'fix').length;
  console.log(`${fixes} fixes → ${rules.length} allowlist rules (${total} total) in ${join(ws.root, 'allowlist.json')}`);
}

async function doDeploy() {
  // Preflight only: checks and the steps to staging. Nothing is created or published here.
  const { deployCheck, readDeploySettings } = await import('./deploy/index.ts');
  const { deployMarkdown } = await import('./report/deploy-md.ts');
  const check = await deployCheck(ws, { site: flag('site'), online: flag('offline') === undefined });
  const md = withParked(deployMarkdown(new URL(manifest.origin).host, check, await readDeploySettings(ws)), 'deploy');
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'deploy.md'), md);
  await writeFile(join(ws.reportsDir, 'deploy.html'), markdownHtml(`Deploy — ${new URL(manifest.origin).host}`, md));
  if (flag('json')) return void console.log(JSON.stringify(check, null, 2));
  if (flag('md')) return void process.stdout.write(md);
  for (const c of check.checks) console.log(`${{ ok: '✓', todo: '·', blocker: '✗', info: 'i' }[c.status]} ${c.label}: ${c.detail}${c.fix && c.status !== 'ok' ? `  → ${c.fix}` : ''}`);
  warnBlocking('deploy');
  console.log(`\n${check.ready ? 'Ready for a staging deploy.' : 'Not ready yet.'} Report: ${join(ws.reportsDir, 'deploy.md')}`);
  if (check.checks.some((c) => c.status === 'blocker')) process.exitCode = 1;
}

async function doLaunch() {
  // A written guide only: the owner connects GitHub, sets the domain and tells Google.
  const { launchGuide } = await import('./launch/guide.ts');
  const md = withParked(await launchGuide(ws, manifest), 'launch');
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'launch.md'), md);
  await writeFile(join(ws.reportsDir, 'launch.html'), markdownHtml(`Launch guide — ${new URL(manifest.origin).host}`, md));
  if (flag('md')) return void process.stdout.write(md);
  warnBlocking('launch');
  console.log(`Launch guide: ${join(ws.reportsDir, 'launch.md')} (+ .html)`);
}

async function doVerify() {
  const { runVerify } = await import('./verify/index.ts');
  const candidate = flag('candidate');
  if (!candidate) usage();
  const { readDeploySettings } = await import('./deploy/index.ts');
  const { verifyMarkdown } = await import('./report/verify-md.ts');
  const deploy = await readDeploySettings(ws);
  // The recorded staging URL is verified in staging mode automatically.
  const staging = flag('staging') !== undefined || (Boolean(deploy.stagingUrl) && originOf(deploy.stagingUrl!) === originOf(candidate));
  const result = await runVerify(ws, manifest, {
    staging,
    candidate: originOf(candidate),
    // The site's own allowlist (SEO fixes and other approved changes) applies by default.
    allowlistFile: flag('allowlist') ?? (existsSync(join(ws.root, 'allowlist.json')) ? join(ws.root, 'allowlist.json') : undefined),
    tier: (flag('tier') as 'refresh' | 'lift') ?? 'refresh',
    screenshots: flag('no-screenshots') === undefined,
    log,
  });
  const md = withParked(verifyMarkdown(result), 'verify');
  await writeFile(join(ws.reportsDir, 'verify.md'), md);
  await writeFile(join(ws.root, 'verify.json'), JSON.stringify({ score: result.score, pass: result.pass, failures: result.failures, candidate: result.candidate, staging: result.staging, verifiedAt: result.verifiedAt, report: result.reportFile }, null, 2));
  if (flag('md')) {
    process.stdout.write(md);
    process.exitCode = result.pass ? 0 : 1;
    return;
  }
  console.log(`\nMigration confidence: ${result.score}/100 (${result.failures} unapproved differences)`);
  console.log(`Summary: ${join(ws.reportsDir, 'verify.md')}`);
  console.log(`Report: ${result.reportFile}`);
  process.exitCode = result.pass ? 0 : 1;
}

try {
const CRAWLS = ['audit', 'extract', 'baseline', 'seo', 'look', 'run'];
if (CRAWLS.includes(command)) await respectRobots();
if (command !== 'audit') await refreshReadiness();
switch (command) {
  case 'audit':
    await doAudit();
    break;
  case 'readiness':
    await doReadiness();
    break;
  case 'extract':
    await doExtract();
    break;
  case 'baseline':
    await doBaseline();
    break;
  case 'build':
    await doBuild();
    break;
  case 'seo':
    await doSeo();
    break;
  case 'look':
    await doLook();
    break;
  case 'look-compare':
    await doLookCompare();
    break;
  case 'features':
    await doFeatures();
    break;
  case 'seo-decide':
    await doSeoDecide();
    break;
  case 'deploy':
    await doDeploy();
    break;
  case 'launch':
    await doLaunch();
    break;
  case 'verify':
    await doVerify();
    break;
  case 'run':
    await doAudit();
    await doExtract();
    await doBaseline();
    break;
  default:
    usage();
}
} catch (err) {
  // A clear one-line reason, not a stack trace (the skills show this to the user).
  console.error(`atria: ${(err as Error).message}`);
  process.exitCode = 1;
}
