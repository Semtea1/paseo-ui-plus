import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Icon, Markdown, copyText, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc, useWorkspaceLayout, type PluginTabPlacement } from "@getpaseo/plugin/client";
import { terminalRunRpc } from "../shared/rpc";
import { splitCodeBlocks, shellFor, type CodeBlock } from "../shared/message";

interface CodeCardProps {
  block: CodeBlock;
  theme: PluginTheme;
  workspaceId: string | null;
  cwd: string | null;
}

/** 单个可执行 Shell 代码块卡片，提供复制与一键终端运行。 */
function CodeCard({ block, theme, workspaceId, cwd }: CodeCardProps) {
  const run = useRpc(terminalRunRpc);
  const layout = useWorkspaceLayout(workspaceId ?? "");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const code = block.code;
  const shell = shellFor(code, block.language);

  /** 在右侧 Explorer 下方分栏打开或复用终端标签页。 */
  const revealTerminal = (terminalId: string) => {
    const target = { panelId: "paseo/terminal", params: { terminalId } };
    const state = layout.get();
    const openTab = state.tabs.find((tab) => tab.panelId === "paseo/terminal");
    if (openTab) {
      layout.open(target);
      return;
    }
    const explorer = state.panes.find((pane) => pane.kind === "explorer");
    const placements: PluginTabPlacement[] = explorer
      ? [{ type: "split", paneId: explorer.id, side: "bottom" as const, size: 0.55 }]
      : [{ type: "beside" }];
    for (const placement of placements) {
      try {
        layout.open(target, { placement });
        return;
      } catch {
        // 尝试下一个布局位置
      }
    }
    try {
      layout.open(target);
    } catch {
      // 终端已创建，打开标签页为尽力而为
    }
  };

  const onCopy = () => {
    copyText(code)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
      })
      .catch((error: unknown) => {
        toast.error(String(error));
      });
  };

  const onRun = () => {
    if (!workspaceId) {
      toast.error("No workspace for this agent");
      return;
    }
    setBusy(true);
    run({ workspaceId, cwd, shell, command: code })
      .then((result) => {
        if (result.error || !result.terminalId) {
          toast.error(result.error ?? "Failed to create terminal");
          return;
        }
        revealTerminal(result.terminalId);
        toast.show(`Running in terminal (${shell})`, { variant: "success" });
      })
      .catch((error: unknown) => {
        toast.error(String(error));
      })
      .finally(() => setBusy(false));
  };

  const card = (
    <View
      style={{
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        overflow: "hidden",
      }}
    >
      {/* 卡片顶部栏：语言标识 + Copy / Run 操作 */}
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingVertical: 6,
          backgroundColor: theme.colors.surface2,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name="Terminal" size={12} color={theme.colors.foregroundMuted} />
          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: 11,
              fontFamily: "monospace",
              fontWeight: "500",
            }}
          >
            {block.language || shell}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Pressable
            onPress={onCopy}
            accessibilityLabel="Copy command"
            hitSlop={4}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 7,
              paddingVertical: 3,
              borderRadius: 5,
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <Icon
              name={copied ? "Check" : "Copy"}
              size={12}
              color={copied ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
            />
            <Text
              style={{
                color: copied ? theme.colors.statusSuccess : theme.colors.foregroundMuted,
                fontSize: 12,
                fontWeight: "500",
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Text>
          </Pressable>
          <Pressable
            onPress={onRun}
            disabled={busy}
            accessibilityLabel="Run command in a terminal"
            hitSlop={4}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 5,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
              opacity: busy ? 0.55 : pressed ? 0.7 : 1,
            })}
          >
            <Icon name="Play" size={11} color={busy ? theme.colors.foregroundMuted : theme.colors.accent} />
            <Text
              style={{
                color: busy ? theme.colors.foregroundMuted : theme.colors.accent,
                fontSize: 12,
                fontWeight: "600",
              }}
            >
              {busy ? "Running…" : "Run"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 代码正文区：支持横向滚动与自由框选 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 12,
          paddingVertical: 10,
          minWidth: "100%",
        }}
      >
        <Text
          selectable
          style={{
            color: theme.colors.foreground,
            fontFamily: "monospace",
            fontSize: 12.5,
            lineHeight: 19,
          }}
        >
          {code}
        </Text>
      </ScrollView>
    </View>
  );

  // 原文位于 Markdown 引用块内时，保留左侧引用竖线与缩进以维持视觉连贯
  if (block.quoteDepth > 0) {
    const levels = Math.min(block.quoteDepth, 3);
    let wrapped = card;
    for (let level = 0; level < levels; level += 1) {
      wrapped = (
        <View
          style={{
            borderLeftWidth: 3,
            borderLeftColor: theme.colors.border,
            paddingLeft: 12,
          }}
        >
          {wrapped}
        </View>
      );
    }
    return wrapped;
  }

  return card;
}

interface AssistantCommandMessageProps {
  text: string;
  theme: PluginTheme;
  workspaceId: string | null;
  cwd: string | null;
}

/** 含可执行 Shell 块的助手消息渲染器：普通文本与非 Shell 块（含 Mermaid）交由宿主 Markdown，Shell 块渲染为运行卡片。 */
export function AssistantCommandMessage({ text, theme, workspaceId, cwd }: AssistantCommandMessageProps) {
  const parts = splitCodeBlocks(text);
  return (
    <View style={{ gap: 8 }}>
      {parts.map((part, index) =>
        part.kind === "prose" ? (
          part.text.trim().length > 0 ? (
            <Markdown key={index}>{part.text}</Markdown>
          ) : null
        ) : (
          <CodeCard key={index} block={part.block} theme={theme} workspaceId={workspaceId} cwd={cwd} />
        ),
      )}
    </View>
  );
}
