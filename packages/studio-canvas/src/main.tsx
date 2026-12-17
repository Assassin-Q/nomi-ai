import React from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { connectCanvasBridge } from './bridge';
import './styles.css';

async function bootstrap() {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  const bridge = await connectCanvasBridge();
  createRoot(rootEl).render(
    <React.StrictMode>
      <App bridge={bridge} />
    </React.StrictMode>,
  );
}

void bootstrap();
