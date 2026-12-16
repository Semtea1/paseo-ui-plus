import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatTerminalInput,
  hasLatexMath,
  hasShellBlock,
  isShellLanguage,
  shellFor,
  shouldClaimAssistantMessage,
  splitCodeBlocks,
} from "../shared/message.ts";

describe("splitCodeBlocks 与引用块/缩进代码块解析", () => {
  it("应正确解析引用块中的 PowerShell 代码块，不残留 > 前缀或尾行 >", () => {
    const md = [
      "> **使用提示**：如果你已经在主 Paseo 实例安装过 `paseo-nested-projects`，执行一次热重载即可启用新增的移除项目与工作区归档功能：",
      ">",
      "> ```powershell",
      "> paseo plugin reload paseo-nested-projects",
      "> ```",
    ].join("\n");

    assert.equal(hasShellBlock(md), true);
    assert.equal(shouldClaimAssistantMessage(md), true);

    const parts = splitCodeBlocks(md);
    assert.equal(parts.length, 2);
    assert.equal(parts[0].kind, "prose");
    if (parts[0].kind === "prose") {
      // 上方引用块末尾不应残留孤立的空 `>` 行
      assert.equal(
        parts[0].text,
        "> **使用提示**：如果你已经在主 Paseo 实例安装过 `paseo-nested-projects`，执行一次热重载即可启用新增的移除项目与工作区归档功能：",
      );
    }
    assert.equal(parts[1].kind, "code");
    if (parts[1].kind === "code") {
      assert.equal(parts[1].block.language, "powershell");
      assert.equal(parts[1].block.code, "paseo plugin reload paseo-nested-projects");
      assert.equal(parts[1].block.quoteDepth, 1);
      assert.equal(parts[1].block.closed, true);
    }
  });

  it("应正确处理嵌套引用块、块内空行与后续引用段落", () => {
    const md = [
      "> > 第一步：",
      "> >",
      "> > ```bash",
      "> > echo \"hello\" > out.txt",
      "> >",
      "> > cat out.txt",
      "> > ```",
      "> >",
      "> > 完成后查看输出。",
    ].join("\n");

    const parts = splitCodeBlocks(md);
    assert.equal(parts.length, 3);
    assert.deepEqual(parts[0], { kind: "prose", text: "> > 第一步：" });
    assert.deepEqual(parts[1], {
      kind: "code",
      block: {
        language: "bash",
        code: 'echo "hello" > out.txt\n\ncat out.txt',
        quoteDepth: 2,
        closed: true,
      },
    });
    assert.deepEqual(parts[2], { kind: "prose", text: "> > 完成后查看输出。" });
  });

  it("应正确处理列表项缩进代码块并保留代码内部缩进", () => {
    const md = [
      "1. 执行脚本：",
      "",
      "   ```bash",
      "   if [ -f a ]; then",
      "     echo ok",
      "   fi",
      "   ```",
      "",
      "2. 完成。",
    ].join("\r\n");

    const parts = splitCodeBlocks(md);
    assert.equal(parts.length, 3);
    assert.equal(parts[1].kind, "code");
    if (parts[1].kind === "code") {
      assert.equal(parts[1].block.code, "if [ -f a ]; then\n  echo ok\nfi");
      assert.equal(parts[1].block.quoteDepth, 0);
    }
  });

  it("引用块提前结束时应按 CommonMark 规则闭合内部围栏", () => {
    const md = [
      "> ```powershell",
      "> paseo plugin ls",
      "",
      "正文继续。",
    ].join("\n");

    const parts = splitCodeBlocks(md);
    assert.equal(parts.length, 2);
    assert.equal(parts[0].kind, "code");
    if (parts[0].kind === "code") {
      assert.equal(parts[0].block.code, "paseo plugin ls");
      assert.equal(parts[0].block.quoteDepth, 1);
    }
    assert.deepEqual(parts[1], { kind: "prose", text: "\n正文继续。" });
  });
});

