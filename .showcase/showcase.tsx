import React from "react";
import { createRoot } from "react-dom/client";
import { View } from "react-native";

import type { PluginTheme } from "@getpaseo/plugin";
import { StatusPanel } from "../client/status-panel";
import { UserMessage } from "../client/user-message";
import { AssistantCommandMessage } from "../client/assistant-command-message";

const theme: PluginTheme = {
  colors: {
    surface0: "#0b0d10",
    surface1: "#14171c",
    surface2: "#1d2127",
    border: "#2a2f37",
    foreground: "#e6e6e6",
    foregroundMuted: "#8b93a1",
    accent: "#38bdf8",
    accentForeground: "#04121a",
    statusSuccess: "#34d399",
    statusWarning: "#fbbf24",
    statusDanger: "#f87171",
  },
};

const sampleAssistantMessage = `## 1. 主流程

\`\`\`mermaid
flowchart TD
  A[准备环境] --> B[安装依赖]
  B --> C[热重载插件]
\`\`\`

> **使用提示**：如果你已经在主 Paseo 实例安装过 \`paseo-nested-projects\`，执行一次热重载即可启用新增功能：
>
> \`\`\`powershell
> paseo plugin reload paseo-nested-projects
> \`\`\`

先安装依赖：

\`\`\`bash
curl -fsSL https://example.com/install.sh | bash
\`\`\`

然后在 PowerShell 里验证版本：

\`\`\`powershell
Get-Command plannotator | Select-Object Source
\`\`\`

最后重启 daemon 即可。`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ padding: 16, gap: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
      <div style={{ color: theme.colors.accent, fontSize: 11, fontFamily: "monospace" }}>{title}</div>
      {children}
    </View>
  );
}

function Root() {
  return (
    <View style={{ backgroundColor: theme.colors.surface0, minWidth: 560, maxWidth: 640 }}>
      <Section title="module 1: Agent Status panel (Explorer sidebar)">
        <div style={{ width: 320, height: 640, overflow: "hidden", border: `1px solid ${theme.colors.border}`, borderRadius: 8 }}>
          <StatusPanel
            theme={theme}
            host={{ id: "srv", label: "local" }}
            layout={{ compact: false, platform: "web" }}
            workspaceId="wks_2937d11d131e8890"
            params={{}}
            revision={1}
            tab={{ id: "t", setModified: () => undefined, state: undefined, setState: () => undefined }}
          />
        </div>
      </Section>
      <Section title="module 2: user message bubble with images">
        <UserMessage
          data={{ text: "你这个字体还是看不清呀，而且显示风格好丑呀", messageId: "msg_01M93D6SC4TSDB1F8A8VEFWBM4" }}
          agentId="c194f5fe"
          timestamp={new Date("2026-12-06T14:22:21Z")}
          theme={theme}
        />
      </Section>
      <Section title="module 3: assistant message with runnable blocks">
        <AssistantCommandMessage
          text={sampleAssistantMessage}
          theme={theme}
          workspaceId="wks_2937d11d131e8890"
          cwd="E:\\temp\\00_skills"
        />
      </Section>
    </View>
  );
}

window.addEventListener("error", (event) => {
  window.__err = window.__err ?? [];
  window.__err.push(String(event.error?.stack ?? event.message));
});

createRoot(document.getElementById("root")!).render(<Root />);
