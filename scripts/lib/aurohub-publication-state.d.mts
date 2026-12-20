export type AuroHubPublicationState =
  | { state: "published" | "absent" }
  | { state: "pending"; stage: "staging"; attemptId?: never }
  | { state: "pending"; stage: "checks" | "finalization"; attemptId: string }
  | { state: "failed"; attemptId?: string; recoverable: boolean };

export function isAuroHubPublishAttemptId(value: unknown): value is string;
export function classifyAuroHubPublication(
  body: unknown,
  expected: { name: string; version: string },
): AuroHubPublicationState | null;

export function waitForAuroHubPublicVersion(
  entry: { name: string; version: string; attemptId?: string },
  options: {
    deadline: number;
    fetchImpl: typeof fetch;
    onState: (publication: AuroHubPublicationState) => void;
  },
): Promise<void>;
