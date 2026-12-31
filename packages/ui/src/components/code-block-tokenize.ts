export type CodeBlockTokenKind =
  | "com"
  | "str"
  | "kw"
  | "num"
  | "lit"
  | "fn"
  | "key"
  | "var";

export type CodeBlockToken = readonly [CodeBlockTokenKind | null, string];

/** Compact styled token tuple compatible with Shiki's FontStyle bitmask. */
export type CodeBlockStyledToken = readonly [
  text: string,
  color?: string,
  fontStyle?: number,
];

export type CodeBlockStyledLine = readonly CodeBlockStyledToken[];

type BuiltinLanguage = "js" | "json" | "bash" | "python";

const LANGUAGE_ALIASES: Record<string, BuiltinLanguage> = {
  ts: "js",
  tsx: "js",
  typescript: "js",
  js: "js",
  jsx: "js",
  javascript: "js",
  mjs: "js",
  cjs: "js",
  json: "json",
  jsonc: "json",
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  python: "python",
  py: "python",
};

const LANGUAGE_NAMES: Record<string, string> = {
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  mjs: "JavaScript",
  cjs: "JavaScript",
  json: "JSON",
  jsonc: "JSON",
  bash: "Bash",
  sh: "Shell",
  shell: "Shell",
  zsh: "Zsh",
  console: "Terminal",
  python: "Python",
  py: "Python",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  sql: "SQL",
  html: "HTML",
  css: "CSS",
  scss: "SCSS",
  xml: "XML",
  go: "Go",
  golang: "Go",
  rust: "Rust",
  rs: "Rust",
  java: "Java",
  cpp: "C++",
  "c++": "C++",
  c: "C",
  cs: "C#",
  csharp: "C#",
  "c#": "C#",
  swift: "Swift",
  kotlin: "Kotlin",
  kt: "Kotlin",
  ruby: "Ruby",
  rb: "Ruby",
  php: "PHP",
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  graphql: "GraphQL",
  gql: "GraphQL",
  proto: "Protobuf",
  protobuf: "Protobuf",
  markdown: "Markdown",
  md: "Markdown",
  diff: "Diff",
  powershell: "PowerShell",
  pwsh: "PowerShell",
  fish: "Fish",
  text: "Text",
  txt: "Text",
  plaintext: "Plain Text",
  plain: "Plain Text",
};

// Languages that represent source code, markup/styles, queries/schemas, build
// files, or structured config — these show line numbers by default. Prose,
// untagged blocks, shell/terminal sessions, logs, diffs, and diagrams omit them.
const CODE_LINE_NUMBER_LANGUAGES: ReadonlySet<string> = new Set([
  // Web / JS / TS
  "js",
  "javascript",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "typescript",
  "tsx",
  "mts",
  "cts",
  "html",
  "htm",
  "css",
  "scss",
  "sass",
  "less",
  "stylus",
  "vue",
  "svelte",
  "astro",
  "xml",
  "svg",
  "xsl",
  "xslt",
  "graphql",
  "gql",
  "wasm",
  "wat",
  // General-purpose & systems languages
  "py",
  "python",
  "pyi",
  "cython",
  "go",
  "golang",
  "rs",
  "rust",
  "java",
  "kt",
  "kotlin",
  "kts",
  "scala",
  "sc",
  "groovy",
  "gradle",
  "c",
  "h",
  "cpp",
  "c++",
  "cc",
  "cxx",
  "hpp",
  "hh",
  "hxx",
  "cs",
  "csharp",
  "c#",
  "fs",
  "fsharp",
  "f#",
  "vb",
  "swift",
  "objc",
  "objective-c",
  "objectivec",
  "m",
  "mm",
  "rb",
  "ruby",
  "php",
  "pl",
  "perl",
  "lua",
  "dart",
  "ex",
  "elixir",
  "exs",
  "erl",
  "erlang",
  "hs",
  "haskell",
  "ml",
  "ocaml",
  "clj",
  "clojure",
  "cljs",
  "lisp",
  "scheme",
  "racket",
  "r",
  "julia",
  "jl",
  "matlab",
  "zig",
  "nim",
  "v",
  "crystal",
  "cr",
  "d",
  "ada",
  "fortran",
  "f90",
  "cobol",
  "pascal",
  "delphi",
  "prolog",
  "sol",
  "solidity",
  "move",
  "cairo",
  "vyper",
  "asm",
  "nasm",
  "assembly",
  "glsl",
  "hlsl",
  "wgsl",
  "cuda",
  "cu",
  "opencl",
  "verilog",
  "sv",
  "systemverilog",
  "vhdl",
  "tcl",
  "awk",
  "sed",
  "jq",
  "vim",
  "viml",
  "vimscript",
  "elisp",
  "nix",
  "starlark",
  "bazel",
  "bzl",
  "cmake",
  "make",
  "makefile",
  "mk",
  "just",
  "justfile",
  "dockerfile",
  "docker",
  // Query / Schema / Structured Config
  "sql",
  "mysql",
  "postgres",
  "postgresql",
  "plsql",
  "tsql",
  "sqlite",
  "prisma",
  "proto",
  "protobuf",
  "thrift",
  "avro",
  "hcl",
  "terraform",
  "tf",
  "tfvars",
  "json",
  "jsonc",
  "json5",
  "jsonl",
  "ndjson",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "nginx",
  "apache",
  "caddy",
  "properties",
  "dotenv",
  "env",
  "kdl",
  "cue",
  "dhall",
  "reg",
  "plist",
  "bicep",
  "pulumi",
]);

