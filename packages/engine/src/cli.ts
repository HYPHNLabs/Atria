#!/usr/bin/env node
// atria <command> <url> [options]
//
//   audit     inventory the site and score how it can be migrated
//   extract   pull content, media, menus and forms into the manifest
//   baseline  freeze SEO fields and screenshots of every URL (before changes)
//   verify    compare a candidate site against the baseline and score it
//   run       audit + extract + baseline
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { runAudit } from './audit/index.ts';
import { markdownHtml } from './report/html.ts';
import { auditMarkdown } from './report/audit-md.ts';
import { originOf } from './urls.ts';
import { loadManifest, saveManifest, workspaceFor } from './workspace.ts';
import { setConcurrency } from './http.ts';

const [, , command, target, ...rest] = process.argv;
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? (rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : 'true') : undefined;
};
const quiet = process.argv.includes('--json') || process.argv.includes('--md');
const log = (s: string) => (quiet ? console.error : console.log)(`· ${s}`);

function usage(code = 1): never {
  console.log(`Usage: atria <audit|extract|baseline|verify|run> <url> [options]

  audit <url> [--md|--json]           sample-based audit: features, readiness, plan → reports/audit.{md,html,json}
  extract <url> [--limit n | --only /a/,/b/] [--wxr export.xml] [--md]
                                      content, layout outline, media, menus, forms → manifest
  baseline <url> [--no-screenshots]   freeze per-URL SEO fields and screenshots
  verify <url> --candidate <url>      compare candidate site with the baseline
          [--allowlist <file>] [--tier refresh|lift]
  build <url> [--out <dir>] [--no-uploads]  generate the Astro site
  run <url>                           audit + extract + baseline

Options: --concurrency <n> (default 4). Workspace: $ATRIA_HOME or ./.atria`);
  process.exit(code);
}

if (!command || command === '--help' || command === 'help') usage(0);
if (!target) usage();
if (flag('concurrency')) setConcurrency(Number(flag('concurrency')));

const origin = originOf(target);
const ws = workspaceFor(origin);
const manifest = await loadManifest(ws, origin);

async function doAudit() {
  const audit = await runAudit(target, log);
  manifest.audit = audit;
  manifest.origin = audit.origin;
  await saveManifest(ws, manifest);
  await mkdir(ws.reportsDir, { recursive: true });
  const md = auditMarkdown(audit);
  await writeFile(join(ws.reportsDir, 'audit.md'), md);
  await writeFile(join(ws.reportsDir, 'audit.html'), markdownHtml(`Migration audit — ${new URL(audit.origin).host}`, md));
  await writeFile(join(ws.reportsDir, 'audit.json'), JSON.stringify(audit, null, 2));
  if (flag('md')) return void process.stdout.write(md);
  if (flag('json')) return void process.stdout.write(JSON.stringify(audit, null, 2));
  console.log(`\nAudit: ${audit.inventory.length} URLs (${audit.sample.length} sampled), complexity ${audit.complexity.level}, fit ${audit.milestone}, playbook ${audit.extractPlaybook}`);
  console.log(`Readiness: ${audit.readiness.filter((r) => r.status === 'needed').length} needed, ${audit.readiness.filter((r) => r.status === 'decide').length} decisions, ${audit.readiness.filter((r) => r.status === 'ready').length} ready`);
  console.log(`Report: ${join(ws.reportsDir, 'audit.md')} (+ .html, .json)`);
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
  const md = extractMarkdown(manifest.origin, e);
  await mkdir(ws.reportsDir, { recursive: true });
  await writeFile(join(ws.reportsDir, 'extract.md'), md);
  await writeFile(join(ws.reportsDir, 'extract.html'), markdownHtml(`Extraction — ${new URL(manifest.origin).host}`, md));
  if (flag('md')) return void process.stdout.write(md);
  console.log(`\nExtracted ${e.entries.length}${e.entries.length < e.scope.total ? ` of ${e.scope.total}` : ''} entries (${e.method}), ${e.media.length} media, ${e.forms.length} forms, ${Object.keys(e.menus).length} menus`);
  for (const w of e.warnings) console.log(`  [warn] ${w}`);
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
  const r = await runBuild(ws, manifest, { out: flag('out'), downloadUploads: flag('no-uploads') === undefined, log });
  console.log(`\nBuilt ${r.routes} routes, ${r.redirects} redirects, ${r.uploads} uploads → ${r.out}`);
  if (r.uncovered) console.log(`  [warn] ${r.uncovered} live URLs have no route yet`);
  console.log(`Next: cd ${r.out} && pnpm install && pnpm build && pnpm preview, then atria verify ${origin} --candidate http://localhost:8787`);
}

async function doVerify() {
  const { runVerify } = await import('./verify/index.ts');
  const candidate = flag('candidate');
  if (!candidate) usage();
  const result = await runVerify(ws, manifest, {
    candidate: originOf(candidate),
    allowlistFile: flag('allowlist'),
    tier: (flag('tier') as 'refresh' | 'lift') ?? 'refresh',
    screenshots: flag('no-screenshots') === undefined,
    log,
  });
  console.log(`\nMigration confidence: ${result.score}/100 (${result.failures} unapproved differences)`);
  console.log(`Report: ${result.reportFile}`);
  process.exitCode = result.pass ? 0 : 1;
}

try {
switch (command) {
  case 'audit':
    await doAudit();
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
