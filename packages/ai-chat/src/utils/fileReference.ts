/**
 * 「把文件加进当前对话」的引用卡片。
 *
 * 目录链接以 / 结尾，草稿恢复后仍能区分文件与目录。
 *
 * 只发事件、不直接改输入框：输入框（MessageInput）订阅后用自己的草稿解析器 append，
 * 这样文件菜单即使挂在别处（顶栏 / 胶囊 / 文档全屏）也能填进当前会话的输入框。
 */
import { basename, resolveDocumentPath, workspaceFileHref } from './resourceLinks';

export const CHAT_REFERENCE_FILE_EVENT = 'nomi:chat-reference-file';

export interface FileReferenceRequest {
  /** 绝对路径 */
  path: string;
  kind: 'file' | 'dir';
}

/** 引用卡片的 markdown 行：`[文件名](/绝对路径)` */
export function fileReferenceMarkdown(
  absPath: string,
  kind: FileReferenceRequest['kind'] = 'file',
): string {
  // 方括号在 label 里要转义，否则文件名带 [ ] 会把链接拆坏
  const label = basename(absPath).replace(/[\\[\]]/g, '\\$&');
  // 圆括号在 markdown 链接目标里是语法字符，先百分号转义（与草稿解析器的处理一致）
  const path = kind === 'dir' ? absPath.replace(/[\\/]*$/, '/') : absPath;
  const href = workspaceFileHref('', path).replace(/\(/g, '%28').replace(/\)/g, '%29');
  return `[${label}](${href})`;
}

/**
 * 请输入框把某个文件加成引用卡片。cwd 用来把相对路径解析成绝对路径
 * （引用卡片要能在任何工作区之外独立打开，所以一律用绝对路径）。
 */
export function dispatchFileReference(cwd: string, path: string, kind: 'file' | 'dir'): void {
  if (typeof window === 'undefined' || !cwd || !path) return;
  const abs = resolveDocumentPath(cwd, path);
  window.dispatchEvent(
    new CustomEvent<FileReferenceRequest>(CHAT_REFERENCE_FILE_EVENT, {
      detail: { path: abs, kind },
    }),
  );
}