/** Return whether the given language identifier should display line numbers by default. */
export function isCodeBlockLineNumberLanguage(language?: string): boolean {
  if (!language) return false;
  const normalized = language.trim().toLowerCase();
  if (!normalized) return false;
  return CODE_LINE_NUMBER_LANGUAGES.has(normalized);
}

const END = "(?![\\s\\S])";
const BLOCK_COMMENT = `\\/\\*[\\s\\S]*?(?:\\*\\/|${END})`;

// Rules are ordered by precedence: at any offset, the first matching group wins.
const TOKEN_RULES: Record<
  BuiltinLanguage,
  readonly [CodeBlockTokenKind, string][]
> = {
  js: [
    ["com", `\\/\\/[^\\n]*|${BLOCK_COMMENT}`],
    [
      "str",
      `"(?:[^"\\\\\\n]|\\\\.)*"?|'(?:[^'\\\\\\n]|\\\\.)*'?|\`(?:[^\`\\\\]|\\\\[\\s\\S])*\`?`,
    ],
    [
      "num",
      `\\b0[xXbBoO][\\da-fA-F_]+n?\\b|\\b\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?n?\\b`,
    ],
    ["lit", `\\b(?:true|false|null|undefined|NaN|Infinity)\\b`],
    [
      "kw",
      `\\b(?:abstract|as|async|await|break|case|catch|class|const|continue|debugger|declare|default|delete|do|else|enum|export|extends|finally|for|from|function|if|implements|import|in|instanceof|interface|keyof|let|new|of|private|protected|public|readonly|return|satisfies|static|super|switch|this|throw|try|type|typeof|var|void|while|with|yield)\\b`,
    ],
    ["fn", `(?<![\\w$])[A-Za-z_$][\\w$]*(?=\\s*\\()`],
  ],
  json: [
    ["com", `\\/\\/[^\\n]*|${BLOCK_COMMENT}`],
    ["key", `"(?:[^"\\\\\\n]|\\\\.)*"(?=\\s*:)`],
    ["str", `"(?:[^"\\\\\\n]|\\\\.)*"?`],
    ["num", `-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b`],
    ["lit", `\\b(?:true|false|null)\\b`],
  ],
  bash: [
    ["com", `(?<![^\\s;|&(])#[^\\n]*`],
    ["str", `"(?:[^"\\\\]|\\\\[\\s\\S])*"?|'[^']*'?`],
    ["var", `\\$\\{[^}\\n]*\\}?|\\$[A-Za-z_]\\w*|\\$[0-9@#?*$!-]`],
    [
      "kw",
      `\\b(?:if|then|else|elif|fi|for|in|do|done|while|until|case|esac|function|return|export|local|readonly|unset|exit)\\b`,
    ],
    // Command token: first word on a line or after |, ;, &, or $(, excluding NAME=value assignments.
    ["fn", `(?<=^[ \\t]*|[|;&(][ \\t]*)[A-Za-z_.\\/~][\\w.\\/~+-]*(?![\\w=])`],
  ],
  python: [
    ["com", `#[^\\n]*`],
    [
      "str",
      `(?:\\b[rRbBuUfF]{1,2})?(?:"""[\\s\\S]*?(?:"""|${END})|'''[\\s\\S]*?(?:'''|${END})|"(?:[^"\\\\\\n]|\\\\.)*"?|'(?:[^'\\\\\\n]|\\\\.)*'?)`,
    ],
    ["fn", `@[A-Za-z_][\\w.]*`],
    [
      "num",
      `\\b0[xXoObB][\\da-fA-F_]+\\b|\\b\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?j?\\b`,
    ],
    ["lit", `\\b(?:True|False|None|self|cls)\\b`],
    [
      "kw",
      `\\b(?:and|as|assert|async|await|break|case|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|match|nonlocal|not|or|pass|raise|return|try|while|with|yield)\\b`,
    ],
    ["fn", `\\b[A-Za-z_]\\w*(?=\\s*\\()`],
  ],
};