describe("Mermaid、非 Shell 代码块、嵌套围栏与流式边界", () => {
  it("仅含 Mermaid 代码块或无语言代码块时不应接管消息", () => {
    const mermaidOnly = [
      "## 1. 主流程",
      "",
      "```mermaid",
      "flowchart TD",
      "  A --> B",
      "```",
      "",
      "```",
      "src/",
      "  client/",
      "```",
    ].join("\n");

    assert.equal(hasShellBlock(mermaidOnly), false);
    assert.equal(shouldClaimAssistantMessage(mermaidOnly), false);
  });

  it("消息同时含 Mermaid 与 Shell 代码块时，Mermaid 与 TS 原样留在 prose 给宿主 Markdown 渲染", () => {
    const mixed = [
      "## 1. 主流程",
      "",
      "```mermaid",
      "flowchart TD",
      "  A --> B",
      "```",
      "",
      "## 2. 热重载",
      "",
      "```powershell",
      "paseo plugin reload agent-ui-plus",
      "```",
      "",
      "```ts",
      "export const ok = true;",
      "```",
    ].join("\n");

    assert.equal(hasShellBlock(mixed), true);
    assert.equal(shouldClaimAssistantMessage(mixed), true);

    const parts = splitCodeBlocks(mixed);
    assert.equal(parts.length, 3);
    assert.equal(parts[0].kind, "prose");
    if (parts[0].kind === "prose") {
      assert.match(parts[0].text, /```mermaid\nflowchart TD\n  A --> B\n```/);
    }
    assert.equal(parts[1].kind, "code");
    if (parts[1].kind === "code") {
      assert.equal(parts[1].block.language, "powershell");
      assert.equal(parts[1].block.code, "paseo plugin reload agent-ui-plus");
    }
    assert.equal(parts[2].kind, "prose");
    if (parts[2].kind === "prose") {
      assert.match(parts[2].text, /```ts\nexport const ok = true;\n```/);
    }
  });

  it("4 反引号外层 markdown 示例内嵌 ```bash 不应误拆为可执行代码块", () => {
    const nested = [
      "````markdown",
      "```bash",
      "echo hello",
      "```",
      "````",
    ].join("\n");

    assert.equal(hasShellBlock(nested), false);
    const parts = splitCodeBlocks(nested);
    assert.equal(parts.length, 1);
    assert.equal(parts[0].kind, "prose");
    if (parts[0].kind === "prose") {
      assert.equal(parts[0].text, nested);
    }
  });

  it("行内三反引号与流式未闭合 Shell 块不应误拆或触发接管", () => {
    const inlineTicks = "请在消息中使用 ```bash 标记命令块。";
    assert.equal(hasShellBlock(inlineTicks), false);

    const streaming = "准备执行：\n```powershell\npaseo plugin ls";
    assert.equal(hasShellBlock(streaming), false);
    const parts = splitCodeBlocks(streaming);
    assert.equal(parts.length, 1);
    assert.equal(parts[0].kind, "prose");
  });

  it("包含 ui / app 交互式围栏时不抢占消息渲染权", () => {
    const genUi = [
      "```ui",
      '{"type":"card"}',
      "```",
      "",
      "```bash",
      "echo done",
      "```",
    ].join("\n");

    assert.equal(hasShellBlock(genUi), true);
    assert.equal(shouldClaimAssistantMessage(genUi), false);
  });
});

