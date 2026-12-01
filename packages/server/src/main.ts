// Starts the hosted Atria audit service. Configuration: see .env.example.
//   node --env-file=.env src/main.ts
import { createApp, VERSION } from './app.ts';
import { describeConfig, loadConfig } from './config.ts';
import { jsonLog } from './log.ts';
import { AuditService } from './service.ts';

const config = loadConfig();
const service = new AuditService(config, jsonLog);
await service.init();
const server = createApp(service, config, jsonLog);
server.listen(config.port, config.host, () => jsonLog('server.start', { version: VERSION, config: describeConfig(config) }));
if (config.allowPrivateTargets) jsonLog('server.warning', { message: 'ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS is on: audits can reach private networks. Local testing only.' });

const stop = (signal: string) => {
  jsonLog('server.stop', { signal });
  service.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
