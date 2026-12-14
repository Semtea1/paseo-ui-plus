import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { open, stat, readFile, readdir } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { formatTerminalInput, type ShellKind } from "./shared/message";
import {
  agentImagesRpc,
  contextBreakdownRpc,
  contextListRpc,
  imageMessageIdsRpc,
  imageReadRpc,
  mcpProbeRpc,
  mcpScanRpc,
  mcpTargetsRpc,
  terminalRunRpc,
} from "./shared/rpc";

/** Image types worth inlining, and the mime each one needs in its data URI. */
const IMAGE_MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  avif: "image/avif",
  ico: "image/x-icon",
};

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

interface ImageDimensions {
  width: number;
  height: number;
}

/** PNG/JPEG/GIF/WebP/BMP header size readers: dimensions or null. */
function readImageSize(bytes: Buffer, ext: string): ImageDimensions | null {
  try {
    if (ext === "png" && bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    }
    if ((ext === "jpg" || ext === "jpeg") && bytes.length >= 20 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) { offset += 1; continue; }
        const marker = bytes[offset + 1];
        const length = bytes.readUInt16BE(offset + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
        }
        offset += 2 + length;
      }
      return null;
    }
    if (ext === "gif" && bytes.length >= 10 && bytes.toString("ascii", 0, 3) === "GIF") {
      return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
    }
    if (ext === "bmp" && bytes.length >= 26 && bytes.toString("ascii", 0, 2) === "BM") {
      return { width: bytes.readInt32LE(18), height: Math.abs(bytes.readInt32LE(22)) };
    }
    if (ext === "webp" && bytes.length >= 30 && bytes.toString("ascii", 0, 4) === "RIFF") {
      const format = bytes.toString("ascii", 12, 16);
      if (format === "VP8X") {
        const w = 1 + ((bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) & 0xffffff);
        const h = 1 + ((bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) & 0xffffff);
        return { width: w, height: h };
      }
      if (format === "VP8 ") {
        return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
      }
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Parse a tool-call name into its MCP server and tool, or null.
 * OMP records MCP calls as "<server> / <tool>"; Claude-style is
 * "mcp__<server>__<tool>". */
function mcpServerOf(toolName: string): { server: string; tool: string } | null {
  if (toolName.startsWith("mcp__")) {
    const parts = toolName.split("__");
    if (parts.length < 3) return null;
    return { server: parts[1], tool: parts.slice(2).join("__") };
  }
  const slash = toolName.indexOf(" / ");
  if (slash > 0 && slash + 3 < toolName.length) {
    return { server: toolName.slice(0, slash), tool: toolName.slice(slash + 3) };
  }
  return null;
}

function errorText(error: unknown): string | null {
  if (error === null || error === undefined) return null;
  if (typeof error === "string") return error.slice(0, 300);
  try {
    return JSON.stringify(error).slice(0, 300);
  } catch {
    return String(error).slice(0, 300);
  }
}

interface ProbeTarget {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  source: string;
}

interface PersistedImage {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  path: string;
}

/** Per-agent cache of persisted user messages that carry images. */
const agentImageIndex = new Map<string, { at: number; messages: Map<string, PersistedImage[]> }>();
const AGENT_IMAGE_INDEX_TTL_MS = 60_000;

function readImageMessagesFromDb(agentId: string): Map<string, PersistedImage[]> {
  // Lazy import: node:sqlite exists on the daemon's Node 24 runtime; keep the
  // require inside the function so a missing module degrades to a rethrow,
  // not a plugin load failure.
  const { DatabaseSync } = require("node:sqlite") as {
    DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => {
      prepare: (sql: string) => { all: (...args: unknown[]) => Array<{ row: string }> };
      close: () => void;
    };
  };
  const dbPath = resolve(homedir(), ".paseo/paseo.db");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const statement = db.prepare(
      "SELECT tr.row AS row FROM timeline_rows tr " +
        "JOIN timeline_scopes ts ON tr.scope_id = ts.id " +
        "WHERE ts.agent_id = ? AND tr.item_type = 'user_message'",
    );
    const messages = new Map<string, PersistedImage[]>();
    for (const record of statement.all(agentId)) {
      let item: Record<string, unknown>;
      try {
        item = (JSON.parse(record.row) as { item?: Record<string, unknown> }).item ?? {};
      } catch {
        continue;
      }
      if (item.type !== "user_message" || !Array.isArray(item.images) || item.images.length === 0) continue;
      const images = item.images as PersistedImage[];
      const messageId = typeof item.messageId === "string" ? item.messageId : null;
      const clientMessageId = typeof item.clientMessageId === "string" ? item.clientMessageId : null;
      if (messageId) messages.set(messageId, images);
      if (clientMessageId && clientMessageId !== messageId) messages.set(clientMessageId, images);
    }
    return messages;
  } finally {
    db.close();
  }
}

