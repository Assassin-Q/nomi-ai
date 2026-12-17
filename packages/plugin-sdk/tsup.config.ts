import { createTsup } from '../../tsup.base';

export default [
  createTsup({
    preset: 'node-lib',
    entry: ['src/index.ts', 'src/cli.ts'],
    // Both bundles share dist. Only one declaration build should clean and write it.
    dts: {
      entry: ['src/index.ts', 'src/cli.ts', 'src/client.ts'],
      compilerOptions: { ignoreDeprecations: '6.0' },
    },
    clean: true,
  }),
  createTsup({
    platform: 'browser',
    entry: ['src/client.ts'],
    format: ['esm', 'cjs'],
    dts: false,
    clean: false,
  }),
];