describe("hasLatexMath 与公式消息的接管", () => {
  it("应识别展示型与行内公式", () => {
    assert.equal(hasLatexMath("$$\\frac{a+b}{c-d}$$"), true);
    assert.equal(hasLatexMath("行内：$E = mc^2$，$a^2 + b^2 = c^2$"), true);
    assert.equal(hasLatexMath("设 $f:\\mathbb{R}^n \\to \\mathbb{R}$，则梯度存在"), true);
    assert.equal(hasLatexMath("$x$"), true);
    assert.equal(hasLatexMath("$$\n\\frac{a}{b}\n$$"), true);
    assert.equal(hasLatexMath("只有中文和标点，没有公式"), false);
    assert.equal(hasLatexMath("价格 $5 和 $10 都是美元"), false);
    assert.equal(hasLatexMath("价格 $5、$10、$15"), false);
    assert.equal(hasLatexMath("未闭合的 $$\\frac{1}{2"), false);
  });

  it("宿主不认的定界符不应让本插件白白认领", () => {
    // 实测：宿主 WASM 解析器只认 $ / $$，\\(...\\) 与 \\[...\\] 会原样保留
    assert.equal(hasLatexMath("行内官方定界符 \\(x_i\\)"), false);
    assert.equal(hasLatexMath("\\[ \\sum_{k=1}^{n} k^2 \\]"), false);
  });

  it("散文里的模板字符串与货币不应触发认领", () => {
    assert.equal(hasLatexMath("这里用 ${name} 插值，注意 ${a}/${b} 的写法"), false);
    assert.equal(hasLatexMath("取 ${process.env.HOME} 的值"), false);
    assert.equal(hasLatexMath("把 $HOME/bin 加到环境变量 $PATH 前面就好"), false);
    assert.equal(hasLatexMath("这个脚本收 $1 作为参数，$2 是输出路径"), false);
    // 以反斜杠开头的 LaTeX 仍算公式
    assert.equal(hasLatexMath("微元 ${\\rm d}x$"), true);
    assert.equal(hasLatexMath("除法 $a/b$"), true);
  });

  it("代码块与行内代码中的 $ 不应误判为公式", () => {
    const script = ["```bash", "echo $PATH $HOME", "curl -s $URL", "```"].join("\n");
    assert.equal(hasLatexMath(script), false);

    const inline = "用 `$BASH_VAR` 或 `$1` 取值";
    assert.equal(hasLatexMath(inline), false);

    const mixed = ["```powershell", "Get-ChildItem $env:USERPROFILE", "```", "", "公式：$x_i + y^2$"].join("\n");
    assert.equal(hasLatexMath(mixed), true);
  });

  it("含公式的助手消息由本插件接管（含无 Shell 块的情形）", () => {
    const mathOnly = ["求根公式：", "", "$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$"].join("\n");
    assert.equal(shouldClaimAssistantMessage(mathOnly), true);

    const plain = "这条回复里没有任何代码块或公式。";
    assert.equal(shouldClaimAssistantMessage(plain), false);

    const genUiWithMath = ["```ui", '{"type":"card"}', "```", "", "公式 $a^2$"].join("\n");
    assert.equal(shouldClaimAssistantMessage(genUiWithMath), false);
  });
});

describe("shellFor 与 formatTerminalInput", () => {
  it("应优先尊重显式围栏语言而不是被命令内容误判", () => {
    assert.equal(shellFor("git status", "powershell"), "powershell");
    assert.equal(shellFor("ls -la", "pwsh"), "powershell");
    assert.equal(shellFor("paseo plugin ls", "bash"), "bash");
    assert.equal(shellFor("paseo plugin ls", "sh"), "bash");
    assert.equal(shellFor("dir /b", "cmd"), "cmd");
    assert.equal(shellFor("Get-ChildItem", "shell"), "powershell");
    assert.equal(shellFor("curl -fsSL https://example.com | grep ok", "shell"), "bash");
    assert.equal(isShellLanguage(""), false);
    assert.equal(isShellLanguage("mermaid"), false);
    assert.equal(isShellLanguage("powershell"), true);
  });

  it("应将多行命令的 LF/CRLF 统一替换为 CR（\\r），避免 PSReadLine 触发 InsertLineAbove", () => {
    assert.equal(
      formatTerminalInput("paseo plugin reload paseo-nested-projects"),
      "paseo plugin reload paseo-nested-projects\r",
    );
    assert.equal(
      formatTerminalInput("\n  \npaseo plugin remove agent-ui-plus\r\npaseo plugin install .\n\n"),
      "paseo plugin remove agent-ui-plus\rpaseo plugin install .\r",
    );
    assert.equal(formatTerminalInput("   \n\r\n  "), "");
    // 确保输出结果中绝不含裸 LF (\n)
    assert.equal(formatTerminalInput("a\nb\nc").includes("\n"), false);
  });
});
