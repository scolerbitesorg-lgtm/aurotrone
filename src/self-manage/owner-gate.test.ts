import { describe, expect, it } from "vitest";
import {
  SELF_MANAGE_DENIED_TEXT,
  decideSelfManage,
  ownerIdsFromEnv,
} from "./owner-gate.js";

const policy = { ownerTelegramIds: ["232020418"] };

describe("self-management owner gate", () => {
  it("lets the owner in from their own Telegram id", () => {
    expect(decideSelfManage({ channel: "telegram", telegramUserId: "232020418" }, policy)).toEqual({
      allowed: true,
      via: "telegram",
    });
  });

  it("refuses another Telegram user", () => {
    const decision = decideSelfManage({ channel: "telegram", telegramUserId: "999" }, policy);
    expect(decision.allowed).toBe(false);
    expect(decision.allowed === false && decision.reason).toBe(SELF_MANAGE_DENIED_TEXT);
  });

  it("does not trust a Telegram id arriving on another channel", () => {
    const decision = decideSelfManage(
      { channel: "slack", telegramUserId: "232020418" },
      policy,
    );
    expect(decision.allowed).toBe(false);
  });

  it("lets an admin gateway session in by scope", () => {
    expect(decideSelfManage({ gatewayClientScopes: ["operator.admin"] }, policy)).toEqual({
      allowed: true,
      via: "scope",
    });
  });

  it("refuses a session without the admin scope", () => {
    expect(decideSelfManage({ gatewayClientScopes: ["operator.read"] }, policy).allowed).toBe(false);
  });

  it("refuses everyone when no owner is configured", () => {
    expect(decideSelfManage({ channel: "telegram", telegramUserId: "232020418" }, { ownerTelegramIds: [] }).allowed).toBe(false);
  });

  it("reads the owner list from the environment", () => {
    expect(ownerIdsFromEnv({ AUROTRONE_OWNER_TELEGRAM_IDS: "1, 22 ,,33" })).toEqual(["1", "22", "33"]);
    expect(ownerIdsFromEnv({})).toEqual([]);
  });
});
