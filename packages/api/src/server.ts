import { serve } from '@hono/node-server';
import { createApp } from './app';
import { readConfig } from './config';

const config = readConfig();
const app = createApp(config);
const server = serve(
  { fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: 30000, headersTimeout: 15000, maxHeaderSize: 16384 } },
  (info) => console.log(`nbworkbench listening on http://${info.address}:${info.port}; writes accepted from ${config.origin}`),
);
const shutdown = () => {
  server.close(() => {
    app.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
