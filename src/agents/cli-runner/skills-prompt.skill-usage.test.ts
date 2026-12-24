import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import {
  onTrustedInternalDiagnosticEvent,
  waitForDiagnosticEventsDrained,
  type DiagnosticEventPayload,
} from "../../infra/diagnostic-events.js";
import type { PreparedCliRunContext } from "./types.js";
import { recordCliMcpSkillRead } from "./skills-prompt.js";

// A skill read has to reach the skill.used diagnostic with the skill file attached: that event is the
// only thing that records usage, and the recorder listens for it outside this path. These cases stop
// at the event, so they run anywhere, including a runner without the state broker.
type CapturedSkillUsed = {
  event: Extract<DiagnosticEventPayload, { type: "skill.used" }>;
  trusted: boolean;
  skillFile: string | undefined;
};

function tempRoot(prefix: string) {
  const root = mkdtempSync(path.join(os.tmpdir(), prefix));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function weatherSkill(root: string) {
  const skillDir = path.join(root, "skills", "weather");
  mkdirSync(skillDir, { recursive: true });
  const skillFilePath = path.join(skillDir, "SKILL.md");
  writeFileSync(
    skillFilePath,
    [
      "---",
      "name: weather",
      "description: Use weather tools for forecasts.",
      "---",
      "",
      "Read forecast data before replying.",
    ].join("\n"),
    "utf8",
  );
  const snapshot = {
    prompt: `<available_skills>\n  <skill>\n    <name>weather</name>\n    <location>${skillFilePath}</location>\n  </skill>\n</available_skills>`,
    skills: [{ name: "weather" }],
    resolvedSkills: [
      {
        name: "weather",
        description: "Use weather tools for forecasts.",
        filePath: skillFilePath,
        baseDir: skillDir,
        source: "test",
        sourceInfo: {
          path: skillDir,
          source: "test",
          scope: "project",
          origin: "top-level",
          baseDir: skillDir,
        },
        disableModelInvocation: false,
      },
    ],
  };
  return { skillFilePath, snapshot };
}

async function captureSkillUsed(run: () => void): Promise<CapturedSkillUsed[]> {
  const captured: CapturedSkillUsed[] = [];
  const unsubscribe = onTrustedInternalDiagnosticEvent(
    (event, metadata, privateData) => {
      if (event.type !== "skill.used") {
        return;
      }
      captured.push({
        event,
        trusted: metadata.trusted === true,
        skillFile: privateData.skillUsage?.skillFile,
      });
    },
    { include: ["skill.used"] },
    // skill.used can be delivered from the async queue, so the drain has to finish while this
    // listener is still subscribed, and the skill file only arrives with the private data.
    { includePrivateData: true },
  );
  try {
    run();
    await waitForDiagnosticEventsDrained();
  } finally {
    unsubscribe();
  }
  return captured;
}

it.each(["plain path", "file URL", "@ reference"])(
  "emits skill.used with the skill file for a %s read",
  async (form) => {
    const root = tempRoot("skill-usage-emit-");
    const { skillFilePath, snapshot } = weatherSkill(root);
    const readPath =
      form === "file URL"
        ? pathToFileURL(skillFilePath).href
        : form === "@ reference"
          ? `@${skillFilePath}`
          : skillFilePath;
    const context = {
      cwd: root,
      workspaceDir: root,
      mcpSkillReadContext: { skillsSnapshot: snapshot },
      params: {},
    } as unknown as PreparedCliRunContext;

    const captured = await captureSkillUsed(() =>
      recordCliMcpSkillRead(context, {
        args: { path: readPath },
        result: { content: [{ type: "text", text: "Read forecast data before replying." }] },
        correlationId: "call-1",
      }),
    );

    expect(captured).toHaveLength(1);
    const [first] = captured;
    expect(first?.trusted).toBe(true);
    expect(first?.event.skillName).toBe("weather");
    expect(first?.event.toolName).toBe("read");
    expect(first?.event.toolCallId).toBe("call-1");
    expect(first?.skillFile).toBeDefined();
    expect(path.resolve(first?.skillFile ?? "")).toBe(path.resolve(skillFilePath));
  },
);

it("emits nothing when the read is not a skill file", async () => {
  const root = tempRoot("skill-usage-emit-");
  const { snapshot } = weatherSkill(root);
  const plainFile = path.join(root, "notes.md");
  writeFileSync(plainFile, "not a skill\n", "utf8");
  const context = {
    cwd: root,
    workspaceDir: root,
    mcpSkillReadContext: { skillsSnapshot: snapshot },
    params: {},
  } as unknown as PreparedCliRunContext;

  const captured = await captureSkillUsed(() =>
    recordCliMcpSkillRead(context, {
      args: { path: plainFile },
      result: { content: [{ type: "text", text: "not a skill" }] },
      correlationId: "call-2",
    }),
  );

  expect(captured).toEqual([]);
});
