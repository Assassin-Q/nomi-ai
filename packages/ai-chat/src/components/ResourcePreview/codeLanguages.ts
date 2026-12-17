import { css } from '@codemirror/lang-css';
import { go } from '@codemirror/lang-go';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { yaml } from '@codemirror/lang-yaml';
import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
  type StreamParser,
  type StringStream,
} from '@codemirror/language';
import { nginx } from '@codemirror/legacy-modes/mode/nginx';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import type { Extension } from '@codemirror/state';
import { tags } from '@lezer/highlight';

const stream =
  <State>(parser: StreamParser<State>) =>
  () =>
    StreamLanguage.define(parser);
/** 仅给配置与样式语言（YAML / JSON / CSS / TOML / HCL 等）的键与属性名上色，
 * 不放进全局主题，避免把 Go（含 fmt.Println）/ JS / TS / Python / Rust 的成员属性
 * 全部染成关键字强调色。 */
const propertyNameHighlight = syntaxHighlighting(
  HighlightStyle.define([{ tag: tags.propertyName, class: 'token property' }]),
);
/** YAML 语法把未加引号的标量（含数字与布尔）标成 content，全局主题不为 content 着色：
 * 它还会命中 XML 文本等其它语法，影响面太大。这里只随 YAML 语法补齐键名与裸值规则，
 * 裸值按字符串色显示，与 Markdown 代码块里的 YAML 观感一致。 */
const yamlHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.propertyName, class: 'token property' },
    { tag: tags.content, class: 'token string' },
  ]),
);
/** 忽略文件（.gitignore / .dockerignore 等）没有官方语法包，规则很小，自己分词：
 * 行首 # 是注释、行首 ! 是取反、* ? [...] 是通配符，其余按路径（字符串色）。 */
const ignoreStream: StreamParser<null> = {
  name: 'ignore',
  token(stream: StringStream) {
    if (stream.sol() && stream.peek() === '#') {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.sol() && stream.match('!')) return 'keyword';
    if (stream.match(/^[*?[\]]+/)) return 'keyword';
    if (stream.match(/^[^*?[\]\s]+/)) return 'string';
    stream.next();
    return null;
  },
};
interface IniStreamState {
  phase: 'start' | 'afterSection' | 'afterKey' | 'value';
}
/** .editorconfig / .gitconfig / .gitmodules 是 INI 形状（[节] + 键 = 值），properties 旧模式只给注释上色，
 * 节名与键名在主题里没有颜色，所以单独分词：注释灰色、节名与键名强调色、值字符串色；
 * 跳过首尾空白并识别 [节] 后与值后（引号外）的 # / ; 行尾注释。 */
