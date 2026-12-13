/**
 * 新消息使用会话附件原件的 scoped URL；旧原图地址保留兼容。
 * 原件保存失败必须拒绝发送，不能把没有可恢复原件的记录当成成功。
 */
import { createLogger } from '@nomi-ai/ui';

import type { PendingImage } from '../utils/pendingSends';

import { api, hasTransport, hostAssetUrl } from './api';
import { bytesBase64 } from './conversationAttachments';
import type { HarnessImageInput } from './harnessClient';
import type { ImageAttachment } from './screenClient';

const log = createLogger('chat-images');

type ImportMime = ImageAttachment['mime'];
const IMPORT_MIMES = new Set<string>(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VALID_SOURCES = new Set<ImageAttachment['source']>(['snip', 'screen', 'paste', 'file']);
const SCOPED_ATTACHMENT_RE = /^chat-asset:\/\/attachments\/([^/]+)\/([a-f0-9]{24})$/;
const DATA_IMAGE_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,(.+)$/i;
/** 与 Go 侧 cli.ThumbFallbackMax 保持一致：超过该长度时需要自带 data: 缩略图 */
const THUMB_FALLBACK_MAX = 600_000;
const THUMB_MAX_SIDE = 240;

export type StoredMessageImage = {
  thumb: string;
  width: number;
  height: number;
  source?: string;
  url?: string;
  unavailable?: boolean;
};

export type RestoredChatImage = ImageAttachment & { url?: string };

function normalizeImageMime(mime: string | null | undefined, url?: string): ImportMime | null {
  const raw = (mime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const mapped = raw === 'image/jpg' ? 'image/jpeg' : raw;
  if (IMPORT_MIMES.has(mapped)) return mapped as ImportMime;
  if (url) {
    const clean = url.split(/[?#]/)[0]?.toLowerCase() ?? '';
    if (clean.endsWith('.png')) return 'image/png';
    if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
    if (clean.endsWith('.webp')) return 'image/webp';
    if (clean.endsWith('.gif')) return 'image/gif';
  }
  return null;
}

function parseDataImageUrl(url: string): { mime: ImportMime; data: string } | null {
  const m = DATA_IMAGE_URL_RE.exec(url.trim());
  if (!m) return null;
  const mime = normalizeImageMime(m[1]);
  const data = m[2]!.replace(/\s+/g, '');
  if (!mime || !data) return null;
  return { mime, data };
}

async function fetchAssetImage(url: string): Promise<{ mime: ImportMime; data: string } | null> {
  const res = await fetch(hostAssetUrl(url));
  if (!res.ok) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length === 0) return null;
  const mime = normalizeImageMime(res.headers.get('content-type'), url);
  if (!mime) return null;
  return { mime, data: bytesBase64(buf) };
}

async function createCanvasThumb(dataUrl: string): Promise<string | undefined> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') return undefined;
  return new Promise<string | undefined>((resolve) => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = Math.max(img.naturalWidth, img.naturalHeight);
          if (!maxDim) {
            resolve(undefined);
            return;
          }
          const k = Math.min(1, THUMB_MAX_SIDE / maxDim);
          const w = Math.max(1, Math.round(img.naturalWidth * k));
          const h = Math.max(1, Math.round(img.naturalHeight * k));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(undefined);
            return;
          }
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.7));
        } catch {
          resolve(undefined);
        }
      };
      img.onerror = () => resolve(undefined);
      img.src = dataUrl;
    } catch {
      resolve(undefined);
    }
  });
}

async function ensureDataUrlThumb(
  mime: string,
  data: string,
  existingThumb?: string,
): Promise<string | undefined> {
  if (existingThumb?.startsWith('data:')) return existingThumb;
  const dataUrl = `data:${mime};base64,${data}`;
  if (data.length <= THUMB_FALLBACK_MAX) return dataUrl;
  return createCanvasThumb(dataUrl);
}

function normalizeSource(source: string | undefined): ImageAttachment['source'] {
  return source && VALID_SOURCES.has(source as ImageAttachment['source'])
    ? (source as ImageAttachment['source'])
    : 'file';
}

