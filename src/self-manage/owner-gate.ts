// Self-management belongs to the owner alone.
//
// The check lives here, in code, and every self-management entry point calls it before it reads or
// changes anything. A prompt that says "only the owner" is advice; this is the gate.

export const SELF_MANAGE_SCOPE = "operator.admin";

export type SelfManageCaller = {
  channel?: string | null;
  telegramUserId?: string | null;
  gatewayClientScopes?: readonly string[] | null;
};

export type SelfManagePolicy = {
  ownerTelegramIds: readonly string[];
  ownerScopes?: readonly string[];
};

export type SelfManageDecision =
  | { allowed: true; via: "telegram" | "scope" }
  | { allowed: false; reason: string };

/** Owner ids come from the environment so the gate never depends on a prompt or a message. */
export function ownerIdsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return String(env.AUROTRONE_OWNER_TELEGRAM_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function decideSelfManage(
  caller: SelfManageCaller,
  policy: SelfManagePolicy,
): SelfManageDecision {
  const channel = String(caller.channel ?? "").trim().toLowerCase();
  const telegramId = String(caller.telegramUserId ?? "").trim();
  const onTelegram = channel === "" || channel === "telegram";
  if (onTelegram && telegramId && policy.ownerTelegramIds.includes(telegramId)) {
    return { allowed: true, via: "telegram" };
  }
  const scopes = caller.gatewayClientScopes ?? [];
  const ownerScopes = policy.ownerScopes ?? [SELF_MANAGE_SCOPE];
  if (ownerScopes.some((scope) => scopes.includes(scope))) {
    return { allowed: true, via: "scope" };
  }
  return { allowed: false, reason: "self-management is owner-only" };
}

/** The one message a non-owner ever gets. It names no capability and suggests no workaround. */
export const SELF_MANAGE_DENIED_TEXT = "self-management is owner-only";
