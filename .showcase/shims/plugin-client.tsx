/**
 * Host-injected client hooks, stubbed for the offline screenshot harness.
 * Only the shapes the presentational path touches are provided.
 */
import { useCallback } from "react";
import type { PluginRpcContract } from "@getpaseo/plugin";
import type { ZodType, input as ZodInput, output as ZodOutput } from "zod";

/** A 4x4 red PNG, so the thumbnail path renders a real image offline. */
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFUlEQVR42mP8z8Dwn4GBgYGJAQwAHxcCAAbGqz0AAAAASUVORK5CYII=";

const scanResult = {
  servers: [
    {
      server: "plannotator-inbox",
      calls: 12,
      failures: 1,
      lastUsedAt: new Date(Date.now() - 14 * 60000).toISOString(),
      agents: [
        {
          agentId: "c194f5fe",
          title: "Explain plannotator and Paseo alternatives",
          calls: 9,
          failures: 0,
          lastError: null,
          lastTool: "send_message",
        },
        {
          agentId: "21c961ca",
          title: "ssh node4 server content",
          calls: 3,
          failures: 1,
          lastError: "Connection closed",
          lastTool: "read_thread",
        },
      ],
    },
    {
      server: "context7",
      calls: 4,
      failures: 0,
      lastUsedAt: new Date(Date.now() - 3 * 3600000).toISOString(),
      agents: [
        {
          agentId: "c194f5fe",
          title: "Explain plannotator and Paseo alternatives",
          calls: 4,
          failures: 0,
          lastError: null,
          lastTool: "resolve-library-id",
        },
      ],
    },
  ],
  scannedAgents: 6,
  error: null,
};

const responses: Record<string, (input: Record<string, unknown>) => unknown> = {
  "uip.image.read": () => ({
    dataUri: TINY_PNG,
    mime: "image/png",
    width: 2560,
    height: 1380,
    bytes: 402545,
    error: null,
  }),
  "uip.mcp.scan": () => scanResult,
  "uip.mcp.targets": () => ({
    targets: [
      { name: "plannotator-inbox", command: "plannotator.exe", args: ["inbox", "mcp"], env: {}, source: "plannotator" },
      { name: "filesystem", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem"], env: {}, source: "mcp-switchboard" },
    ],
    error: null,
  }),
  "uip.mcp.probe": () => ({ ok: true, serverName: "plannotator-inbox", toolCount: 10, tools: ["send_message"], error: null }),
  "uip.terminal.run": () => ({ terminalId: "term-1", error: null }),
  "uip.context.list": () => ({
    agents: [
      {
        agentId: "c194f5fe",
        title: "Explain plannotator and Paseo alternatives",
        model: "magpie/cdn-lezi-ai/glm-5.3",
        status: "running",
        inputTokens: 128400,
        cachedInputTokens: 96200,
        outputTokens: 4300,
        contextWindowMaxTokens: 200000,
        contextWindowUsedTokens: 131000,
      },
      {
        agentId: "21c961ca",
        title: "ssh node4 server content",
        model: "claude/aws-quick/smart",
        status: "idle",
        inputTokens: 42000,
        cachedInputTokens: 18000,
        outputTokens: 2100,
        contextWindowMaxTokens: 200000,
        contextWindowUsedTokens: 44500,
      },
    ],
    error: null,
  }),
  "uip.agent.images": () => ({
    images: [
      { id: "img-1", fileName: "image.png", mimeType: "image/png", size: 96431, path: "C:\\Users\\20312\\.paseo\\uploads\\upload_9be83901\\image.png" },
      { id: "img-2", fileName: "screenshot.png", mimeType: "image/png", size: 305135, path: "C:\\Users\\20312\\.paseo\\uploads\\upload_1796525353027\\screenshot.png" },
    ],
    error: null,
  }),
};

export function useRpc<InputSchema extends ZodType, OutputSchema extends ZodType>(
  contract: PluginRpcContract<InputSchema, OutputSchema>,
): (input: ZodInput<InputSchema>) => Promise<ZodOutput<OutputSchema>> {
  return useCallback(
    async (input: ZodInput<InputSchema>) => {
      const handler = responses[contract.name];
      if (!handler) throw new Error(`No mock for RPC ${contract.name}`);
      (window.__rpcCalls ??= []).push(contract.name);
      return handler(input as Record<string, unknown>) as ZodOutput<OutputSchema>;
    },
    [contract.name],
  );
}

export function useAgent() {
  return {
    id: "c194f5fe",
    workspaceId: "wks_2937d11d131e8890",
    cwd: "E:\\temp\\00_skills",
    title: "Showcase agent",
  };
}

export function useWorkspaceLayout() {
  return { open: () => undefined };
}
