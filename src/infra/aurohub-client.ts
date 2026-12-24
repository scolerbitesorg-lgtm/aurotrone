import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  parseStrictNonNegativeInteger,
  resolveTimerTimeoutMs,
} from "@aurotrone/normalization-core/number-coercion";
import { isStringArray } from "@aurotrone/normalization-core/record-coerce";
import { normalizeOptionalString } from "@aurotrone/normalization-core/string-coerce";
import { registerSecretValueForRedaction } from "../logging/secret-redaction-registry.js";
import { getAsyncWorkSignal } from "../shared/async-work-scope.js";
import { retryAuroHubRead } from "./aurohub-retry.js";
import { sleepWithAbort } from "./backoff.js";
import { isTruthyEnvValue } from "./env.js";
import { isErrno } from "./errno.js";
import {
  cancelUnreadResponseBody,
  readResponseTextSnippet,
  readResponseWithLimit,
} from "./http-body.js";
import { fetchWithSsrFGuard, withTrustedEnvProxyGuardedFetchMode } from "./net/fetch-guard.js";
import { ssrfPolicyFromHttpBaseUrlAllowedOrigin } from "./net/ssrf.js";

const DEFAULT_AUROHUB_URL = "";
const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
const AUROHUB_ARCHIVE_MAX_BYTES = 256 * 1024 * 1024;
const AUROHUB_JSON_MAX_BYTES = 16 * 1024 * 1024;
const AUROHUB_ERROR_BODY_MAX_BYTES = 8 * 1024;
const AUROHUB_ERROR_BODY_MAX_CHARS = 400;

