// One JSON object per line on stdout; journald keeps and rotates them.
// Callers pass only what is safe to keep: audit ids, site hosts, timings,
// error codes. Never IPs, tokens, secrets or request bodies.
export type Log = (event: string, fields?: Record<string, unknown>) => void;

export const jsonLog: Log = (event, fields = {}) => {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), event, ...fields }) + '\n');
};

export const silentLog: Log = () => {};
