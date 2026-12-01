// Every platform package scripts/build-plugins.mjs generates from plugins/atria, keyed by target id.
import codex from './codex.mjs';

export const TARGETS = Object.fromEntries([codex].map((t) => [t.id, t]));