export type AuroHubFetchOptions = {
  baseUrl?: string;
  token?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type AuroHubRequestParams = AuroHubFetchOptions & {
  path?: string;
  url?: string;
  method?: "GET" | "POST";
  json?: unknown;
  form?: FormData;
  search?: Record<string, string | undefined>;
  skipAuth?: boolean;
  retryTransientReads?: boolean;
  headers?: Record<string, string>;
};

type AuroHubConfigLike = {
  token?: unknown;
  accessToken?: unknown;
  authToken?: unknown;
  apiToken?: unknown;
  auth?: AuroHubConfigLike | null;
  session?: AuroHubConfigLike | null;
  credentials?: AuroHubConfigLike | null;
  user?: AuroHubConfigLike | null;
};

function resolveAuroHubRequestTimeoutMs(timeoutMs: unknown): number {
  return resolveTimerTimeoutMs(timeoutMs, DEFAULT_FETCH_TIMEOUT_MS);
}

export class AuroHubRequestError extends Error {
  readonly status: number;
  readonly requestPath: string;
  readonly responseBody: string;

  constructor(params: { path: string; status: number; body: string }) {
    super(`AuroHub ${params.path} failed (${params.status}): ${params.body}`);
    this.name = "AuroHubRequestError";
    this.status = params.status;
    this.requestPath = params.path;
    this.responseBody = params.body;
  }
}

export function resolveAuroHubBaseUrl(
  baseUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const envValue =
    normalizeOptionalString(env.AUROTRONE_AUROHUB_URL) ||
    normalizeOptionalString(env.AUROHUB_URL) ||
    DEFAULT_AUROHUB_URL;
  const value = (normalizeOptionalString(baseUrl) || envValue).replace(/\/+$/, "");
  return value || DEFAULT_AUROHUB_URL;
}

export function resolveAuroHubImageUrl(value: string | null | undefined, baseUrl?: string) {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }
  try {
    const registryUrl = new URL(`${resolveAuroHubBaseUrl(baseUrl)}/`);
    const url = new URL(normalized, registryUrl);
    if (
      url.origin !== registryUrl.origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^\/api\/v1\/skill-icons\/[a-f\d]{64}$/u.test(url.pathname)
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

function extractTokenFromAuroHubConfig(value: unknown): string | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const record = value as AuroHubConfigLike;
  return (
    normalizeOptionalString(record.accessToken) ??
    normalizeOptionalString(record.authToken) ??
    normalizeOptionalString(record.apiToken) ??
    normalizeOptionalString(record.token) ??
    extractTokenFromAuroHubConfig(record.auth) ??
    extractTokenFromAuroHubConfig(record.session) ??
    extractTokenFromAuroHubConfig(record.credentials) ??
    extractTokenFromAuroHubConfig(record.user)
  );
}

function resolveAuroHubConfigPathsIn(configHome: string): string[] {
  return ["aurohub", "aurodhub"].map((directory) =>
    path.join(configHome, directory, "config.json"),
  );
}

function resolveAuroHubConfigPaths(): string[] {
  const explicit =
    normalizeOptionalString(process.env.AUROHUB_CONFIG_PATH) ||
    normalizeOptionalString(process.env.AURODHUB_CONFIG_PATH);
  if (explicit) {
    return [explicit];
  }

  const xdgConfigHome = normalizeOptionalString(process.env.XDG_CONFIG_HOME);
  const configHome = xdgConfigHome ?? path.join(os.homedir(), ".config");
  const configPaths = resolveAuroHubConfigPathsIn(configHome);

  if (process.platform === "darwin") {
    return [
      ...resolveAuroHubConfigPathsIn(path.join(os.homedir(), "Library", "Application Support")),
      ...configPaths,
    ];
  }

  const appData = normalizeOptionalString(process.env.APPDATA);
  if (process.platform === "win32" && !xdgConfigHome && appData) {
    return [...resolveAuroHubConfigPathsIn(appData), ...configPaths];
  }

  return configPaths;
}

export async function resolveAuroHubAuthToken(
  destination: URL | string,
): Promise<string | undefined> {
  const target = URL.parse(destination.toString());
  const configured = URL.parse(resolveAuroHubBaseUrl());
  if (!target || !configured || target.origin !== configured.origin) {
    return undefined;
  }
  const envToken =
    normalizeOptionalString(process.env.AUROHUB_TOKEN) ||
    normalizeOptionalString(process.env.AUROHUB_AUTH_TOKEN);
  if (envToken) {
    return envToken;
  }

  for (const configPath of resolveAuroHubConfigPaths()) {
    try {
      const raw = await fs.readFile(configPath, "utf8");
      return extractTokenFromAuroHubConfig(JSON.parse(raw));
    } catch (error) {
      if (!isErrno(error) || error.code !== "ENOENT") {
        console.warn(
          "AuroHub sign-in configuration could not be loaded; repair it or sign in again. Continuing without a saved token.",
        );
        return undefined;
      }
    }
  }
  return undefined;
}

type AuroHubResponse = Awaited<ReturnType<typeof requestAuroHub>>;

async function requestAuroHub(params: AuroHubRequestParams) {
  const signal = params.signal ?? (params.method === "POST" ? undefined : getAsyncWorkSignal());
  signal?.throwIfAborted();
  if (params.json !== undefined && params.form !== undefined) {
    throw new Error("AuroHub requests cannot contain both JSON and multipart bodies");
  }
  const baseUrl = resolveAuroHubBaseUrl(params.baseUrl);
  if (!baseUrl) {
    // An empty registry turns into "Invalid URL" from the parser below, which says nothing about
    // what is actually wrong: nothing configured a registry to install from.
    throw new Error(
      "AuroHub registry is not configured; set AUROTRONE_AUROHUB_URL (or AUROHUB_URL) to use aurohub: specs",
    );
  }
  let url: URL;
  if (params.url) {
    url = new URL(params.url, `${baseUrl}/`);
  } else {
    if (!params.path) {
      throw new Error("AuroHub request path is required");
    }
    url = new URL(`${baseUrl}/`);
    const basePath = url.pathname.replace(/\/+$/, "");
    const requestPath = params.path.startsWith("/") ? params.path : `/${params.path}`;
    url.pathname = `${basePath}${requestPath}`;
  }
  for (const [key, value] of Object.entries(params.search ?? {})) {
    if (!value) {
      continue;
    }
    url.searchParams.set(key, value);
  }
  const token = params.skipAuth
    ? undefined
    : normalizeOptionalString(params.token) || (await resolveAuroHubAuthToken(url));
  if (token) {
    registerSecretValueForRedaction(token);
  }
  const timeoutMs = resolveAuroHubRequestTimeoutMs(params.timeoutMs);
  const headers = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(params.json === undefined ? {} : { "Content-Type": "application/json" }),
    ...params.headers,
  };
  const init: RequestInit = {};
  if (params.method) {
    init.method = params.method;
  }
  if (Object.keys(headers).length > 0) {
    init.headers = headers;
  }
  if (params.json !== undefined) {
    init.body = JSON.stringify(params.json);
  } else if (params.form !== undefined) {
    init.body = params.form;
  }
  const request = async () => {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const timeoutError = Object.assign(
      new Error(`AuroHub request timed out after ${timeoutMs}ms`),
      { code: "ETIMEDOUT" },
    );
    let timeout: ReturnType<typeof setTimeout> | undefined = setTimeout(
      () => controller.abort(timeoutError),
      timeoutMs,
    );
    const releaseDeadline = () => {
      clearTimeout(timeout);
      timeout = undefined;
    };
    try {
      const { response, release } = await fetchWithSsrFGuard(
        withTrustedEnvProxyGuardedFetchMode({
          url: url.toString(),
          init,
          signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
          policy: ssrfPolicyFromHttpBaseUrlAllowedOrigin(baseUrl),
          auditContext: "aurohub",
        }),
      );
      return { response, url, hasToken: Boolean(token), releaseDeadline, release };
    } catch (error) {
      releaseDeadline();
      throw error;
    }
  };

  if ((params.method ?? "GET") !== "GET" || params.retryTransientReads === false) {
    return await request();
  }
  return await retryAuroHubRead(request, {
    sleep: signal ? (ms) => sleepWithAbort(ms, signal) : undefined,
    disposeRetry: async ({ response, releaseDeadline, release }) => {
      releaseDeadline();
      await cancelUnreadResponseBody(response);
      await release();
    },
  });
}

export async function withAuroHubResponse<T>(
  params: AuroHubRequestParams,
  consume: (result: AuroHubResponse) => Promise<T>,
): Promise<T> {
  const result = await requestAuroHub(params);
  try {
    return await consume(result);
  } finally {
    result.releaseDeadline();
    await cancelUnreadResponseBody(result.response);
    await result.release();
  }
}

async function readErrorBody(response: Response, timeoutMs?: number): Promise<string> {
  try {
    const snippet = await readResponseTextSnippet(response, {
      maxBytes: AUROHUB_ERROR_BODY_MAX_BYTES,
      maxChars: AUROHUB_ERROR_BODY_MAX_CHARS,
      chunkTimeoutMs: resolveAuroHubRequestTimeoutMs(timeoutMs),
    });
    return snippet || response.statusText || `HTTP ${response.status}`;
  } catch {
    return response.statusText || `HTTP ${response.status}`;
  }
}

export async function createAuroHubError(
  response: Response,
  url: URL,
  hasToken: boolean,
  timeoutMs?: number,
): Promise<AuroHubRequestError> {
  let body = await readErrorBody(response, timeoutMs);
  if (response.status === 429) {
    const headers = response.headers;
    const resetSeconds =
      parseRateLimitDeltaSeconds(headers.get("RateLimit-Reset")) ??
      parseRateLimitDeltaSeconds(headers.get("Retry-After"));
    const segments: string[] = [];
    if (resetSeconds !== undefined) {
      segments.push(`(resets in ${resetSeconds}s)`);
    }
    if (!hasToken) {
      segments.push("Sign in for higher rate limits.");
    }
    const suffix = segments.join(" ");
    if (suffix) {
      body = `${body} ${suffix}`;
    }
  }
  return new AuroHubRequestError({
    path: url.pathname,
    status: response.status,
    body,
  });
}

function parseRateLimitDeltaSeconds(value: string | null): number | undefined {
  const normalized = normalizeOptionalString(value);
  if (!normalized || !/^\d+$/.test(normalized)) {
    return undefined;
  }
  return parseStrictNonNegativeInteger(normalized);
}

export function decodeAuroHubResponseBody(buffer: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
}

export async function fetchAuroHubJson<T>(
  params: AuroHubRequestParams & { maxResponseBytes?: number },
): Promise<T> {
  return await withAuroHubResponse(params, async ({ response, url, hasToken }) => {
    if (!response.ok) {
      throw await createAuroHubError(response, url, hasToken, params.timeoutMs);
    }
    return parseAuroHubJsonBody<T>(response, url, params.timeoutMs, params.maxResponseBytes);
  });
}

export async function parseAuroHubJsonBody<T>(
  response: Response,
  url: URL,
  timeoutMs?: number,
  maxResponseBytes = AUROHUB_JSON_MAX_BYTES,
): Promise<T> {
  const buffer = await readResponseWithLimit(response, maxResponseBytes, {
    chunkTimeoutMs: resolveAuroHubRequestTimeoutMs(timeoutMs),
    onOverflow: ({ size, maxBytes }) =>
      new Error(
        `AuroHub ${url.pathname} response exceeded ${maxBytes} bytes (${size} bytes received)`,
      ),
    onIdleTimeout: ({ chunkTimeoutMs }) =>
      new Error(`AuroHub ${url.pathname} response stalled after ${chunkTimeoutMs}ms`),
  });
  try {
    return JSON.parse(decodeAuroHubResponseBody(buffer)) as T;
  } catch (cause) {
    throw new Error(`AuroHub ${url.pathname} returned malformed JSON`, { cause });
  }
}

export async function readAuroHubBytes(params: {
  response: Response;
  maxBytes?: number;
  timeoutMs?: number;
  resourceLabel: string;
}): Promise<Uint8Array> {
  const timeoutMs = resolveAuroHubRequestTimeoutMs(params.timeoutMs);
  const maxBytes = params.maxBytes ?? AUROHUB_ARCHIVE_MAX_BYTES;
  const contentEncoding = normalizeOptionalString(params.response.headers.get("content-encoding"));
  const declaredSize =
    !contentEncoding || contentEncoding.toLowerCase() === "identity"
      ? parseStrictNonNegativeInteger(params.response.headers.get("content-length"))
      : undefined;
  if (declaredSize !== undefined && declaredSize > maxBytes) {
    await params.response.body?.cancel().catch(() => undefined);
    throw createAuroHubBodyLimitError(params.resourceLabel, declaredSize, maxBytes, "declared");
  }
  return await readResponseWithLimit(params.response, maxBytes, {
    chunkTimeoutMs: timeoutMs,
    onOverflow: ({ size, maxBytes: limitBytes }) =>
      createAuroHubBodyLimitError(params.resourceLabel, size, limitBytes),
    onIdleTimeout: ({ chunkTimeoutMs }) =>
      new Error(`AuroHub ${params.resourceLabel} body stalled after ${chunkTimeoutMs}ms`),
  });
}

function createAuroHubBodyLimitError(
  resourceLabel: string,
  size: number,
  maxBytes: number,
  measurement: "declared" | "received" = "received",
): Error {
  return new Error(
    `AuroHub ${resourceLabel} exceeded ${maxBytes} bytes (${size} bytes ${measurement})`,
  );
}

export function readAuroHubStringField(
  source: Record<string, unknown>,
  field: string,
  context: string,
): string | null | undefined {
  const value = source[field];
  if (value === undefined || value === null || typeof value === "string") {
    return value;
  }
  throw new Error(`Malformed AuroHub ${context}: expected ${field} to be a string or null.`);
}

export function readAuroHubNonEmptyStringFields<T extends string>(
  source: Record<string, unknown>,
  fields: readonly T[],
  context: string,
): Partial<Record<T, string>> {
  const result: Partial<Record<T, string>> = {};
  for (const field of fields) {
    const value = readAuroHubStringField(source, field, context);
    if (value) {
      result[field] = value;
    }
  }
  return result;
}

export function readRequiredAuroHubBooleanField(
  source: Record<string, unknown>,
  field: string,
  context: string,
): boolean {
  const value = source[field];
  if (typeof value === "boolean") {
    return value;
  }
  throw new Error(`Malformed AuroHub ${context}: expected ${field} to be a boolean.`);
}

export function readRequiredAuroHubStringArrayField(
  source: Record<string, unknown>,
  field: string,
  context: string,
): string[] {
  const value = source[field];
  if (isStringArray(value)) {
    return value;
  }
  throw new Error(`Malformed AuroHub ${context}: expected ${field} to be a string array.`);
}

export function readRequiredAuroHubStringField(
  source: Record<string, unknown>,
  field: string,
  context: string,
): string {
  const value = source[field];
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  throw new Error(`Malformed AuroHub ${context}: expected ${field} to be a non-empty string.`);
}

export function readRequiredAuroHubNumberField(
  source: Record<string, unknown>,
  field: string,
  context: string,
): number {
  const value = source[field];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  throw new Error(`Malformed AuroHub ${context}: expected ${field} to be a number.`);
}

export function readAuroHubBooleanField(
  source: Record<string, unknown>,
  field: string,
  context: string,
): boolean | undefined {
  return source[field] === undefined
    ? undefined
    : readRequiredAuroHubBooleanField(source, field, context);
}

export function readAuroHubStringArrayField(
  source: Record<string, unknown>,
  field: string,
  context: string,
): string[] | undefined {
  return source[field] === undefined
    ? undefined
    : readRequiredAuroHubStringArrayField(source, field, context);
}

export function isDefaultAuroHubBaseUrl(baseUrl?: string): boolean {
  return resolveAuroHubBaseUrl(baseUrl) === resolveAuroHubBaseUrl(DEFAULT_AUROHUB_URL);
}

export function isAuroHubTelemetryDisabled(): boolean {
  const raw =
    normalizeOptionalString(process.env.AUROHUB_DISABLE_TELEMETRY) ??
    normalizeOptionalString(process.env.AURODHUB_DISABLE_TELEMETRY);
  if (!raw) {
    return false;
  }
  return isTruthyEnvValue(raw);
}
