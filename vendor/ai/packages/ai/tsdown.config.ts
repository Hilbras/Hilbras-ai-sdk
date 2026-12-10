import { defineConfig, mergeConfig } from 'tsdown';

import { tsdownBaseConfig } from '@vercel/ai-tsdown-config';

export default defineConfig(
  mergeConfig(tsdownBaseConfig, {
    // One graph keeps the public and internal entrypoints on the same type
    // declarations. The upstream `./test` entry is not vendored.
    entry: {
      index: 'src/index.ts',
      'internal/index': 'internal/index.ts',
    },
    deps: {
      neverBundle: ['react', 'svelte', 'vue'],
    },
    define: {
      __PACKAGE_VERSION__: JSON.stringify(
        (await import('./package.json', { with: { type: 'json' } })).default
          .version,
      ),
    },
  }),
);
