import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, copyText } from "@getpaseo/plugin/client/ui";
import type { PluginTheme } from "@getpaseo/plugin";
import type { UserMessageData } from "../shared/message";
import { UserMessageImages } from "./user-image-message";

interface UserMessageProps {
  data: UserMessageData;
  agentId: string;
  timestamp: Date;
  theme: PluginTheme;
}

function formatClock(date: Date): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

/** A user message: its images above a rounded text bubble with timestamp and copy. */
export function UserMessage({ data, agentId, timestamp, theme }: UserMessageProps) {
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    void copyText(data.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <View style={{ gap: 10, alignItems: "flex-end" }}>
      <UserMessageImages agentId={agentId} messageId={data.messageId} theme={theme} />
      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderRadius: 14,
          borderTopRightRadius: 4,
          paddingHorizontal: 14,
          paddingVertical: 10,
          alignSelf: "flex-end",
          maxWidth: "92%",
        }}
      >
        {data.text.trim().length > 0 ? (
          <Text style={{ color: theme.colors.foreground, fontSize: 14, lineHeight: 21 }}>{data.text}</Text>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{formatClock(timestamp)}</Text>
          <Pressable onPress={onCopy} accessibilityLabel="Copy message" hitSlop={6}>
            <Icon name={copied ? "Check" : "Copy"} size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}