/** Images of one persisted user message, from the daemon's timeline database. */
async function lookupAgentImages(agentId: string, messageId: string): Promise<PersistedImage[]> {
  const cached = agentImageIndex.get(agentId);
  if (cached && Date.now() - cached.at < AGENT_IMAGE_INDEX_TTL_MS) {
    return cached.messages.get(messageId) ?? [];
  }
  const messages = readImageMessagesFromDb(agentId);
  agentImageIndex.set(agentId, { at: Date.now(), messages });
  return messages.get(messageId) ?? [];
}

/** All message ids whose persisted user messages carry images, across agents. */
async function collectImageMessageIds(): Promise<string[]> {
  const { DatabaseSync } = require("node:sqlite") as {
    DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => {
      prepare: (sql: string) => { all: (...args: unknown[]) => Array<{ row: string }> };
      close: () => void;
    };
  };
  const dbPath = resolve(homedir(), ".paseo/paseo.db");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const statement = db.prepare(
      "SELECT row FROM timeline_rows WHERE item_type = 'user_message'",
    );
    const ids = new Set<string>();
    for (const record of statement.all()) {
      let item: Record<string, unknown>;
      try {
        item = (JSON.parse(record.row) as { item?: Record<string, unknown> }).item ?? {};
      } catch {
        continue;
      }
      if (item.type !== "user_message" || !Array.isArray(item.images) || item.images.length === 0) continue;
      if (typeof item.messageId === "string") ids.add(item.messageId);
      if (typeof item.clientMessageId === "string") ids.add(item.clientMessageId);
    }
    return [...ids];
  } finally {
    db.close();
  }
}


/** Probe targets for one provider: its own config files, the switchboard
 * entries selected for it, and the always-injected Plannotator Inbox. */
async function discoverProbeTargets(provider: string): Promise<ProbeTarget[]> {
  const targets: ProbeTarget[] = [];

  /** stdio servers from one JSON config file, under a mcpServers-style map. */
  const fromJsonConfig = async (
    filePath: string,
    source: string,
    readMap: (parsed: Record<string, unknown>) => Record<string, { command?: unknown; args?: unknown; env?: unknown; type?: unknown }> | undefined,
  ): Promise<void> => {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const map = readMap(parsed);
      if (!map) return;
      for (const [name, server] of Object.entries(map)) {
        if (typeof server?.command !== "string") continue;
        targets.push({
          name,
          command: server.command,
          args: Array.isArray(server.args) ? (server.args as string[]) : [],
          env: server.env && typeof server.env === "object" ? (server.env as Record<string, string>) : {},
          source,
        });
      }
    } catch {
      // unreadable or malformed: skip
    }
  };

  // MCP Switchboard keeps its server list in plugin-settings; read it read-only,
  // keeping only entries whose provider selection includes this provider.
  try {
    const settingsDir = resolve(homedir(), ".paseo/plugin-settings/mcp-switchboard");
    const entries = await readdir(settingsDir).catch(() => [] as string[]);
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      try {
        const raw = await readFile(resolve(settingsDir, entry), "utf8");
        const parsed = JSON.parse(raw) as {
          values?: { servers?: Record<string, { type?: string; command?: string; args?: string[]; env?: Record<string, string> }>; providers?: string[] };
        };
        const selected = parsed.values?.providers ?? [];
        if (!selected.includes(provider)) continue;
        for (const [name, server] of Object.entries(parsed.values?.servers ?? {})) {
          if (server?.type === "stdio" && typeof server.command === "string") {
            targets.push({ name, command: server.command, args: server.args ?? [], env: server.env ?? {}, source: "mcp-switchboard" });
          }
        }
      } catch {
        // unreadable or malformed: skip
      }
    }
  } catch {
    // no switchboard settings
  }

  // The provider's own MCP config (Magpie and other tools write here).
  if (provider === "omp") {
    await fromJsonConfig(resolve(homedir(), ".omp/agent/mcp.json"), "omp", (parsed) => parsed.mcpServers as Record<string, { command?: unknown; args?: unknown; env?: unknown }>);
  } else if (provider === "claude") {
    await fromJsonConfig(resolve(homedir(), ".claude.json"), "claude", (parsed) => parsed.mcpServers as Record<string, { command?: unknown; args?: unknown; env?: unknown }>);
  }

  return targets;
}

