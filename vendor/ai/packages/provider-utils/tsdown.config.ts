import { defineConfig, mergeConfig } from 'tsdown';

import { tsdownBaseConfig } from '@vercel/ai-tsdown-config';

const pkg = (await import('./package.json', { with: { type: 'json' } })).default;

export default defineConfig(
  [
    {
      define: {
        __PACKAGE_VERSION__: JSON.stringify(pkg.version),
      },
    },
    {
      entry: ['src/experimental-decision/index.ts'],
      outDir: 'dist/experimental-decision',
    },
    {
      entry: ['src/experimental-evaluation/index.ts'],
      outDir: 'dist/experimental-evaluation',
    },
    {
      entry: ['src/experimental-extraction/index.ts'],
      outDir: 'dist/experimental-extraction',
    },
  ].map(config => mergeConfig(tsdownBaseConfig, config)),
);
