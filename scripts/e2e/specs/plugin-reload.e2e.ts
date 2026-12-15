import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

import { repoPath } from '@nomi-ai/repo-paths';
import { expect } from 'playwright/test';
import { it } from 'vitest';

import { connectContract } from '../lib/contract';
import { E2E } from '../lib/ui';

it('replaces a marketplace widget at the same URL with a live bridge and its own view state', async () => {
  const { buildZipBuffer } = await import(repoPath('packages/plugin-sdk/src/zip.ts'));
  const id = 'test.market';
  const version = '1.0.0';
  const name = { en: 'Test Widget' };
  const manifest = {
    schemaVersion: 1,
    id,
    version,
    name,
    contributes: {
      uiSlots: [
        { slot: 'workbench.widget', id: 'main', title: 'Test Widget', entry: 'index.html' },
      ],
    },
  };
  function bundle(build: string) {
    // Exercise the real sandbox handshake and host.ping, including mount ownership.
    const html = `<!doctype html><body>init<script>
      window.addEventListener('message', ({data,ports}) => {
        if (data.type !== 'nomi:bridge-handshake') return;
        const port = ports[0];
        const count = (data.init.viewState?.count || 0) + 1;
        const send = (method,params) => port.postMessage({jsonrpc:'2.0',nonce:data.nonce,id:method,method,params});
        port.onmessage = ({data:msg}) => {
          if (msg.error) document.body.textContent = msg.error.message;
          else if (msg.id === 'host.saveViewState') send('host.ping');
          else if (msg.id === 'host.ping' && msg.result.mountId === data.mountId)
            document.body.textContent = '${build} ' + count;
        };
        send('host.saveViewState',{count});
      });
    </script>`;
    return buildZipBuffer([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
      { name: 'index.html', data: Buffer.from(html) },
    ]);
  }
  let zip = bundle('first');
  const app = await E2E.launch();
  const server = createServer((req, res) => {
    if (req.url === '/pkg') return res.end(zip);
    res.end(
      JSON.stringify([
        {
          id,
          version,
          name,
          downloadUrl: `http://${req.headers.host}/pkg`,
          sha256: createHash('sha256').update(zip).digest('hex'),
        },
      ]),
    );
  });
  const { client, close } = connectContract(app.app.chatPageUrl);
  try {
    await new Promise<void>((resolve, reject) =>
      server.once('error', reject).listen(0, '127.0.0.1', resolve),
    );
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('marketplace unavailable');
    await client.plugins.saveLoopbackMarketplaceSource({
      id: 'local',
      name: 'Local',
      url: `http://127.0.0.1:${addr.port}/catalog`,
      enabled: true,
      allowLoopback: true,
      updatedAt: 0,
    });
    const install = () =>
      client.plugins.installFromMarketplace({ sourceId: 'local', pluginId: id, version });
    await install();
    await client.plugins.grant({ id, permissions: [] });
    await client.plugins.setEnabled({ id, enabled: true });
    const widget = app.page
      .getByTestId('plugin-slot-frame-test.market-main')
      .contentFrame()
      .locator('body');
    await expect(widget).toHaveText('first 1');
    zip = bundle('second');
    await install();
    await expect(widget).toHaveText('second 2');
    await client.plugins.reload({ id });
    await expect(widget).toHaveText('second 3');
    await client.plugins.uninstall({ id });
    await expect(app.page.getByTestId('plugin-slot-frame-test.market-main')).toHaveCount(0);
  } finally {
    close();
    server.close();
    await app.close();
  }
});