/** 从历史用户消息的图片记录恢复可用于重发的 Chat 图片列表；若全部非失效图片均恢复失败则抛错 */
export async function restoreChatImages(
  images: readonly StoredMessageImage[] | undefined,
  conversationId?: string,
): Promise<RestoredChatImage[]> {
  if (!images?.length) return [];
  const validCount = images.filter((i) => !i.unavailable).length;
  if (validCount === 0) return [];

  const restored = await Promise.all(
    images.map(async (img, idx): Promise<RestoredChatImage | null> => {
      if (img.unavailable) return null;
      const source = normalizeSource(img.source);
      const scoped = img.url ? SCOPED_ATTACHMENT_RE.exec(img.url) : null;
      if (scoped) {
        const [, imgConvoId, attId] = scoped;
        if (!conversationId || imgConvoId === conversationId) {
          return {
            id: `resend-${attId}-${idx}`,
            attachmentId: attId!,
            mime: 'image/jpeg',
            data: `conversation-attachment:${attId}`,
            width: img.width,
            height: img.height,
            thumb: img.thumb || img.url!,
            source,
            url: img.url,
          };
        }
        if (hasTransport()) {
          try {
            const r = await api.conversations.attachmentRead({
              id: imgConvoId!,
              attachmentId: attId!,
            });
            const mime = normalizeImageMime(r.attachment.mime) ?? 'image/jpeg';
            return {
              id: `resend-${attId}-${idx}`,
              mime,
              data: r.data,
              width: img.width,
              height: img.height,
              thumb: img.thumb || `data:${mime};base64,${r.data}`,
              source,
            };
          } catch {
            /* fall back to thumb */
          }
        }
      }

      const assetUrl = img.url?.startsWith('chat-asset://')
        ? img.url
        : img.thumb?.startsWith('chat-asset://')
          ? img.thumb
          : undefined;
      if (assetUrl && !scoped) {
        try {
          const fetched = await fetchAssetImage(assetUrl);
          if (fetched) {
            const thumb = img.thumb?.startsWith('data:')
              ? img.thumb
              : img.thumb || img.url || `data:${fetched.mime};base64,${fetched.data}`;
            return {
              id: `resend-${idx}`,
              mime: fetched.mime,
              data: fetched.data,
              width: img.width,
              height: img.height,
              thumb,
              source,
              ...(img.url ? { url: img.url } : {}),
            };
          }
        } catch {
          /* fall back to thumb */
        }
      }

      const fromThumb = img.thumb ? parseDataImageUrl(img.thumb) : null;
      if (fromThumb) {
        return {
          id: `resend-${idx}`,
          mime: fromThumb.mime,
          data: fromThumb.data,
          width: img.width,
          height: img.height,
          thumb: img.thumb,
          source,
          ...(img.url ? { url: img.url } : {}),
        };
      }
      return null;
    }),
  );

  const out = restored.filter((x): x is RestoredChatImage => x !== null);
  if (out.length === 0) {
    log.warn('重发时未能恢复消息附图');
    throw new Error('Failed to restore attached images for resend');
  }
  return out;
}

