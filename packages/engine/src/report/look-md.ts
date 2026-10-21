// Look report: the captured design, the chosen tokens and the component set.
import type { Design } from '../look/capture.ts';
import type { Component, Tokens } from '../look/plan.ts';

export function lookMarkdown(origin: string, d: Design, t: Tokens, comps: Component[], shotsRel: (f: string) => string): string {
  const L: string[] = [];
  L.push(`# Look and feel — ${new URL(origin).host}`, '', `Design read from ${d.pages.length} pages (${d.pages.map((p) => `\`${p}\``).join(', ')}). Mode: **${t.mode}** — ${t.mode === 'faithful' ? 'match the current design' : 'same brand on a cleaner design system'}.`, '');

  L.push('## The current design (as the browser renders it)', '', '| | |', '|---|---|');
  L.push(`| Fonts | ${d.fonts.map((f) => f.family).join(', ')} |`);
  for (const k of ['h1', 'h2', 'h3', 'body'] as const) {
    const s = d.type[k];
    if (s) L.push(`| ${k.toUpperCase()} | ${s.family} ${s.size}px / ${s.weight} · line ${s.lineHeight} · ${s.color}${s.transform !== 'none' ? ` · ${s.transform}` : ''} |`);
  }
  L.push(`| Colours | text ${d.colors.text} · background ${d.colors.background} · links ${d.colors.link} |`);
  L.push(`| Palette | ${d.colors.palette.slice(0, 8).map((p) => `${p.color} (${p.role})`).join(' · ')} |`);
  L.push(`| Buttons | ${d.buttons.slice(0, 2).map((b) => `${b.bg} on ${b.color}, radius ${b.radius}, padding ${b.padding}`).join(' · ') || 'none found'} |`);
  L.push(`| Layout | content width ${d.layout.containerMax}px · section padding ${d.layout.sectionPaddingY.join('/') || '—'}px · gaps ${d.layout.gridGaps.join('/') || '—'}px |`);
  L.push(`| Breakpoints | ${d.breakpoints.join(', ') || '—'} |`, '');

  L.push(`## Tokens for the new site (${t.mode})`, '', '| | |', '|---|---|');
  L.push(`| Type | headings ${t.fontHeading} ${t.weights.heading} · body ${t.fontBody} ${t.sizes.body}px · H1 ${t.sizes.h1} / H2 ${t.sizes.h2} / H3 ${t.sizes.h3} |`);
  L.push(`| Colour | ink ${t.colors.ink} · ground ${t.colors.ground} · surface ${t.colors.surface} · primary ${t.colors.primary} (text ${t.colors.onPrimary}) |`);
  L.push(`| Shape | buttons ${t.radius.button} · cards ${t.radius.card} · container ${t.container}px · section spacing ${t.sectionY}px |`, '');
  L.push('Saved as `design/tokens.css`. Every component reads these variables, so changing a value changes the whole site.', '');

  L.push('## Components to build', '', '| Component | Used | Shape | Example pages | Reference |', '|---|---|---|---|---|');
  for (const c of comps) {
    const shape = [c.columns > 1 ? `${c.columns} columns` : null, c.hasImages ? 'images' : null, c.hasButtons ? 'buttons' : null, c.background ? 'background image' : null].filter(Boolean).join(', ') || 'text';
    L.push(`| **${c.name}** | ${c.uses}× | ${shape} | ${c.pages.slice(0, 3).map((p) => `\`${p}\``).join(', ')} | ${c.shots.map((s, i) => `[shot ${i + 1}](${shotsRel(s)})`).join(' ') || '—'} |`);
  }
  if (!comps.length) L.push('| Prose | all | text | — | Pages are prose; the article template covers them. |');
  L.push('', 'Prose pages (posts, legal pages) use one article template instead of components.', '');
  L.push('## Next step', '', '- **Stop here:** tokens and the component plan are saved in `.atria/<host>/design/`.', '- **Continue:** build the components and pages (`atria build`), compare each section with its reference shot, then `/atria:features` for forms, popups and search.');
  return L.join('\n') + '\n';
}
