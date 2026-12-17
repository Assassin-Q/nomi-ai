import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

function emitPluginBundleAssets() {
  return {
    name: 'emit-nomiplugin-bundle-assets',
    closeBundle() {
      const distRoot = path.join(here, 'dist');
      fs.mkdirSync(distRoot, { recursive: true });
      fs.copyFileSync(path.join(here, 'manifest.json'), path.join(distRoot, 'manifest.json'));
      fs.copyFileSync(path.join(here, 'icon.svg'), path.join(distRoot, 'icon.svg'));
    },
  };
}

export default defineConfig({
  plugins: [react(), emitPluginBundleAssets()],
  base: './',
  resolve: {
    alias: {
      '@nomi-ai/plugin-sdk/client': path.resolve(here, '../plugin-sdk/dist/client.js'),
      '@nomi-ai/plugin-sdk': path.resolve(here, '../plugin-sdk/dist/index.js'),
    },
  },
  build: {
    outDir: 'dist/ui',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: path.join(here, 'index.html'),
    },
  },
});