interface ProbeResult {
  ok: boolean;
  serverName: string | null;
  toolCount: number | null;
  tools: string[];
  error: string | null;
}

/** Run one stdio MCP server, do the initialize + tools/list handshake, kill it. */
async function probeMcpServer(command: string, args: string[], env: Record<string, string>): Promise<ProbeResult> {
  const { promise, resolve: settle } = Promise.withResolvers<ProbeResult>();
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let child: ChildProcess;

  const finish = (result: ProbeResult) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    child?.kill();
    settle(result);
  };

  try {
    child = spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (error) {
    settle({
      ok: false,
      serverName: null,
      toolCount: null,
      tools: [],
      error: `Failed to spawn: ${error instanceof Error ? error.message : String(error)}`,
    });
    return promise;
  }

  timer = setTimeout(() => {
    finish({ ok: false, serverName: null, toolCount: null, tools: [], error: "Probe timed out after 15 s" });
  }, 15000);

  let buffer = "";
  const tools: string[] = [];
  let serverName: string | null = null;

  const send = (payload: unknown) => {
    child.stdin?.write(JSON.stringify(payload) + "\n");
  };

  child.stdout?.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let index: number;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      try {
        const message = JSON.parse(line) as {
          result?: { serverInfo?: { name?: string }; tools?: Array<{ name?: string }> };
        };
        if (message.result?.serverInfo?.name) serverName = message.result.serverInfo.name;
        if (message.result?.tools) {
          for (const tool of message.result.tools) {
            if (tool?.name) tools.push(tool.name);
          }
          finish({ ok: true, serverName, toolCount: tools.length, tools, error: null });
        }
      } catch {
        // not a JSON line: ignore
      }
    }
  });

  child.on("error", (error) => {
    finish({ ok: false, serverName: null, toolCount: null, tools: [], error: error.message });
  });
  child.on("exit", (code) => {
    finish({
      ok: false,
      serverName,
      toolCount: null,
      tools: [],
      error: `Server exited before answering (code ${code ?? "unknown"})`,
    });
  });

  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "paseo-ui-plus-probe", version: "0.1.0" } },
  });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });

  return promise;
}

interface ShellLaunchSpec {
  name: string;
  command: string;
  args: string[];
}

const resolvedShellCache = new Map<ShellKind, ShellLaunchSpec>();

