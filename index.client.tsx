import type { PluginClientContext, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useAgent } from "@getpaseo/plugin/client";
import {
  assistantCommandMessageSchema,
  shouldClaimAssistantMessage,
  toJsonValue,
  userMessageSchema,
  type AssistantCommandMessageData,
  type UserMessageData,
} from "./shared/message";
import { imageMessageIdsRpc } from "./shared/rpc";
import { StatusPanel } from "./client/status-panel";
import { UserMessage } from "./client/user-message";
import { AssistantCommandMessage } from "./client/assistant-command-message";

function UserMessageRenderer({ item, agentId, timestamp, theme }: PluginTimelineItemProps<UserMessageData>) {
  return <UserMessage data={item.data} agentId={agentId} timestamp={timestamp} theme={theme} />;
}

function AssistantCommandMessageRenderer({ item, agentId, theme }: PluginTimelineItemProps<AssistantCommandMessageData>) {
  const agent = useAgent(agentId);
  const workspaceId = agent?.workspaceId ?? null;
  const cwd = agent?.cwd ?? null;
  return (
    <AssistantCommandMessage
      text={item.data.text}
      theme={theme}
      workspaceId={workspaceId}
      cwd={cwd}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  // Module 1: Agent Status panel in the Explorer (right) sidebar.
  client.addWorkspacePanel({
    id: "uip-status",
    title: "Agent Status",
    icon: "Activity",
    locations: ["explorer"],
    Component: StatusPanel,
  });

  // Module 2: user messages that carry images. The host drops `images` from
  // timeline rows (and from the items it feeds transformers), so no other
  // plugin can detect them. The set of image-carrying message ids is loaded
  // from the daemon up front; only those messages are claimed, and everything
  // else keeps its existing renderer (better-paseo, beautiful-chat).
  let imageMessageIds = new Set<string>();
  let removeUserTransformer: (() => void) | null = null;

  const registerUserTransformer = () => {
    removeUserTransformer?.();
    removeUserTransformer = client.addTimelineTransformer({
      id: "uip-user-message",
      query: { itemType: "user_message" },
      transform({ item }) {
        if (item.type !== "user_message") return undefined;
        if (!item.text.trim()) return undefined;
        const messageId = item.messageId ?? item.clientMessageId ?? null;
        if (!messageId || !imageMessageIds.has(messageId)) return undefined;
        return {
          items: [
            {
              type: "plugin" as const,
              kind: "uip-user-message",
              version: 1,
              data: toJsonValue({ text: item.text, messageId }),
            },
          ],
        };
      },
    });
  };

  client.addTimelineRenderer({
    kind: "uip-user-message",
    version: 1,
    schema: userMessageSchema,
    Component: UserMessageRenderer,
  });

  const refreshImageMessageIds = () => {
    client
      .rpc(imageMessageIdsRpc, {})
      .then((result) => {
        const next = new Set(result.ids);
        const changed =
          next.size !== imageMessageIds.size ||
          [...next].some((id) => !imageMessageIds.has(id));
        if (changed) {
          imageMessageIds = next;
          registerUserTransformer();
        }
      })
      .catch(() => {
        // No ids yet: claim nothing; other plugins keep rendering.
      });
  };
  refreshImageMessageIds();
  const imageIdsTimer = setInterval(refreshImageMessageIds, 10_000);

  // 模块 3：接管两类助手消息，其余回复保留宿主与其它插件（如 beautiful-chat / better-paseo）的原生渲染：
  // 1) 包含已闭合可执行 Shell 代码块的消息 -> 正文 + 可运行代码卡片；
  // 2) 含 LaTeX 公式的消息 -> 正文交给宿主 `Markdown`（带 KaTeX），避免被不认识公式的解析器原样吐出。
  // 两者都不含 `ui` / `app` 专用交互围栏（`shouldClaimAssistantMessage` 内部判定）。
  client.addTimelineTransformer({
    id: "uip-assistant-command-message",
    query: { itemType: "assistant_message" },
    transform({ item }) {
      if (item.type !== "assistant_message") return undefined;
      if (!item.text.trim()) return undefined;
      if (!shouldClaimAssistantMessage(item.text)) return undefined;
      return {
        items: [
          {
            type: "plugin" as const,
            kind: "uip-assistant-command-message",
            version: 1,
            data: toJsonValue({
              text: item.text,
              ...(item.messageId ? { messageId: item.messageId } : {}),
            }),
          },
        ],
      };
    },
  });
  client.addTimelineRenderer({
    kind: "uip-assistant-command-message",
    version: 1,
    schema: assistantCommandMessageSchema,
    Component: AssistantCommandMessageRenderer,
  });

  return () => {
    clearInterval(imageIdsTimer);
    removeUserTransformer?.();
  };
}