const editorconfigStream: StreamParser<IniStreamState> = {
  name: 'editorconfig',
  startState: () => ({ phase: 'start' }),
  copyState: (state) => ({ phase: state.phase }),
  token(stream: StringStream, state: IniStreamState) {
    if (stream.sol()) state.phase = 'start';
    if (state.phase === 'start') {
      if (stream.eatSpace()) return null;
      if (stream.peek() === '#' || stream.peek() === ';') {
        stream.skipToEnd();
        return 'comment';
      }
      if (stream.match(/^\[[^\]]*\]/)) {
        state.phase = 'afterSection';
        return 'keyword';
      }
      if (stream.match(/^[^\s=:#;]+(?:[ \t]+[^\s=:#;]+)*/)) {
        state.phase = 'afterKey';
        return 'attribute';
      }
      stream.next();
      return null;
    }
    if (state.phase === 'afterSection') {
      if (stream.eatSpace()) return null;
      if (stream.peek() === '#' || stream.peek() === ';') {
        stream.skipToEnd();
        return 'comment';
      }
      stream.skipToEnd();
      return null;
    }
    if (state.phase === 'afterKey') {
      if (stream.eatSpace()) return null;
      if (stream.peek() === '=' || stream.peek() === ':') {
        stream.next();
        state.phase = 'value';
        return null;
      }
      if (stream.peek() === '#' || stream.peek() === ';') {
        stream.skipToEnd();
        return 'comment';
      }
      stream.skipToEnd();
      return null;
    }
    if (stream.eatSpace()) return null;
    if (stream.peek() === '#' || stream.peek() === ';') {
      stream.skipToEnd();
      return 'comment';
    }
    let quote: string | null = null;
    const start = stream.pos;
    while (!stream.eol()) {
      const ch = stream.peek()!;
      if (quote) {
        stream.next();
        if (ch === '\\' && !stream.eol()) stream.next();
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        stream.next();
        continue;
      }
      if (ch === '#' || ch === ';') break;
      stream.next();
    }
    while (
      stream.pos > start &&
      (stream.string[stream.pos - 1] === ' ' || stream.string[stream.pos - 1] === '\t')
    ) {
      stream.backUp(1);
    }
    if (stream.pos > start) return 'string';
    stream.next();
    return null;
  },
};
/** Tier 0 同步内置高频语法（保证常见语言与首屏契约在首次 commit 即完成渲染）。 */
const syncLanguages: Record<string, () => Extension> = {
  go,
  javascript,
  typescript: () => javascript({ typescript: true }),
  jsx: () => javascript({ jsx: true }),
  tsx: () => javascript({ jsx: true, typescript: true }),
  json: () => [json(), propertyNameHighlight],
  json5: () => javascript(),
  css: () => [css(), propertyNameHighlight],
  markdown,
  yaml: () => [yaml(), yamlHighlight],
  gitignore: stream(ignoreStream),
  editorconfig: stream(editorconfigStream),
  nginx: stream(nginx),
  swift: stream(swift),
};

/** Tier 1 长尾语法按需动态拆包加载，避免把 40+ 种语言全部打进 ResourcePreview 主 chunk。 */
const asyncLanguages: Record<string, () => Promise<Extension>> = {
  python: () => import('@codemirror/lang-python').then((m) => m.python()),
  rust: () => import('@codemirror/lang-rust').then((m) => m.rust()),
  java: () => import('@codemirror/lang-java').then((m) => m.java()),
  c: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  cpp: () => import('@codemirror/lang-cpp').then((m) => m.cpp()),
  php: () => import('@codemirror/lang-php').then((m) => m.php()),
  markup: () => import('@codemirror/lang-html').then((m) => m.html()),
  xml: () => import('@codemirror/lang-xml').then((m) => m.xml()),
  scss: () => import('@codemirror/lang-sass').then((m) => [m.sass(), propertyNameHighlight]),
  sass: () =>
    import('@codemirror/lang-sass').then((m) => [
      m.sass({ indented: true }),
      propertyNameHighlight,
    ]),
  less: () => import('@codemirror/lang-less').then((m) => [m.less(), propertyNameHighlight]),
  vue: () => import('@codemirror/lang-vue').then((m) => m.vue()),
  sql: () => import('@codemirror/lang-sql').then((m) => m.sql()),
  hcl: () => import('codemirror-lang-hcl').then((m) => [m.hcl(), propertyNameHighlight]),
  makefile: () => import('codemirror-lang-makefile').then((m) => m.makefile()),
  zig: () => import('codemirror-lang-zig').then((m) => m.zig()),
  ruby: () =>
    import('@codemirror/legacy-modes/mode/ruby').then((m) => StreamLanguage.define(m.ruby)),
  bash: () =>
    import('@codemirror/legacy-modes/mode/shell').then((m) => StreamLanguage.define(m.shell)),
  csharp: () =>
    import('@codemirror/legacy-modes/mode/clike').then((m) => StreamLanguage.define(m.csharp)),
  fsharp: () =>
    import('@codemirror/legacy-modes/mode/mllike').then((m) => StreamLanguage.define(m.fSharp)),
  kotlin: () =>
    import('@codemirror/legacy-modes/mode/clike').then((m) => StreamLanguage.define(m.kotlin)),
  scala: () =>
    import('@codemirror/legacy-modes/mode/clike').then((m) => StreamLanguage.define(m.scala)),
  objectivec: () =>
    import('@codemirror/legacy-modes/mode/clike').then((m) => StreamLanguage.define(m.objectiveC)),
  dart: () =>
    import('@codemirror/legacy-modes/mode/clike').then((m) => StreamLanguage.define(m.dart)),
  cmake: () =>
    import('@codemirror/legacy-modes/mode/cmake').then((m) => StreamLanguage.define(m.cmake)),
  docker: () =>
    import('@codemirror/legacy-modes/mode/dockerfile').then((m) =>
      StreamLanguage.define(m.dockerFile),
    ),
  ini: () =>
    import('@codemirror/legacy-modes/mode/properties').then((m) =>
      StreamLanguage.define(m.properties),
    ),
  properties: () =>
    import('@codemirror/legacy-modes/mode/properties').then((m) =>
      StreamLanguage.define(m.properties),
    ),
  toml: () =>
    import('@codemirror/legacy-modes/mode/toml').then((m) => [
      StreamLanguage.define(m.toml),
      propertyNameHighlight,
    ]),
  protobuf: () =>
    import('@codemirror/legacy-modes/mode/protobuf').then((m) => StreamLanguage.define(m.protobuf)),
  graphql: () =>
    import('@codemirror/legacy-modes/mode/sql').then((m) => StreamLanguage.define(m.gql)),
  lua: () => import('@codemirror/legacy-modes/mode/lua').then((m) => StreamLanguage.define(m.lua)),
  perl: () =>
    import('@codemirror/legacy-modes/mode/perl').then((m) => StreamLanguage.define(m.perl)),
  r: () => import('@codemirror/legacy-modes/mode/r').then((m) => StreamLanguage.define(m.r)),
  erlang: () =>
    import('@codemirror/legacy-modes/mode/erlang').then((m) => StreamLanguage.define(m.erlang)),
  haskell: () =>
    import('@codemirror/legacy-modes/mode/haskell').then((m) => StreamLanguage.define(m.haskell)),
  clojure: () =>
    import('@codemirror/legacy-modes/mode/clojure').then((m) => StreamLanguage.define(m.clojure)),
  lisp: () =>
    import('@codemirror/legacy-modes/mode/commonlisp').then((m) =>
      StreamLanguage.define(m.commonLisp),
    ),
  latex: () =>
    import('@codemirror/legacy-modes/mode/stex').then((m) => StreamLanguage.define(m.stex)),
  powershell: () =>
    import('@codemirror/legacy-modes/mode/powershell').then((m) =>
      StreamLanguage.define(m.powerShell),
    ),
  diff: () =>
    import('@codemirror/legacy-modes/mode/diff').then((m) => StreamLanguage.define(m.diff)),
};

const cache = new Map<string, Extension>();
const inflight = new Map<string, Promise<Extension>>();
export const codeLanguages = [...Object.keys(syncLanguages), ...Object.keys(asyncLanguages)];

const hasKey = (obj: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(obj, key);

export function hasSyncCodeLanguage(language: string): boolean {
  return (
    cache.has(language) || hasKey(syncLanguages, language) || !hasKey(asyncLanguages, language)
  );
}

export function codeLanguageSupport(language: string): Extension {
  let support = cache.get(language);
  if (!support) {
    support = syncLanguages[language]?.() ?? [];
    if (hasKey(syncLanguages, language)) cache.set(language, support);
  }
  return support;
}

export function loadCodeLanguageSupport(language: string): Promise<Extension> {
  const cached = cache.get(language);
  if (cached) return Promise.resolve(cached);
  if (hasKey(syncLanguages, language)) {
    return Promise.resolve(codeLanguageSupport(language));
  }
  const loader = asyncLanguages[language];
  if (!loader) return Promise.resolve([]);
  let pending = inflight.get(language);
  if (!pending) {
    pending = loader()
      .then((ext) => {
        cache.set(language, ext);
        inflight.delete(language);
        return ext;
      })
      .catch((err) => {
        inflight.delete(language);
        throw err;
      });
    inflight.set(language, pending);
  }
  return pending;
}
