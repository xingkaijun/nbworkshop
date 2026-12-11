import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const shared = resolve(root, '../../shared/src/index.ts');
for (const [entry, out] of [['src/server.ts', 'dist/server.mjs'], ['src/cli.ts', 'dist/cli.mjs']]) {
  await build({
    entryPoints: [resolve(root, '..', entry)],
    outfile: resolve(root, '..', out),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    alias: { '@nbw/shared': shared },
    // node:sqlite is a built-in; keep the bundle free of a node_modules dependency at run time.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: 'info',
  });
}