/** 在 PATH 中查找首个存在的可执行文件路径，可按条件排除不合适条目（如 WSL shim）。 */
function findExecutableInPath(fileName: string, exclude?: (fullPath: string) => boolean): string | null {
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  for (const rawDir of pathEnv.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"|"$/g, "");
    if (!dir) continue;
    const candidate = join(dir, fileName);
    if (exclude?.(candidate)) continue;
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** 解析目标 Shell 的启动命令与参数（Windows 优先 PowerShell 7 与 Git Bash，避开 WSL bash shim）。 */
function resolveShellLaunch(shell: ShellKind): ShellLaunchSpec {
  const cached = resolvedShellCache.get(shell);
  if (cached) return cached;

  let spec: ShellLaunchSpec;
  if (process.platform !== "win32") {
    spec =
      shell === "powershell"
        ? { name: "ui-plus (pwsh)", command: "pwsh", args: ["-NoLogo"] }
        : { name: "ui-plus (bash)", command: "bash", args: ["-i"] };
  } else if (shell === "cmd") {
    spec = { name: "ui-plus (cmd)", command: "cmd.exe", args: [] };
  } else if (shell === "powershell") {
    const pwsh =
      findExecutableInPath("pwsh.exe") ??
      ["C:\\Program Files\\PowerShell\\7\\pwsh.exe", "C:\\Program Files\\PowerShell\\7-preview\\pwsh.exe"].find(
        (candidate) => existsSync(candidate),
      );
    spec = {
      name: "ui-plus (pwsh)",
      command: pwsh ?? "powershell.exe",
      args: ["-NoLogo"],
    };
  } else {
    const isWslShim = (fullPath: string) => /\\(system32|windowsapps)\\bash\.exe$/i.test(fullPath);
    const gitExe = findExecutableInPath("git.exe");
    const gitCandidates: string[] = [];
    if (gitExe) {
      const gitRoot = dirname(dirname(gitExe));
      gitCandidates.push(join(gitRoot, "bin", "bash.exe"), join(gitRoot, "usr", "bin", "bash.exe"));
    }
    gitCandidates.push(
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
    );
    const gitBash =
      gitCandidates.find((candidate) => existsSync(candidate)) ??
      findExecutableInPath("bash.exe", isWslShim);
    spec = {
      name: "ui-plus (bash)",
      command: gitBash ?? "bash.exe",
      args: ["-i"],
    };
  }

  resolvedShellCache.set(shell, spec);
  return spec;
}

export default function contribute(server: PluginServerContext) {
  server.handle(imageReadRpc, async (input) => {
    const empty = { dataUri: null, mime: null, width: null, height: null, bytes: null };
    const requested = input.path.trim();
    if (!requested) return { ...empty, error: "No path" };

    const ext = requested.slice(requested.lastIndexOf(".") + 1).toLowerCase();
    const mime = IMAGE_MIMES[ext];
    if (!mime) return { ...empty, error: `Not an image: .${ext}` };

    const target = isAbsolute(requested) ? requested : resolve(process.cwd(), requested);
    try {
      const entry = await stat(target);
      if (!entry.isFile()) return { ...empty, error: "Not a file" };
      if (entry.size > MAX_IMAGE_BYTES) {
        return { ...empty, bytes: entry.size, error: `Image is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB` };
      }
      const handle = await open(target, "r");
      try {
        const buffer = Buffer.alloc(entry.size);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        const bytes = buffer.subarray(0, bytesRead);
        const size = readImageSize(bytes, ext);
        console.log("[uip] probe image.read", requested.slice(-24), "->", size ? `${size.width}x${size.height}` : "no-dims", "bytes=", entry.size);
        return {
          dataUri: `data:${mime};base64,${bytes.toString("base64")}`,
          mime,
          width: size?.width ?? null,
          height: size?.height ?? null,
          bytes: entry.size,
          error: null,
        };
      } finally {
        await handle.close();
      }
    } catch (error) {
      return { ...empty, error: error instanceof Error ? error.message : String(error) };
    }
  });
  let imageIdsCache: { at: number; ids: string[] } | null = null;
  server.handle(imageMessageIdsRpc, async () => {
    try {
      if (imageIdsCache && Date.now() - imageIdsCache.at < 30_000) {
        return { ids: imageIdsCache.ids, error: null };
      }
      const ids = await collectImageMessageIds();
      imageIdsCache = { at: Date.now(), ids };
      return { ids, error: null };
    } catch (error) {
      return { ids: [], error: error instanceof Error ? error.message : String(error) };
    }
  });

  server.handle(agentImagesRpc, async (input) => {
    try {
      const images = await lookupAgentImages(input.agentId, input.messageId);
      console.log("[uip] probe agent.images mid=", input.messageId, "n=", images.length, "path=", images[0]?.path.slice(-24) ?? "-");
      return { images, error: null };
    } catch (error) {
      return { images: [], error: error instanceof Error ? error.message : String(error) };
    }
  });

  server.handle(contextListRpc, async (_input, { paseo }) => {
    try {
      const list = await paseo.agents.list();
      const agents: Array<{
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
      }> = [];
      for (const entry of list.entries) {
        const agent = entry.agent;
        if (!agent || agent.status === "closed") continue;
        const usage = agent.lastUsage;
        const number = (value: unknown): number | null =>
          typeof value === "number" && Number.isFinite(value) ? value : null;
        agents.push({
          agentId: agent.id,
          title: agent.title ?? null,
          model: agent.model ?? null,
          status: agent.status,
          updatedAt: agent.updatedAt ?? "",
          provider: agent.provider ?? "",
          sessionId: agent.runtimeInfo?.sessionId ?? null,
          inputTokens: number(usage?.inputTokens),
          cachedInputTokens: number(usage?.cachedInputTokens),
          outputTokens: number(usage?.outputTokens),
          contextWindowMaxTokens: number(usage?.contextWindowMaxTokens),
          contextWindowUsedTokens: number(usage?.contextWindowUsedTokens),
        });
      }
      return { agents, error: null };
    } catch (error) {
      return { agents: [], error: error instanceof Error ? error.message : String(error) };
    }
  });

  server.handle(contextBreakdownRpc, async (input) => {
    const empty = { systemTokens: null, toolsTokens: null, inputTokens: null, cacheReadTokens: null, at: null };
    try {
      const response = await fetch("http://127.0.0.1:15002/v1/magpie/usage/requests?limit=100", {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        return { ...empty, error: `Magpie gateway answered ${response.status}` };
      }
      const payload = (await response.json()) as {
        rows?: Array<{
          session?: string;
          t?: string;
          in?: number;
          cache_read?: number;
          up_parts?: { system?: number; tools?: number };
        }>;
      };
      const row = (payload.rows ?? [])
        .filter((entry) => entry.session === input.sessionId)
        .sort((a, b) => (b.t ?? "").localeCompare(a.t ?? ""))[0];
      if (!row) {
        return { ...empty, error: "No Magpie request found for this session" };
      }
      const number = (value: unknown): number | null =>
        typeof value === "number" && Number.isFinite(value) ? value : null;
      return {
        systemTokens: number(row.up_parts?.system),
        toolsTokens: number(row.up_parts?.tools),
        inputTokens: number(row.in),
        cacheReadTokens: number(row.cache_read),
        at: typeof row.t === "string" ? row.t : null,
        error: null,
      };
    } catch (error) {
      return { ...empty, error: error instanceof Error ? error.message : String(error) };
    }
  });

  server.handle(mcpScanRpc, async (input, { paseo }) => {
    try {
      const list = await paseo.agents.list();
      const perServer = new Map<
        string,
        Map<string, { agentId: string; title: string | null; calls: number; failures: number; lastUsedAt: string | null; lastError: string | null; lastTool: string | null }>
      >();
      let scanned = 0;

      for (const entry of list.entries) {
        const agent = entry.agent;
        if (!agent || agent.status === "closed") continue;
        scanned += 1;
        let timelineEntries: Array<{ item: Record<string, unknown>; timestamp: string }> = [];
        try {
          const page = await paseo.agents
            .ref(agent.id)
            .timeline.refetch({ direction: "tail", limit: input.limit });
          timelineEntries = (page?.entries ?? []) as Array<{ item: Record<string, unknown>; timestamp: string }>;
        } catch {
          continue;
        }
        for (const timelineEntry of timelineEntries) {
          const item = timelineEntry.item;
          if (item.type !== "tool_call") continue;
          const tool = typeof item.name === "string" ? item.name : "";
          const parsed = mcpServerOf(tool);
          if (!parsed) continue;
          const { server } = parsed;
          const failed = item.status === "failed";
          const usedAt = timelineEntry.timestamp;

          if (!perServer.has(server)) perServer.set(server, new Map());
          const byAgent = perServer.get(server)!;
          if (!byAgent.has(agent.id)) {
            byAgent.set(agent.id, {
              agentId: agent.id,
              title: agent.title ?? null,
              calls: 0,
              failures: 0,
              lastUsedAt: null,
              lastError: null,
              lastTool: null,
            });
          }
          const record = byAgent.get(agent.id)!;
          record.calls += 1;
          if (failed) {
            record.failures += 1;
            record.lastError = errorText(item.error);
          }
          if (!record.lastUsedAt || usedAt > record.lastUsedAt) {
            record.lastUsedAt = usedAt;
            record.lastTool = parsed.tool;
          }
        }
      }

      const servers = [...perServer.entries()]
        .map(([server, byAgent]) => {
          const agents = [...byAgent.values()];
          return {
            server,
            agents,
            calls: agents.reduce((sum, entry) => sum + entry.calls, 0),
            failures: agents.reduce((sum, entry) => sum + entry.failures, 0),
            lastUsedAt: agents
              .map((entry) => entry.lastUsedAt)
              .filter((value): value is string => value !== null)
              .sort()
              .at(-1) ?? null,
          };
        })
        .sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""));

      return { servers, scannedAgents: scanned, error: null };
    } catch (error) {
      return {
        servers: [],
        scannedAgents: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  server.handle(mcpTargetsRpc, async (input) => {
    try {
      return { targets: await discoverProbeTargets(input.provider), error: null };
    } catch (error) {
      return { targets: [], error: error instanceof Error ? error.message : String(error) };
    }
  });

  server.handle(mcpProbeRpc, async (input) => {
    return await probeMcpServer(input.command, input.args, input.env);
  });

  server.handle(terminalRunRpc, async (input, { paseo }) => {
    try {
      const payload = formatTerminalInput(input.command);
      if (!payload) {
        return { terminalId: null, error: "Command is empty" };
      }
      const launch = resolveShellLaunch(input.shell);
      const terminal = await paseo.terminals.create({
        workspaceId: input.workspaceId,
        cwd: input.cwd ?? undefined,
        name: launch.name,
        command: launch.command,
        args: launch.args,
      });
      // 等待交互式 Shell 初始化 ConPTY 后再写入规范化命令（全 CR 换行，避免 PSReadLine 行倒置）
      const { promise: started, resolve: shellStarted } = Promise.withResolvers<void>();
      setTimeout(shellStarted, 800);
      await started;
      terminal.write(payload);
      return { terminalId: terminal.id, error: null };
    } catch (error) {
      return { terminalId: null, error: error instanceof Error ? error.message : String(error) };
    }
  });

  return () => {};
}
