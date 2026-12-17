export interface StudioLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  order: number;
  zIndex: number;
}

export interface StudioProvenance {
  sessionId?: string;
  messageId?: string;
  botRunId?: string;
  derivedFromItemIds?: string[];
  tainted?: boolean;
}

export interface StudioPage {
  id: string;
  title: string;
  order: number;
}

export interface StudioItem {
  id: string;
  pageId: string;
  title: string;
  group?: string;
  variant?: string;
  layout: StudioLayout;
  contentType: string;
  payloadRef: string;
  thumbnailRef?: string;
  currentHash: string;
  baselineHash: string;
  changed: boolean;
  provenance?: StudioProvenance;
  meta?: Record<string, unknown>;
  updatedAt: number;
}

export interface StudioAnnotationAnchor {
  xPct: number;
  yPct: number;
  selector?: string;
  elementText?: string;
}

export interface StudioAnnotationReply {
  id: string;
  author: string;
  body: string;
  createdAt: number;
}

export interface StudioAnnotation {
  id: string;
  itemId: string;
  author: string;
  anchor?: StudioAnnotationAnchor;
  body: string;
  status: 'open' | 'resolved' | string;
  replies: StudioAnnotationReply[];
  resolvedByRunId?: string;
  resolutionSummary?: string;
  createdAt: number;
  updatedAt: number;
}

export interface StudioEdge {
  id: string;
  fromItemId: string;
  toItemId: string;
  kind: string;
  label?: string;
}

export interface StudioDocument {
  id: string;
  studioType: string;
  title: string;
  projectId?: string;
  sessionId?: string;
  themePreset?: string;
  pages: StudioPage[];
  items: Record<string, StudioItem>;
  edges: StudioEdge[];
  annotations: StudioAnnotation[];
  headRevision: number;
  createdAt: number;
  updatedAt: number;
}

export interface StudioDocView {
  document: StudioDocument;
  payloads?: Record<string, string>;
}

export type CanvasShapeKind = 'sticky' | 'rect' | 'ellipse' | 'diamond' | 'text' | 'freehand';

export interface CanvasShapePayload {
  kind: CanvasShapeKind;
  text?: string;
  fill: string;
  stroke: string;
  textColor: string;
  fontSize?: number;
  /** Normalized or local coordinates [x, y] relative to item top-left */
  points?: Array<[number, number]>;
}

export type CanvasTool =
  | 'select'
  | 'pan'
  | 'sticky'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'text'
  | 'freehand'
  | 'connect'
  | 'comment';

export interface CanvasPaletteSwatch {
  id: string;
  fill: string;
  stroke: string;
  textColor: string;
}

export const CANVAS_PALETTE: readonly CanvasPaletteSwatch[] = [
  { id: 'amber', fill: '#fef3c7', stroke: '#f59e0b', textColor: '#451a03' },
  { id: 'sky', fill: '#e0f2fe', stroke: '#0284c7', textColor: '#0c4a6e' },
  { id: 'mint', fill: '#dcfce7', stroke: '#16a34a', textColor: '#14532d' },
  { id: 'violet', fill: '#ede9fe', stroke: '#7c3aed', textColor: '#2e1065' },
  { id: 'rose', fill: '#ffe4e6', stroke: '#e11d48', textColor: '#4c0519' },
  { id: 'slate', fill: '#f1f5f9', stroke: '#475569', textColor: '#0f172a' },
];

export function parseShapePayload(
  item: StudioItem,
  rawPayload?: string,
): CanvasShapePayload | null {
  if (item.contentType !== 'custom-json' || !rawPayload) return null;
  try {
    const parsed = JSON.parse(rawPayload) as Partial<CanvasShapePayload>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !['sticky', 'rect', 'ellipse', 'diamond', 'text', 'freehand'].includes(String(parsed.kind))
    ) {
      return null;
    }
    return {
      kind: parsed.kind as CanvasShapeKind,
      text: typeof parsed.text === 'string' ? parsed.text : '',
      fill: typeof parsed.fill === 'string' ? parsed.fill : '#fef3c7',
      stroke: typeof parsed.stroke === 'string' ? parsed.stroke : '#f59e0b',
      textColor: typeof parsed.textColor === 'string' ? parsed.textColor : '#1f2937',
      fontSize: typeof parsed.fontSize === 'number' ? parsed.fontSize : 14,
      points: Array.isArray(parsed.points) ? parsed.points : undefined,
    };
  } catch {
    return null;
  }
}
