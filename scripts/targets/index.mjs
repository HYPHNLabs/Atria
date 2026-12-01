// Every platform package scripts/build-plugins.mjs generates from plugins/atria, keyed by target id.
import antigravity from './antigravity.mjs';
import codex from './codex.mjs';
import cursor from './cursor.mjs';
import gemini from './gemini.mjs';
import hermes from './hermes.mjs';

export const TARGETS = Object.fromEntries([codex, cursor, antigravity, hermes, gemini].map((t) => [t.id, t]));
