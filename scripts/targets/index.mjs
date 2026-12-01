// Every platform package scripts/build-plugins.mjs generates from plugins/atria, keyed by target id.
import codex from './codex.mjs';
import cursor from './cursor.mjs';

export const TARGETS = Object.fromEntries([codex, cursor].map((t) => [t.id, t]));
