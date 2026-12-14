import { z } from "zod";
import type { JsonValue } from "@getpaseo/protocol/agent-types";

/** 可直接运行并展示 Run 按钮的明确 Shell 围栏语言分组。 */
const POWERSHELL_LANGUAGES = new Set(["powershell", "ps1", "pwsh"]);
const BASH_LANGUAGES = new Set(["bash", "sh", "zsh"]);
const CMD_LANGUAGES = new Set(["cmd", "bat", "batch", "dos"]);
const GENERIC_SHELL_LANGUAGES = new Set(["shell"]);

/** 所有视为可执行 Shell 代码块的语言集合（不含空语言，避免误把目录树/日志/纯文本块当命令）。 */
const SHELL_LANGUAGES = new Set([
  ...POWERSHELL_LANGUAGES,
  ...BASH_LANGUAGES,
  ...CMD_LANGUAGES,
  ...GENERIC_SHELL_LANGUAGES,
]);

/** 由专用插件接管的交互式 UI 围栏语言，命中时不抢占整条消息的渲染权。 */
const RESERVED_UI_LANGUAGES = new Set(["ui", "app"]);

/** 终端运行支持的 Shell 类型。 */
export type ShellKind = "powershell" | "bash" | "cmd";

/** 解析出的可执行围栏代码块。 */
export interface CodeBlock {
  language: string;
  code: string;
  /** 代码块所在的 Markdown 引用块嵌套层级（0 表示普通顶层，1 表示 `> ` 内，以此类推）。 */
  quoteDepth: number;
  /** 围栏是否已闭合。 */
  closed: boolean;
}

/** 消息切分结果：普通 Markdown 文本段或可执行 Shell 代码块。 */
export type MessagePart =
  | { kind: "prose"; text: string }
  | { kind: "code"; block: CodeBlock };

interface OpenFence {
  fenceChar: "`" | "~";
  fenceLen: number;
  indentWidth: number;
  quoteDepth: number;
  language: string;
  codeLines: string[];
  rawLines: string[];
}

/** 剥离行首的 Markdown 引用块前缀（`>` 及可选 1 个空格），可限制最大剥离层数。 */
function stripBlockquotePrefix(line: string, maxDepth?: number): { depth: number; rest: string } {
  let depth = 0;
  let rest = line;
  while (maxDepth === undefined || depth < maxDepth) {
    const match = /^ {0,3}> ?/.exec(rest);
    if (!match) break;
    depth += 1;
    rest = rest.slice(match[0].length);
  }
  return { depth, rest };
}

/** 计算字符串前导空白的列宽（Tab 按 4 列折算）。 */
function measureIndentWidth(whitespace: string): number {
  let width = 0;
  for (const ch of whitespace) {
    width += ch === "\t" ? 4 : 1;
  }
  return width;
}

/** 剥离代码行中与开启围栏对齐的前导缩进（最多剥离 indentWidth 列，保留额外缩进）。 */
function stripLeadingIndent(line: string, indentWidth: number): string {
  if (indentWidth <= 0) return line;
  let removed = 0;
  let index = 0;
  while (index < line.length && removed < indentWidth) {
    const ch = line[index];
    if (ch === " ") {
      removed += 1;
      index += 1;
    } else if (ch === "\t") {
      removed += 4;
      index += 1;
    } else {
      break;
    }
  }
  return line.slice(index);
}

/** 解析开启围栏行（支持 ``` 与 ~~~，且反引号围栏的 info string 不允许再包含反引号）。 */
function parseOpeningFence(
  rest: string,
): { fenceChar: "`" | "~"; fenceLen: number; indentWidth: number; language: string } | null {
  const match = /^([ \t]*)(`{3,}|~{3,})([^\r\n]*)$/.exec(rest);
  if (!match) return null;
  const fenceChar = match[2][0] as "`" | "~";
  const info = match[3];
  if (fenceChar === "`" && info.includes("`")) return null;
  const language = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return {
    fenceChar,
    fenceLen: match[2].length,
    indentWidth: measureIndentWidth(match[1]),
    language,
  };
}

/** 判断一行（已剥离引用前缀）是否为匹配当前开启围栏的闭合行。 */
function isClosingFence(rest: string, fenceChar: "`" | "~", fenceLen: number): boolean {
  const trimmed = rest.replace(/^[ \t]+/, "").replace(/[ \t]+$/, "");
  if (trimmed.length < fenceLen) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== fenceChar) return false;
  }
  return true;
}

