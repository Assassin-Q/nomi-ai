import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createVitest } from '../../vitest.base.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

export default createVitest({
  environment: 'happy-dom',
  include: ['tests/**/*.{test,spec}.{ts,tsx}'],
  overrides: {
    resolve: {
      alias: {
        '@nomi-ai/plugin-sdk/client': path.resolve(here, '../plugin-sdk/src/client.ts'),
        '@nomi-ai/plugin-sdk': path.resolve(here, '../plugin-sdk/src/index.ts'),
      },
    },
  },
});
