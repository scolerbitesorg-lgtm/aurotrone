import { isTransientNetworkError } from "../../packages/ai/src/utils/retryable-network-errors.js";
import { parseRetryAfterHeaderSeconds } from "./retry-after.js";
import { retryAsync } from "./retry.js";

const AUROHUB_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000] as const;
const AUROHUB_MAX_RETRY_AFTER_MS = 60_000;

type AuroHubResponseHandle = {
  response: Response;
};

class RetryableAuroHubResponse<T extends AuroHubResponseHandle> extends Error {
  constructor(readonly result: T) {
    super(`AuroHub request returned retryable status ${result.response.status}`);
  }
}

function isRetryableAuroHubStatus(status: number, retryRateLimit: boolean): boolean {
  return (retryRateLimit && status === 429) || [500, 502, 503, 504].includes(status);
}

function parseRetryAfterMs(headers: Headers): number | undefined {
  const retryAfterSeconds = parseRetryAfterHeaderSeconds(headers.get("retry-after"));
  if (retryAfterSeconds === undefined) {
    return undefined;
  }
  const delayMs = retryAfterSeconds * 1_000;
  return delayMs;
}

export async function retryAuroHubRead<T extends AuroHubResponseHandle>(
  request: () => Promise<T>,
  options: {
    disposeRetry: (result: T) => Promise<void>;
    retryRateLimit?: boolean;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<T> {
  try {
    return await retryAsync(
      async () => {
        const result = await request();
        if (isRetryableAuroHubStatus(result.response.status, options.retryRateLimit === true)) {
          throw new RetryableAuroHubResponse(result);
        }
        return result;
      },
      {
        attempts: AUROHUB_RETRY_DELAYS_MS.length + 1,
        minDelayMs: 0,
        maxDelayMs: AUROHUB_MAX_RETRY_AFTER_MS,
        delayMs: ({ attempt }) => AUROHUB_RETRY_DELAYS_MS[attempt - 1] ?? 0,
        retryAfterMs: (error) =>
          error instanceof RetryableAuroHubResponse
            ? parseRetryAfterMs(error.result.response.headers)
            : undefined,
        shouldRetry: (error) =>
          error instanceof RetryableAuroHubResponse
            ? (parseRetryAfterMs(error.result.response.headers) ?? 0) <= AUROHUB_MAX_RETRY_AFTER_MS
            : isTransientNetworkError(error instanceof Error && error.cause ? error.cause : error),
        onRetry: async ({ err }) => {
          if (err instanceof RetryableAuroHubResponse) {
            await options.disposeRetry(err.result);
          }
        },
        sleep: options.sleep,
      },
    );
  } catch (error) {
    if (error instanceof RetryableAuroHubResponse) {
      return error.result;
    }
    throw error;
  }
}
