import {
  diagramConfig,
  diagramTheme,
  renderDiagramWithPrefix,
  sanitizeDiagram,
  type DiagramTheme,
} from '../../utils/mermaidRenderer';

export { diagramConfig, diagramTheme, sanitizeDiagram, type DiagramTheme };

export function renderDiagram(
  code: string,
  theme: DiagramTheme,
  cancelled = () => false,
): Promise<string> {
  return renderDiagramWithPrefix(code, theme, 'nomi-preview-diagram', cancelled);
}
