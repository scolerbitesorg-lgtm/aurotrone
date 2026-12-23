// Append-only decision ledger: what was chosen, why, and what it replaced.
//
// A task list records what is left to do and a workstream records ongoing work; neither says why a
// choice was made, so a later turn re-litigates the same decision or silently reverses it. This is
// that missing half: a decision is written once with its reason, and a reversal supersedes the old
// entry instead of editing history. Saved decisions are context, never instructions.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type DecisionStatus = "current" | "superseded";

export type Decision = {
  id: number;
  at: string;
  title: string;
  choice: string;
  why: string;
  alternatives: string[];
  tags: string[];
  status: DecisionStatus;
  supersedes: number | null;
  supersededBy?: number;
};

export type RecordInput = {
  title?: string;
  choice?: string;
  why?: string;
  alternatives?: string[];
  tags?: string[];
  supersedes?: number | null;
};

export type RecordResult = { item: Decision } | { error: string };

export type ListInput = {
  limit?: number;
  tag?: string;
  status?: "current" | "all" | "superseded";
};

const MAX_TITLE = 160;
const MAX_CHOICE = 400;
const MAX_WHY = 800;
const MAX_ALTERNATIVE = 200;
const MAX_TAG = 40;
const MAX_ALTERNATIVES = 6;
const MAX_TAGS = 6;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Where the ledger lives. AUROTRONE_DECISIONS_FILE wins so a test or a sandbox can point elsewhere. */
export function decisionsFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const override = (env.AUROTRONE_DECISIONS_FILE || "").trim();
  if (override) {
    return override;
  }
  return path.join(os.homedir(), ".aurotrone", "decisions.json");
}

const clean = (value: unknown, max: number): string =>
  String(value ?? "")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, max);

const cleanList = (value: unknown, max: number, maxItems: number, lower = false): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => clean(entry, max))
    .filter((entry) => entry.length > 0)
    .map((entry) => (lower ? entry.toLowerCase() : entry))
    .slice(0, maxItems);
};

async function readAll(filePath: string): Promise<Decision[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, "utf8"));
    return Array.isArray(parsed) ? (parsed as Decision[]) : [];
  } catch {
    return [];
  }
}

async function writeAll(filePath: string, entries: Decision[]): Promise<boolean> {
  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(entries, null, 1)}\n`, "utf8");
    await rename(tempPath, filePath);
    return true;
  } catch {
    return false;
  }
}

const nextId = (entries: Decision[]): number =>
  entries.reduce((max, entry) => Math.max(max, Number(entry.id) || 0), 0) + 1;

/**
 * Record a decision. Title and choice are required; why is what makes it worth keeping. Naming a
 * decision in `supersedes` closes that older entry in the same write, so the file never holds two
 * current answers to the same question.
 */
export async function recordDecision(
  input: RecordInput = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<RecordResult> {
  const title = clean(input.title, MAX_TITLE);
  const choice = clean(input.choice, MAX_CHOICE);
  if (title.length < 3) {
    return { error: "title required (what was being decided)" };
  }
  if (choice.length < 2) {
    return { error: "choice required (what was decided)" };
  }
  const filePath = decisionsFilePath(env);
  const entries = await readAll(filePath);
  const supersedes = input.supersedes == null ? null : Number(input.supersedes) || null;
  const item: Decision = {
    id: nextId(entries),
    at: new Date().toISOString(),
    title,
    choice,
    why: clean(input.why, MAX_WHY),
    alternatives: cleanList(input.alternatives, MAX_ALTERNATIVE, MAX_ALTERNATIVES),
    tags: cleanList(input.tags, MAX_TAG, MAX_TAGS, true),
    status: "current",
    supersedes,
  };
  if (supersedes) {
    const previous = entries.find((entry) => Number(entry.id) === supersedes);
    if (!previous) {
      return { error: `no decision #${supersedes} to supersede` };
    }
    previous.status = "superseded";
    previous.supersededBy = item.id;
  }
  entries.push(item);
  if (!(await writeAll(filePath, entries))) {
    return { error: "could not write the decisions file" };
  }
  return { item };
}

/** Newest first. status 'current' hides superseded entries; 'all' shows the history. */
export async function listDecisions(
  input: ListInput = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<Decision[]> {
  const entries = await readAll(decisionsFilePath(env));
  const status = input.status ?? "current";
  const filtered = entries.filter((entry) => {
    if (status === "all") {
      return true;
    }
    return status === "current" ? entry.status === "current" : entry.status === status;
  });
  const tag = clean(input.tag, MAX_TAG).toLowerCase();
  const tagged = tag ? filtered.filter((entry) => (entry.tags || []).includes(tag)) : filtered;
  const limit = Math.max(1, Math.min(MAX_LIMIT, Number(input.limit) || DEFAULT_LIMIT));
  return tagged.slice(-limit).reverse();
}

export async function getDecision(
  id: number,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Decision | null> {
  const entries = await readAll(decisionsFilePath(env));
  return entries.find((entry) => Number(entry.id) === Number(id)) || null;
}

/** One line per decision, for a prompt or a status answer. */
export function renderDecisions(entries: Decision[]): string {
  if (!entries.length) {
    return "(no decisions recorded)";
  }
  return entries
    .map((entry) => {
      const why = entry.why ? ` (why: ${entry.why})` : "";
      const status = entry.status === "current" ? "" : ` [${entry.status}]`;
      return `#${entry.id} ${entry.title} -> ${entry.choice}${why}${status}`;
    })
    .join("\n");
}
