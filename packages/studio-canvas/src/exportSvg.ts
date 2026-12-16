import { parseShapePayload, type StudioDocView, type StudioItem } from './types';

function escapeXml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function pageItemsOf(view: StudioDocView, pageId: string): StudioItem[] {
  return Object.values(view.document.items ?? {})
    .filter((it) => it.pageId === pageId)
    .sort((a, b) => (a.layout?.order ?? 0) - (b.layout?.order ?? 0));
}

function computeBounds(items: StudioItem[]) {
  if (items.length === 0) {
    return { minX: 0, minY: 0, width: 960, height: 640 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const it of items) {
    const { x, y, w, h } = it.layout;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + w > maxX) maxX = x + w;
    if (y + h > maxY) maxY = y + h;
  }
  const pad = 48;
  return {
    minX: Math.floor(minX - pad),
    minY: Math.floor(minY - pad),
    width: Math.max(320, Math.ceil(maxX - minX + pad * 2)),
    height: Math.max(240, Math.ceil(maxY - minY + pad * 2)),
  };
}

export function exportCanvasToSvg(view: StudioDocView, pageId: string): string {
  const items = pageItemsOf(view, pageId);
  const byId = new Map(items.map((it) => [it.id, it]));
  const bounds = computeBounds(items);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}" width="${bounds.width}" height="${bounds.height}">`,
    `<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L8,3 L0,6 Z" fill="#64748b"/></marker></defs>`,
    `<rect x="${bounds.minX}" y="${bounds.minY}" width="${bounds.width}" height="${bounds.height}" fill="#f8fafc"/>`,
  ];

  for (const edge of view.document.edges ?? []) {
    const from = byId.get(edge.fromItemId);
    const to = byId.get(edge.toItemId);
    if (!from || !to) continue;
    const x1 = from.layout.x + from.layout.w / 2;
    const y1 = from.layout.y + from.layout.h / 2;
    const x2 = to.layout.x + to.layout.w / 2;
    const y2 = to.layout.y + to.layout.h / 2;
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748b" stroke-width="2" marker-end="url(#arrow)"/>`,
    );
  }

  for (const it of items) {
    const { x, y, w, h } = it.layout;
    const payload = view.payloads?.[it.id];
    const shape = parseShapePayload(it, payload);
    if (shape) {
      if (shape.kind === 'freehand' && shape.points && shape.points.length > 1) {
        const d = shape.points
          .map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${x + px},${y + py}`)
          .join(' ');
        parts.push(
          `<path d="${d}" fill="none" stroke="${escapeXml(shape.stroke)}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
        continue;
      }
      if (shape.kind === 'ellipse') {
        parts.push(
          `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${escapeXml(shape.fill)}" stroke="${escapeXml(shape.stroke)}" stroke-width="2"/>`,
        );
      } else if (shape.kind === 'diamond') {
        const pts = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`;
        parts.push(
          `<polygon points="${pts}" fill="${escapeXml(shape.fill)}" stroke="${escapeXml(shape.stroke)}" stroke-width="2"/>`,
        );
      } else if (shape.kind !== 'text') {
        parts.push(
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${shape.kind === 'sticky' ? 12 : 8}" fill="${escapeXml(shape.fill)}" stroke="${escapeXml(shape.stroke)}" stroke-width="2"/>`,
        );
      }
      if (shape.text) {
        parts.push(
          `<text x="${x + 14}" y="${y + 28}" fill="${escapeXml(shape.textColor)}" font-family="sans-serif" font-size="${shape.fontSize ?? 14}">${escapeXml(shape.text)}</text>`,
        );
      }
    } else {
      parts.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>`,
        `<text x="${x + 14}" y="${y + 26}" fill="#0f172a" font-family="sans-serif" font-weight="600" font-size="14">${escapeXml(it.title)}</text>`,
        `<text x="${x + 14}" y="${y + 48}" fill="#64748b" font-family="monospace" font-size="12">${escapeXml(it.contentType)}</text>`,
      );
    }
  }

  parts.push('</svg>');
  return parts.join('\n');
}

export async function exportCanvasToPngBase64(
  view: StudioDocView,
  pageId: string,
): Promise<string> {
  const items = pageItemsOf(view, pageId);
  const bounds = computeBounds(items);
  const effectiveScale = Math.min(2, 4096 / bounds.width, 4096 / bounds.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bounds.width * effectiveScale));
  canvas.height = Math.max(1, Math.round(bounds.height * effectiveScale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.scale(effectiveScale, effectiveScale);
  ctx.translate(-bounds.minX, -bounds.minY);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(bounds.minX, bounds.minY, bounds.width, bounds.height);

  const byId = new Map(items.map((it) => [it.id, it]));
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  for (const edge of view.document.edges ?? []) {
    const from = byId.get(edge.fromItemId);
    const to = byId.get(edge.toItemId);
    if (!from || !to) continue;
    ctx.beginPath();
    ctx.moveTo(from.layout.x + from.layout.w / 2, from.layout.y + from.layout.h / 2);
    ctx.lineTo(to.layout.x + to.layout.w / 2, to.layout.y + to.layout.h / 2);
    ctx.stroke();
  }

  for (const it of items) {
    const { x, y, w, h } = it.layout;
    const shape = parseShapePayload(it, view.payloads?.[it.id]);
    if (shape) {
      if (shape.kind === 'freehand' && shape.points && shape.points.length > 1) {
        ctx.strokeStyle = shape.stroke;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        shape.points.forEach(([px, py], i) => {
          if (i === 0) ctx.moveTo(x + px, y + py);
          else ctx.lineTo(x + px, y + py);
        });
        ctx.stroke();
        continue;
      }
      ctx.fillStyle = shape.fill;
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = 2;
      if (shape.kind === 'ellipse') {
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (shape.kind === 'diamond') {
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y);
        ctx.lineTo(x + w, y + h / 2);
        ctx.lineTo(x + w / 2, y + h);
        ctx.lineTo(x, y + h / 2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (shape.kind !== 'text') {
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
      }
      if (shape.text) {
        ctx.fillStyle = shape.textColor;
        ctx.font = `${shape.fontSize ?? 14}px sans-serif`;
        ctx.fillText(shape.text, x + 14, y + 28, Math.max(40, w - 28));
      }
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = '#0f172a';
      ctx.font = '600 14px sans-serif';
      ctx.fillText(it.title, x + 14, y + 26, Math.max(40, w - 28));
    }
  }

  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.split(',')[1] ?? '';
}

export function exportCanvasToJson(view: StudioDocView): string {
  return JSON.stringify(view, null, 2);
}
