import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** Read an image file on the daemon host and return it as a data URI. */
export const imageReadRpc = defineRpc({
  name: "uip.image.read",
  input: z.object({
    path: z.string(),
  }),
  output: z.object({
    dataUri: z.string().nullable(),
    mime: z.string().nullable(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    bytes: z.number().nullable(),
    error: z.string().nullable(),
  }),
});

/** Look up the images of one persisted user message (the host drops them from rows). */
export const agentImagesRpc = defineRpc({
  name: "uip.agent.images",
  input: z.object({
    agentId: z.string(),
    messageId: z.string(),
  }),
  output: z.object({
    images: z.array(
      z.object({
        id: z.string(),
        fileName: z.string(),
        mimeType: z.string(),
        size: z.number(),
        path: z.string(),
      }),
    ),
    error: z.string().nullable(),
  }),
});

/** Context and usage for live agents, from their snapshots. */
export const contextListRpc = defineRpc({
  name: "uip.context.list",
  input: z.object({}),
  output: z.object({
    agents: z.array(
      z.object({
        agentId: z.string(),
        title: z.string().nullable(),
        model: z.string().nullable(),
        status: z.string(),
        updatedAt: z.string(),
        provider: z.string(),
        sessionId: z.string().nullable(),
        inputTokens: z.number().nullable(),
        cachedInputTokens: z.number().nullable(),
        outputTokens: z.number().nullable(),
        contextWindowMaxTokens: z.number().nullable(),
        contextWindowUsedTokens: z.number().nullable(),
      }),
    ),
    error: z.string().nullable(),
  }),
});

/** Context composition for one session, from the Magpie gateway's request log. */
export const contextBreakdownRpc = defineRpc({
  name: "uip.context.breakdown",
  input: z.object({
    sessionId: z.string(),
  }),
  output: z.object({
    systemTokens: z.number().nullable(),
    toolsTokens: z.number().nullable(),
    inputTokens: z.number().nullable(),
    cacheReadTokens: z.number().nullable(),
    at: z.string().nullable(),
    error: z.string().nullable(),
  }),
});

/** Message ids (all agents) whose persisted user messages carry images. */
export const imageMessageIdsRpc = defineRpc({
  name: "uip.image.messageids",
  input: z.object({}),
  output: z.object({
    ids: z.array(z.string()),
    error: z.string().nullable(),
  }),
});

export interface McpServerUsage {
  server: string;
  agents: Array<{
    agentId: string;
    title: string | null;
    calls: number;
    failures: number;
    lastUsedAt: string | null;
    lastError: string | null;
    lastTool: string | null;
  }>;
  calls: number;
  failures: number;
  lastUsedAt: string | null;
}

/** Scan the timelines of live agents for MCP tool calls and aggregate per server. */
export const mcpScanRpc = defineRpc({
  name: "uip.mcp.scan",
  input: z.object({
    limit: z.number().int().min(10).max(500).default(100),
  }),
  output: z.object({
    servers: z.array(
      z.object({
        server: z.string(),
        agents: z.array(
          z.object({
            agentId: z.string(),
            title: z.string().nullable(),
            calls: z.number(),
            failures: z.number(),
            lastUsedAt: z.string().nullable(),
            lastError: z.string().nullable(),
            lastTool: z.string().nullable(),
          }),
        ),
        calls: z.number(),
        failures: z.number(),
        lastUsedAt: z.string().nullable(),
      }),
    ),
    scannedAgents: z.number(),
    error: z.string().nullable(),
  }),
});

/** Probe one stdio MCP server: spawn it, initialize, list tools, kill it. */
export const mcpProbeRpc = defineRpc({
  name: "uip.mcp.probe",
  input: z.object({
    command: z.string(),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
  }),
  output: z.object({
    ok: z.boolean(),
    serverName: z.string().nullable(),
    toolCount: z.number().nullable(),
    tools: z.array(z.string()).default([]),
    error: z.string().nullable(),
  }),
});

/** Known probe targets discovered on this host (switchboard settings, plannotator). */
export const mcpTargetsRpc = defineRpc({
  name: "uip.mcp.targets",
  input: z.object({
    provider: z.string(),
  }),
  output: z.object({
    targets: z.array(
      z.object({
        name: z.string(),
        command: z.string(),
        args: z.array(z.string()).default([]),
        env: z.record(z.string(), z.string()).default({}),
        source: z.string(),
      }),
    ),
    error: z.string().nullable(),
  }),
});

/** 在指定工作区创建终端并执行命令。 */
export const terminalRunRpc = defineRpc({
  name: "uip.terminal.run",
  input: z.object({
    workspaceId: z.string(),
    cwd: z.string().nullable(),
    shell: z.enum(["powershell", "bash", "cmd"]),
    command: z.string(),
  }),
  output: z.object({
    terminalId: z.string().nullable(),
    error: z.string().nullable(),
  }),
});