/** 从 CLI 标签历史用户消息的图片记录恢复可用于 resendFromTab 的 PendingImage 列表 */
export async function restoreHarnessImages(
  images: readonly StoredMessageImage[] | undefined,
): Promise<PendingImage[]> {
  if (!images?.length) return [];
  const validCount = images.filter((i) => !i.unavailable).length;
  if (validCount === 0) return [];

  const restored = await Promise.all(
    images.map(async (img): Promise<PendingImage | null> => {
      if (img.unavailable) return null;
      const scoped = img.url ? SCOPED_ATTACHMENT_RE.exec(img.url) : null;
      if (scoped && hasTransport()) {
        const [, imgConvoId, attId] = scoped;
        try {
          const r = await api.conversations.attachmentRead({
            id: imgConvoId!,
            attachmentId: attId!,
          });
          const mime = normalizeImageMime(r.attachment.mime) ?? 'image/jpeg';
          const thumb = await ensureDataUrlThumb(mime, r.data, img.thumb);
          return {
            mime,
            data: r.data,
            width: img.width,
            height: img.height,
            ...(thumb ? { thumb } : {}),
            ...(img.source ? { source: img.source } : {}),
            url: img.url,
          };
        } catch {
          /* fall back to thumb */
        }
      }

      const assetUrl = img.url?.startsWith('chat-asset://')
        ? img.url
        : img.thumb?.startsWith('chat-asset://')
          ? img.thumb
          : undefined;
      if (assetUrl && !scoped) {
        try {
          const fetched = await fetchAssetImage(assetUrl);
          if (fetched) {
            const thumb = await ensureDataUrlThumb(fetched.mime, fetched.data, img.thumb);
            return {
              mime: fetched.mime,
              data: fetched.data,
              width: img.width,
              height: img.height,
              ...(thumb ? { thumb } : {}),
              ...(img.source ? { source: img.source } : {}),
              url: assetUrl,
            };
          }
        } catch {
          /* fall back to thumb */
        }
      }

      const fromThumb = img.thumb ? parseDataImageUrl(img.thumb) : null;
      if (fromThumb) {
        return {
          mime: fromThumb.mime,
          data: fromThumb.data,
          width: img.width,
          height: img.height,
          thumb: img.thumb,
          ...(img.source ? { source: img.source } : {}),
          ...(img.url ? { url: img.url } : {}),
        };
      }
      return null;
    }),
  );

  const out = restored.filter((x): x is PendingImage => x !== null);
  if (out.length === 0) {
    log.warn('CLI 重发时未能恢复消息附图');
    throw new Error('Failed to restore attached images for resend');
  }
  return out;
}

/** 返回与 images 一一对应的地址；桌面保存失败抛错 */
export async function importChatImages(
  images: readonly Pick<PendingImage, 'mime' | 'data'>[],
  conversationId: string | undefined,
): Promise<string[]> {
  if (!hasTransport()) return images.map(() => '');
  return Promise.all(
    images.map(async (i) => {
      if (!IMPORT_MIMES.has(i.mime)) return '';
      if (i.data.startsWith('conversation-attachment:') && conversationId) {
        return `chat-asset://attachments/${conversationId}/${i.data.slice('conversation-attachment:'.length)}`;
      }
      try {
        const r = await api.chatAssets.import({
          mime: i.mime as ImportMime,
          data: i.data,
          ...(conversationId ? { conversationId } : {}),
        });
        return typeof r?.url === 'string' ? r.url : '';
      } catch (e) {
        log.warn('图片没能存到本地', e);
        throw e;
      }
    }),
  );
}

/** 为缺少 url 的图片补存原图并转为 HarnessImageInput[]，已有 url 的直接复用 */
export async function ensureHarnessImages(
  images: readonly PendingImage[],
  conversationId?: string,
): Promise<HarnessImageInput[]> {
  if (!images.length) return [];
  const hydrated = await Promise.all(
    images.map(async (i) => {
      if (!i.data.startsWith('conversation-attachment:')) return i;
      if (!conversationId) throw new Error('conversation_required');
      const result = await api.conversations.attachmentRead({
        id: conversationId,
        attachmentId: i.data.slice('conversation-attachment:'.length),
      });
      return { ...i, data: result.data, mime: result.attachment.mime };
    }),
  );
  const missing = hydrated.filter((i) => !i.url);
  const imported = missing.length ? await importChatImages(missing, conversationId) : [];
  let cursor = 0;
  return hydrated.map((i) => {
    const url = i.url || imported[cursor++] || '';
    return {
      mime: i.mime,
      data: i.data,
      ...(i.width !== undefined ? { width: i.width } : {}),
      ...(i.height !== undefined ? { height: i.height } : {}),
      ...(i.thumb !== undefined ? { thumb: i.thumb } : {}),
      ...(i.source !== undefined ? { source: i.source } : {}),
      ...(url ? { url } : {}),
    };
  });
}

/** agents sendTab 附图：带上本地原图地址，气泡预览不再只用 240px 缩略图 */
export async function toHarnessImages(
  images: readonly ImageAttachment[],
  conversationId?: string,
): Promise<HarnessImageInput[]> {
  return ensureHarnessImages(images, conversationId);
}