interface CompiledGrammar {
  re: RegExp;
  kinds: readonly CodeBlockTokenKind[];
}

const compiledGrammars = new Map<BuiltinLanguage, CompiledGrammar>();

function getGrammar(lang: BuiltinLanguage): CompiledGrammar {
  let compiled = compiledGrammars.get(lang);
  if (!compiled) {
    const rules = TOKEN_RULES[lang];
    compiled = {
      re: new RegExp(
        rules.map(([, pattern]) => `(${pattern})`).join("|"),
        "gm",
      ),
      kinds: rules.map(([kind]) => kind),
    };
    compiledGrammars.set(lang, compiled);
  }
  return compiled;
}

function resolveBuiltinLanguage(language?: string): BuiltinLanguage | null {
  if (!language) return null;
  return LANGUAGE_ALIASES[language.trim().toLowerCase()] ?? null;
}

/** Normalize CRLF/CR line endings and strip one trailing file newline for display. */
export function normalizeCodeForDisplay(code: string): string {
  return code.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}

/** Map common language identifiers to readable header labels. */
export function formatCodeLanguageName(language?: string): string {
  if (!language) return "";
  const trimmed = language.trim();
  if (!trimmed) return "";
  return LANGUAGE_NAMES[trimmed.toLowerCase()] ?? trimmed;
}

function tokenize(
  text: string,
  lang: BuiltinLanguage | null,
): CodeBlockToken[] {
  if (!lang || !text) return [[null, text]];
  const { re, kinds } = getGrammar(lang);
  re.lastIndex = 0;

  const tokens: CodeBlockToken[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text))) {
    if (!match[0]) {
      re.lastIndex += 1;
      continue;
    }
    if (match.index > cursor) {
      tokens.push([null, text.slice(cursor, match.index)]);
    }
    const groupIndex = match.findIndex(
      (value, index) => index > 0 && value !== undefined,
    );
    tokens.push([kinds[groupIndex - 1] ?? null, match[0]]);
    cursor = match.index + match[0].length;
  }

  if (cursor < text.length) {
    tokens.push([null, text.slice(cursor)]);
  }
  return tokens;
}

/**
 * Tokenize source code into display lines using the built-in lightweight
 * colorizer. Multi-line strings and comments keep their token kind per line.
 */
export function tokenizeCodeToLines(
  displayCode: string,
  language?: string,
): readonly (readonly CodeBlockToken[])[] {
  const tokens = tokenize(displayCode, resolveBuiltinLanguage(language));
  const lines: CodeBlockToken[][] = [[]];
  for (const [kind, text] of tokens) {
    const parts = text.split("\n");
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) lines.push([]);
      const part = parts[i];
      if (part) {
        lines[lines.length - 1].push([kind, part]);
      }
    }
  }
  return lines;
}
