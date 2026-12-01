import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { silentLog } from '../src/log.ts';
import { AuditService } from '../src/service.ts';

export type Running = { base: string; config: Config; service: AuditService; server: Server; close: () => Promise<void> };

/** Starts the whole service on a random local port with a throwaway data directory. */
export async function startService(env: Record<string, string> = {}): Promise<Running> {
  const dataDir = await mkdtemp(join(tmpdir(), 'atria-server-'));
  const config = loadConfig({ DATA_DIR: dataDir, PORT: '1', ...env });
  const service = new AuditService(config, silentLog);
  await service.init();
  const server = createApp(service, config, silentLog);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  config.publicBaseUrl = base;
  return {
    base,
    config,
    service,
    server,
    close: async () => {
      await service.queue.drained();
      service.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
