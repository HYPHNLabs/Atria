// robots.txt rules for Atria's own crawler. Atria reads only sites the owner
// has permission to read, and honours robots.txt while doing it: the group
// for AtriaBot if there is one, otherwise the `*` group. Matching follows
// RFC 9309: the longest matching rule wins, Allow wins a tie, `*` matches
// any run of characters and `$` anchors the end.

export type RobotsRules = { allow: string[]; disallow: string[]; group: string | null };

export const BOT_TOKEN = 'atriabot';

export function robotsRules(txt: string, token = BOT_TOKEN): RobotsRules {
  type Group = { agents: string[]; allow: string[]; disallow: string[] };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    const val = line.slice(i + 1).trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], allow: [], disallow: [] }));
      current.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' && val) current.allow.push(val);
    else if (key === 'disallow' && val) current.disallow.push(val);
  }
  const mine = groups.filter((g) => g.agents.some((a) => a.split('/')[0].trim() === token));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return {
    allow: chosen.flatMap((g) => g.allow),
    disallow: chosen.flatMap((g) => g.disallow),
    group: mine.length ? 'AtriaBot' : chosen.length ? '*' : null,
  };
}

function matchLength(pattern: string, path: string): number {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp('^' + body.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + (anchored ? '$' : ''));
  return re.test(path) ? body.length : -1;
}

export function robotsAllows(rules: RobotsRules, path: string): boolean {
  if (path === '/robots.txt') return true;
  let best = -1;
  let allowed = true;
  for (const p of rules.disallow) {
    const n = matchLength(p, path);
    if (n > best) [best, allowed] = [n, false];
  }
  for (const p of rules.allow) {
    const n = matchLength(p, path);
    if (n >= best && n >= 0) [best, allowed] = [n, true];
  }
  return allowed;
}
