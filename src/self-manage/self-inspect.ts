// What the agent can see about itself, gathered through injected readers so the shape is testable
// without touching a real process table, disk or log file.

const SECRET_KEY = /(token|secret|password|passwd|api[_-]?key|private[_-]?key|credential)/iu;

export type InspectDeps = {
  listTools: () => Promise<string[]> | string[];
  listSkills: () => Promise<string[]> | string[];
  readConfig: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  readInstructions: () => Promise<string | null> | string | null;
  readProcesses: () => Promise<string[]> | string[];
  readDisk: () => Promise<{ usedBytes: number; totalBytes: number }> | { usedBytes: number; totalBytes: number };
  readMemory: () => Promise<{ freeBytes: number; totalBytes: number }> | { freeBytes: number; totalBytes: number };
  readLogs: (limit: number) => Promise<string[]> | string[];
};

export type InspectSnapshot = {
  tools: string[];
  skills: string[];
  config: Record<string, unknown>;
  instructions: string | null;
  processes: string[];
  disk: { usedBytes: number; totalBytes: number };
  memory: { freeBytes: number; totalBytes: number };
  logs: string[];
};

/** Secrets never travel in a snapshot, even by accident: the value is replaced, the key is kept. */
export function redactConfig(value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return out;
  }
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) {
      out[key] = "***";
      continue;
    }
    out[key] =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? redactConfig(raw)
        : Array.isArray(raw)
          ? raw.map((item) => (item && typeof item === "object" ? redactConfig(item) : item))
          : raw;
  }
  return out;
}

export async function inspectSelf(
  deps: InspectDeps,
  opts: { logLimit?: number } = {},
): Promise<InspectSnapshot> {
  const logLimit = Math.max(1, Math.min(Number(opts.logLimit) || 20, 200));
  const [tools, skills, config, instructions, processes, disk, memory, logs] = await Promise.all([
    deps.listTools(),
    deps.listSkills(),
    deps.readConfig(),
    deps.readInstructions(),
    deps.readProcesses(),
    deps.readDisk(),
    deps.readMemory(),
    deps.readLogs(logLimit),
  ]);
  return {
    tools: [...tools].sort(),
    skills: [...skills].sort(),
    config: redactConfig(config),
    instructions: instructions ?? null,
    processes: [...processes],
    disk,
    memory,
    logs: [...logs],
  };
}

export function renderInspectSnapshot(snapshot: InspectSnapshot): string {
  const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))}MB`;
  const lines = [
    `tools (${snapshot.tools.length}): ${snapshot.tools.join(", ") || "-"}`,
    `skills (${snapshot.skills.length}): ${snapshot.skills.join(", ") || "-"}`,
    `config keys: ${Object.keys(snapshot.config).sort().join(", ") || "-"}`,
    `instructions: ${snapshot.instructions ? `${snapshot.instructions.length} chars` : "none"}`,
    `processes (${snapshot.processes.length}): ${snapshot.processes.join(", ") || "-"}`,
    `disk: ${mb(snapshot.disk.usedBytes)} of ${mb(snapshot.disk.totalBytes)}`,
    `memory: ${mb(snapshot.memory.freeBytes)} free of ${mb(snapshot.memory.totalBytes)}`,
    `logs (last ${snapshot.logs.length})`,
  ];
  return lines.join("\n");
}
