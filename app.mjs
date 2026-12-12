import { startWorkroom } from './src/service/http.mjs';

const port = Number(process.env.ATLAS_PORT ?? 4319);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('ATLAS_PORT must be a TCP port');
}
const service = await startWorkroom({ port, directory: process.env.ATLAS_ARCHIVE });
console.log('CssUsageAtlas ' + service.origin);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await service.close();
    process.exitCode = 0;
  });
}
