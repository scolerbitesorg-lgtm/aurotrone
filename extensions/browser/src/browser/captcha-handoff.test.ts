import { describe, expect, it } from "vitest";
import {
  CAPTCHA_SELECTORS,
  HANDOFF_TEXT,
  describeCaptchaHandoff,
  detectCaptchaKind,
  handoffCaptcha,
  waitForHuman,
} from "./captcha-handoff.js";

describe("detectCaptchaKind", () => {
  it("names the widget the markup contains", () => {
    expect(detectCaptchaKind('<div class="g-recaptcha"></div>')).toBe("recaptcha");
    expect(detectCaptchaKind('<div class="h-captcha"></div>')).toBe("hcaptcha");
    expect(detectCaptchaKind('<iframe src="https://arkoselabs.com/x"></iframe>')).toBe("funcaptcha");
    expect(detectCaptchaKind('<div class="cf-turnstile"></div>')).toBe("turnstile");
  });

  it("recognises a slider challenge from its markup", () => {
    expect(detectCaptchaKind('<span id="nc_1_n1z"></span>')).toBe("slider");
    expect(detectCaptchaKind('<div class="geetest_slider_button"></div>')).toBe("slider");
    expect(detectCaptchaKind("please drag the slider to verify")).toBe("slider");
  });

  it("says nothing when the page has no challenge", () => {
    expect(detectCaptchaKind("<html><body>hello</body></html>")).toBeNull();
    expect(detectCaptchaKind("")).toBeNull();
    expect(detectCaptchaKind(null)).toBeNull();
  });

  it("keeps a selector for every kind, so the widget can be photographed", () => {
    for (const kind of ["turnstile", "recaptcha", "hcaptcha", "funcaptcha", "slider", "image_grid", "text_image", "unknown"] as const) {
      expect(CAPTCHA_SELECTORS[kind].length).toBeGreaterThan(3);
    }
  });
});

describe("handoffCaptcha", () => {
  it("hands the challenge over with one plain sentence and attempts nothing", () => {
    const result = handoffCaptcha({ kind: "recaptcha", screenshotPath: "/tmp/shot.png", waitedSeconds: 12.4 });
    expect(result.status).toBe("handoff");
    expect(result.kind).toBe("recaptcha");
    expect(result.screenshotPath).toBe("/tmp/shot.png");
    expect(result.waitedSeconds).toBe(12);
    expect(result.message).toBe(HANDOFF_TEXT);
    expect(result.note).toContain("nothing was typed, clicked or dragged");
    expect(result).not.toHaveProperty("reason");
  });

  it("carries the reason when there is one, and survives a missing picture", () => {
    const result = handoffCaptcha({ kind: "slider", reason: "no token appeared after 30s" });
    expect(result.screenshotPath).toBeNull();
    expect(result.reason).toBe("no token appeared after 30s");
    expect(result.kind).toBe("slider");
  });
});

describe("waitForHuman", () => {
  it("resumes as soon as the widget is gone", async () => {
    const answers = ["recaptcha", "recaptcha", null];
    let clock = 0;
    const result = await waitForHuman({
      kind: "recaptcha",
      detect: () => answers.shift() ?? null,
      pollMs: 2000,
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
    });
    expect(result.resumed).toBe(true);
    expect(result.polls).toBe(3);
    expect(result.waitedSeconds).toBe(4);
  });

  it("stops waiting after the timeout and says so", async () => {
    let clock = 0;
    const result = await waitForHuman({
      kind: "hcaptcha",
      detect: () => "hcaptcha",
      timeoutSeconds: 5,
      pollMs: 1000,
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
    });
    expect(result.resumed).toBe(false);
    expect(result.waitedSeconds).toBe(5);
    expect(result.reason).toBe("still on the page after 5s");
  });
});

describe("describeCaptchaHandoff", () => {
  it("reads as one line for the user", () => {
    expect(describeCaptchaHandoff(handoffCaptcha({ kind: "text_image", screenshotPath: "/tmp/a.png" }))).toBe(
      "captcha handoff: text_image (screenshot attached)",
    );
    expect(describeCaptchaHandoff(handoffCaptcha({ kind: "unknown", reason: "widget unreadable" }))).toBe(
      "captcha handoff: unknown [widget unreadable]",
    );
  });
});
