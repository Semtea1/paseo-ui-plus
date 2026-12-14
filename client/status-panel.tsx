import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginPanelProps } from "@getpaseo/plugin/client";
import { useRpc, useWorkspaceLayout } from "@getpaseo/plugin/client";
import { contextBreakdownRpc, contextListRpc, mcpProbeRpc, mcpScanRpc, mcpTargetsRpc } from "../shared/rpc";

interface ContextAgent {
  agentId: string;
  title: string | null;
  model: string | null;
  status: string;
  updatedAt: string;
  provider: string;
  sessionId: string | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  contextWindowMaxTokens: number | null;
  contextWindowUsedTokens: number | null;
}

interface McpServerUsage {
  server: string;
  calls: number;
  failures: number;
  lastUsedAt: string | null;
  agents: Array<{ agentId: string; title: string | null; calls: number; failures: number; lastError: string | null; lastTool: string | null }>;
}

interface ProbeTarget {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  source: string;
}

const SEGMENT_COLORS = {
  cached: "#3b82f6",
  input: "#22c55e",
  output: "#eab308",
  free: "#2a2f37",
};

function formatTokens(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${Math.round(value / 1000)}K`;
  return String(value);
}

function relativeTime(iso: string | null): string {
  if (!iso) return "never";
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function SectionHeader({ title, theme }: { title: string; theme: { colors: { foreground: string } } }) {
  return (
    <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase", color: theme.colors.foreground, opacity: 0.5 }}>
      {title}
    </Text>
  );
}

function LegendRow({ color, label, value, theme }: { color: string; label: string; value: string; theme: { colors: { foreground: string; foregroundMuted: string } } }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: color }} />
      <Text style={{ fontSize: 12, color: theme.colors.foreground, flex: 1 }}>{label}</Text>
      <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>{value}</Text>
    </View>
  );
}

interface Breakdown {
  systemTokens: number | null;
  toolsTokens: number | null;
  inputTokens: number | null;
  cacheReadTokens: number | null;
  at: string | null;
  error: string | null;
}

function ContextBlock({ agent, theme }: { agent: ContextAgent; theme: PluginPanelProps<Record<string, never>>["theme"] }) {
  const breakdownRpc = useRpc(contextBreakdownRpc);
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);

  useEffect(() => {
    if (!agent.sessionId) {
      setBreakdown(null);
      return;
    }
    let cancelled = false;
    breakdownRpc({ sessionId: agent.sessionId })
      .then((result) => {
        if (!cancelled) setBreakdown(result);
      })
      .catch(() => {
        if (!cancelled) setBreakdown(null);
      });
    return () => {
      cancelled = true;
    };
  }, [agent.sessionId, breakdownRpc]);

  const max = agent.contextWindowMaxTokens ?? 0;
  const used = agent.contextWindowUsedTokens ?? (agent.inputTokens ?? 0) + (agent.outputTokens ?? 0);
  const free = Math.max(0, max - used);
  const total = Math.max(1, max);
  const pct = Math.round((used / total) * 100);
  const title = (agent.title ?? agent.agentId.slice(0, 8)).replace(/^https?:\/\//, "");
  const shortTitle = title.length > 26 ? `${title.slice(0, 26)}…` : title;

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: agent.status === "running" ? "#22c55e" : theme.colors.foregroundMuted }} />
        <Text style={{ fontSize: 13, fontWeight: "600", color: theme.colors.foreground, flex: 1 }} numberOfLines={1}>
          {shortTitle}
        </Text>
        <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
          {agent.status}
        </Text>
      </View>
      {agent.model ? (
        <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }} numberOfLines={1}>
          {agent.model}
        </Text>
      ) : null}
      {max > 0 ? (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 12, color: theme.colors.foreground }}>{pct}% used</Text>
            <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
              {formatTokens(used)} / {formatTokens(max)}
            </Text>
          </View>
          <View style={{ flexDirection: "row", height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: SEGMENT_COLORS.free }}>
            {breakdown && breakdown.systemTokens !== null && breakdown.toolsTokens !== null ? (
              <>
                <View style={{ width: `${Math.min(100, (Math.max(0, used - breakdown.systemTokens - breakdown.toolsTokens) / total) * 100)}%`, backgroundColor: SEGMENT_COLORS.cached }} />
                <View style={{ width: `${Math.min(100, (breakdown.systemTokens / total) * 100)}%`, backgroundColor: SEGMENT_COLORS.output }} />
                <View style={{ width: `${Math.min(100, (breakdown.toolsTokens / total) * 100)}%`, backgroundColor: SEGMENT_COLORS.input }} />
              </>
            ) : (
              <View style={{ width: `${Math.min(100, (used / total) * 100)}%`, backgroundColor: SEGMENT_COLORS.cached }} />
            )}
          </View>
          <View style={{ gap: 5 }}>
            {breakdown && breakdown.systemTokens !== null && breakdown.toolsTokens !== null ? (
              <>
                <LegendRow color={SEGMENT_COLORS.cached} label="Messages" value={formatTokens(Math.max(0, used - breakdown.systemTokens - breakdown.toolsTokens))} theme={theme} />
                <LegendRow color={SEGMENT_COLORS.output} label="System prompt" value={formatTokens(breakdown.systemTokens)} theme={theme} />
                <LegendRow color={SEGMENT_COLORS.input} label="Tools (MCP + built-in)" value={formatTokens(breakdown.toolsTokens)} theme={theme} />
                <LegendRow color={SEGMENT_COLORS.free} label="Free space" value={formatTokens(free)} theme={theme} />
              </>
            ) : (
              <>
                <LegendRow color={SEGMENT_COLORS.cached} label="Context used" value={formatTokens(used)} theme={theme} />
                <LegendRow color={SEGMENT_COLORS.free} label="Free space" value={formatTokens(free)} theme={theme} />
              </>
            )}
          </View>
        </View>
      ) : null}
      <View style={{ gap: 5, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 6, marginTop: 2 }}>
        <LegendRow color={SEGMENT_COLORS.input} label="Input (session total)" value={agent.inputTokens === null ? "—" : formatTokens(agent.inputTokens)} theme={theme} />
        <LegendRow color={SEGMENT_COLORS.output} label="Output (session total)" value={agent.outputTokens === null ? "—" : formatTokens(agent.outputTokens)} theme={theme} />
        {agent.inputTokens === null && agent.outputTokens === null && max === 0 ? (
          <Text style={{ fontSize: 11, color: theme.colors.foregroundMuted }}>No usage yet — fills in after the next turn.</Text>
        ) : null}
      </View>
    </View>
  );
}

function ServerBadge({ name, theme }: { name: string; theme: { colors: { surface2: string; border: string; foreground: string } } }) {
  return (
    <View
      style={{
        width: 18,
        height: 18,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: 10, fontWeight: "600", color: theme.colors.foreground }}>
        {name.slice(0, 1).toUpperCase()}
      </Text>
    </View>
  );
}

/** The Agent Status panel: context usage and MCP activity, in the Explorer sidebar. */
export function StatusPanel({ theme, workspaceId }: PluginPanelProps<Record<string, never>>) {
  const layout = useWorkspaceLayout(workspaceId);
  const focusedTabId = useWorkspaceLayout(workspaceId, (state) => state.focusedTabId);
  const contextList = useRpc(contextListRpc);
  const scan = useRpc(mcpScanRpc);
  const targets = useRpc(mcpTargetsRpc);
  const probe = useRpc(mcpProbeRpc);

  const [agents, setAgents] = useState<ContextAgent[]>([]);
  const [contextError, setContextError] = useState<string | null>(null);
  const [servers, setServers] = useState<McpServerUsage[]>([]);
  const [probeTargets, setProbeTargets] = useState<ProbeTarget[]>([]);
  const [probeState, setProbeState] = useState<Record<string, string>>({});

  const focusedProvider = (() => {
    const state = layout.get();
    const focusedTab = state.tabs.find((tab) => tab.id === focusedTabId);
    const focusedAgentId =
      focusedTab?.panelId === "paseo/agent" ? String(focusedTab.params.agentId) : null;
    if (!focusedAgentId) return null;
    return agents.find((agent) => agent.agentId === focusedAgentId)?.provider ?? null;
  })();

  const refresh = useCallback(() => {
    contextList({})
      .then((result) => {
        setAgents(result.agents);
        setContextError(result.error);
      })
      .catch((error: unknown) => setContextError(String(error)));
    scan({ limit: 200 }).then((result) => setServers(result.servers)).catch(() => setServers([]));
  }, [contextList, scan]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 20000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    targets({ provider: focusedProvider ?? "omp" })
      .then((result) => setProbeTargets(result.targets))
      .catch(() => setProbeTargets([]));
  }, [targets, focusedProvider]);

  const onProbe = (target: ProbeTarget) => {
    setProbeState((previous) => ({ ...previous, [target.name]: "probing…" }));
    probe({ command: target.command, args: target.args, env: target.env })
      .then((result) => {
        setProbeState((previous) => ({
          ...previous,
          [target.name]: result.ok ? `up · ${result.toolCount} tools` : (result.error ?? "failed"),
        }));
      })
      .catch((error: unknown) => {
        setProbeState((previous) => ({ ...previous, [target.name]: String(error) }));
      });
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: 14, gap: 18 }}>
      <View style={{ gap: 10 }}>
        <SectionHeader title="Context" theme={theme} />
        {contextError ? (
          <Text style={{ fontSize: 12, color: theme.colors.statusDanger }}>{contextError}</Text>
        ) : null}
        {(() => {
          if (contextError) return null;
          // Show the agent whose tab is focused; fall back to the most recent.
          const state = layout.get();
          const focusedTab = state.tabs.find((tab) => tab.id === focusedTabId);
          const focusedAgentId =
            focusedTab?.panelId === "paseo/agent" ? String(focusedTab.params.agentId) : null;
          const sorted = [...agents].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          const visible = focusedAgentId
            ? sorted.filter((agent) => agent.agentId === focusedAgentId)
            : sorted.slice(0, 1);
          if (visible.length === 0) {
            return (
              <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>No live agents.</Text>
            );
          }
          return visible.map((agent) => <ContextBlock key={agent.agentId} agent={agent} theme={theme} />);
        })()}
      </View>

      <View style={{ gap: 10 }}>
        <SectionHeader title="MCP servers" theme={theme} />
        {(() => {
          // Known servers (discovered for probing) merged with observed usage.
          const names = new Set<string>([...servers.map((s) => s.server), ...probeTargets.map((t) => t.name)]);
          const rows = [...names].map((name) => {
            const usage = servers.find((s) => s.server === name);
            const target = probeTargets.find((t) => t.name === name);
            return { name, usage, target };
          });
          if (rows.length === 0) {
            return (
              <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
                No MCP servers known on this host.
              </Text>
            );
          }
          return rows.map(({ name, usage, target }) => (
            <View key={name} style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <ServerBadge name={name} theme={theme} />
                <Text style={{ fontSize: 13, color: theme.colors.foreground, flex: 1 }} numberOfLines={1}>
                  {name}
                </Text>
                {usage ? (
                  <Text style={{ fontSize: 12, color: usage.failures > 0 ? theme.colors.statusDanger : theme.colors.foregroundMuted }}>
                    {usage.calls} · {relativeTime(usage.lastUsedAt)}
                  </Text>
                ) : (
                  <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>no calls yet</Text>
                )}
                {target ? (
                  <Pressable onPress={() => onProbe(target)}>
                    <Text style={{ fontSize: 12, color: theme.colors.accent }}>
                      {probeState[target.name] ?? "Test"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              {usage?.agents.map((agent) => (
                <Text key={agent.agentId} style={{ fontSize: 12, color: theme.colors.foregroundMuted, paddingLeft: 28 }} numberOfLines={2}>
                  {agent.title ?? agent.agentId.slice(0, 8)}: {agent.calls}
                  {agent.failures > 0 ? ` (${agent.failures} failed)` : ""}
                  {agent.lastTool ? ` · ${agent.lastTool}` : ""}
                </Text>
              ))}
            </View>
          ));
        })()}
      </View>
    </ScrollView>
  );
}
