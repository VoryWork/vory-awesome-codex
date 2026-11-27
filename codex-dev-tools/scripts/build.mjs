import { build } from 'esbuild';

await build({
  entryPoints: ['server/index.mjs'],
  outfile: 'dist/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);"
  },
  legalComments: 'none',
  minify: true,
  sourcemap: false,
  logLevel: 'info'
});
