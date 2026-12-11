// Bundles the harness and runs it in the foreground: `node e2e/start.mjs` (PORT=8790 by default).
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'e2e/.dist/harness.mjs');
await build({
  entryPoints: [resolve(root, 'e2e/harness.ts')],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  alias: { '@nbw/shared': resolve(root, 'packages/shared/src/index.ts') },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  nodePaths: [resolve(root, 'packages/api/node_modules')],
  logLevel: 'error',
});
spawn(process.execPath, [out], { stdio: 'inherit' });