/** 判断某行是否仅由引用块标记与空白组成（如 `>` 或 `> > `）。 */
function isEmptyBlockquoteLine(line: string): boolean {
  const { depth, rest } = stripBlockquotePrefix(line);
  return depth > 0 && rest.trim().length === 0;
}

/** 裁掉代码块首尾的纯空白行，保留代码正文内部的空行与缩进。 */
function trimBlankEdgeLines(lines: string[]): string {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim().length === 0) start += 1;
  while (end > start && lines[end - 1].trim().length === 0) end -= 1;
  return lines.slice(start, end).join("\n");
}

/** 判断给定围栏语言是否属于可运行的 Shell 语言。 */
export function isShellLanguage(language: string): boolean {
  return SHELL_LANGUAGES.has(language.trim().toLowerCase());
}

/**
 * 内部通用扫描：按行解析全部围栏代码块（支持引用块嵌套、列表缩进、多反引号嵌套、CRLF），
 * 仅将已闭合且非空的 Shell 代码块拆分为 `code`，其余代码块（如 mermaid/ts/json 等）
 * 原样保留在 `prose` 中交由宿主 Markdown 渲染。
 */
function parseMessage(text: string): { parts: MessagePart[]; hasReservedUiBlock: boolean } {
  const lines = text.split(/\r?\n/);
  const parts: MessagePart[] = [];
  let proseLines: string[] = [];
  let openFence: OpenFence | null = null;
  let trimNextLeadingQuoteBlanks = false;
  let hasReservedUiBlock = false;

  const flushProse = (trimTrailingQuoteBlanks: boolean) => {
    if (trimTrailingQuoteBlanks) {
      while (proseLines.length > 0 && isEmptyBlockquoteLine(proseLines[proseLines.length - 1])) {
        proseLines.pop();
      }
    }
    if (proseLines.length > 0) {
      const joined = proseLines.join("\n");
      if (joined.trim().length > 0) {
        parts.push({ kind: "prose", text: joined });
      }
      proseLines = [];
    }
  };

  const finalizeFence = (closed: boolean) => {
    if (!openFence) return;
    const fence = openFence;
    openFence = null;

    if (RESERVED_UI_LANGUAGES.has(fence.language)) {
      hasReservedUiBlock = true;
    }

    const code = trimBlankEdgeLines(fence.codeLines);
    const runnable = closed && isShellLanguage(fence.language) && code.trim().length > 0;

    if (runnable) {
      // 拆出引用块内的可执行代码卡片前，裁掉上方引用块末尾孤立的空 `>` 分隔行
      flushProse(fence.quoteDepth > 0);
      parts.push({
        kind: "code",
        block: {
          language: fence.language,
          code,
          quoteDepth: fence.quoteDepth,
          closed: true,
        },
      });
      trimNextLeadingQuoteBlanks = fence.quoteDepth > 0;
    } else {
      // 非 Shell 代码块（如 mermaid、ts、json、未闭合流式块）原封不动保留给原生 Markdown 渲染
      proseLines.push(...fence.rawLines);
      trimNextLeadingQuoteBlanks = false;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (openFence) {
      if (openFence.quoteDepth > 0) {
        const { depth, rest } = stripBlockquotePrefix(line, openFence.quoteDepth);
        if (depth < openFence.quoteDepth) {
          // 引用块已结束，按 CommonMark 规则先闭合内部围栏，再重新处理当前行
          finalizeFence(true);
          i -= 1;
          continue;
        }
        openFence.rawLines.push(line);
        if (isClosingFence(rest, openFence.fenceChar, openFence.fenceLen)) {
          finalizeFence(true);
        } else {
          openFence.codeLines.push(stripLeadingIndent(rest, openFence.indentWidth));
        }
      } else {
        openFence.rawLines.push(line);
        if (isClosingFence(line, openFence.fenceChar, openFence.fenceLen)) {
          finalizeFence(true);
        } else {
          openFence.codeLines.push(stripLeadingIndent(line, openFence.indentWidth));
        }
      }
      continue;
    }

    const { depth, rest } = stripBlockquotePrefix(line);
    const opening = parseOpeningFence(rest);
    if (opening) {
      openFence = {
        fenceChar: opening.fenceChar,
        fenceLen: opening.fenceLen,
        indentWidth: opening.indentWidth,
        quoteDepth: depth,
        language: opening.language,
        codeLines: [],
        rawLines: [line],
      };
      continue;
    }

    // 紧跟在引用块代码卡片后的孤立空 `>` 行无需保留，避免下方引用段落顶部出现多余空白
    if (trimNextLeadingQuoteBlanks && isEmptyBlockquoteLine(line)) {
      continue;
    }
    trimNextLeadingQuoteBlanks = false;
    proseLines.push(line);
  }

  // 文本结束仍未闭合的围栏（如流式输出中途）按未闭合处理，原样回退到 prose 渲染
  if (openFence) {
    finalizeFence(false);
  }
  flushProse(false);

  return { parts, hasReservedUiBlock };
}

/** 将 Markdown 消息切分为普通文本段（含非 Shell 代码块）与可执行 Shell 代码块。 */
export function splitCodeBlocks(text: string): MessagePart[] {
  return parseMessage(text).parts;
}

/** 判断消息中是否包含至少一个已闭合且非空的可运行 Shell 代码块。 */
export function hasShellBlock(text: string): boolean {
  return parseMessage(text).parts.some((part) => part.kind === "code");
}

/** 判断是否应由本插件接管该助手消息的渲染（含可执行 Shell 块且不含专用交互 UI 块）。 */
export function shouldClaimAssistantMessage(text: string): boolean {
  const parsed = parseMessage(text);
  if (parsed.hasReservedUiBlock) return false;
  return parsed.parts.some((part) => part.kind === "code");
}

const POWERSHELL_HINTS = /(^|\s)(Get-\w+|Set-\w+|New-\w+|Remove-\w+|Write-Host|Write-Output|\$env:|Invoke-\w+)/;
const BASH_HINTS = /(^|\s)(grep|sed|awk|curl|wget|export|sudo|chmod|chown|source|cat|head|tail|ls|ln|rm|cp|mv|mkdir|touch|which|find|xargs|tar|gzip|gunzip|ssh|scp)\b/;

/**
 * 为代码块选择目标 Shell：
 * 优先严格遵守围栏显式声明的语言（powershell/bash/cmd），
 * 仅对模糊标签（如 `shell`）再按命令语法特征推断，默认回退 PowerShell。
 */
export function shellFor(code: string, language = ""): ShellKind {
  const lang = language.trim().toLowerCase();
  if (POWERSHELL_LANGUAGES.has(lang)) return "powershell";
  if (BASH_LANGUAGES.has(lang)) return "bash";
  if (CMD_LANGUAGES.has(lang)) return "cmd";
  if (POWERSHELL_HINTS.test(code)) return "powershell";
  if (BASH_HINTS.test(code)) return "bash";
  return "powershell";
}

/** 规范化待写入交互式终端的命令：去除首尾空行，并将 LF/CRLF 统一替换为 CR（`\r`），避免 Windows PSReadLine 将 `\n` 当作 Ctrl+Enter（InsertLineAbove）导致多行倒置。 */
export function formatTerminalInput(command: string): string {
  const normalized = command.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  while (lines.length > 0 && lines[0].trim().length === 0) lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim().length === 0) lines.pop();
  if (lines.length === 0) return "";
  return `${lines.join("\r")}\r`;
}

/** 守护进程持久化时间线中单条用户上传图片的结构。 */
export const uploadedImageSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number(),
  path: z.string(),
});

export type UploadedImage = z.infer<typeof uploadedImageSchema>;

/** 用户消息插件项载荷（宿主会剥离图片字段，渲染时通过 messageId 向服务端查询）。 */
export const userMessageSchema = z.object({
  text: z.string(),
  messageId: z.string().nullable(),
});

export type UserMessageData = z.infer<typeof userMessageSchema>;

/** 含可执行命令行代码块的助手消息插件项载荷。 */
export const assistantCommandMessageSchema = z.object({
  text: z.string(),
  messageId: z.string().optional(),
});

export type AssistantCommandMessageData = z.infer<typeof assistantCommandMessageSchema>;

export function toJsonValue(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}
