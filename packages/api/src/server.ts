import { serve } from '@hono/node-server';
import { createApp } from './app';
import { readConfig } from './config';

/**
 * Whole-request limit. Employee files are up to 25 MB, and a slow site connection needs minutes for that, so the
 * limit is 5 minutes rather than 30 s. Headers still have to arrive within 15 s, and the server only listens on
 * loopback behind nginx.
 */
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

const config = readConfig();
const app = createApp(config);
const server = serve(
  { fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: REQUEST_TIMEOUT_MS, headersTimeout: 15000, maxHeaderSize: 16384 } },
  (info) => console.log(`nbworkbench listening on http://${info.address}:${info.port}`),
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
