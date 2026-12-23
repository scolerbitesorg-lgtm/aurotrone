// A captcha is handed to the user, never solved by the agent.
//
// Reading the widget, typing the answer or dragging the handle is the one place where being wrong is
// indistinguishable from being a bot, and it is the user's own account that gets flagged. So a
// detected challenge is photographed, described in one plain sentence and handed over, and the run
// waits for the human instead of guessing.
//
// Detection is a pure function over markup plus a selector table for the live page, so the decision
// can be tested without a browser; the handoff and the wait take injected functions for the same
// reason.

export type CaptchaKind =
  | "turnstile"
  | "recaptcha"
  | "hcaptcha"
  | "funcaptcha"
  | "slider"
  | "image_grid"
  | "text_image"
  | "unknown";

export type CaptchaMark = { kind: CaptchaKind; pattern: RegExp };

/** Markup tells you which widget is on the page. Order matters: the first match wins. */
export const CAPTCHA_MARKS: readonly CaptchaMark[] = [
  { kind: "turnstile", pattern: /cf-turnstile|challenges\.cloudflare\.com\/turnstile/i },
  { kind: "recaptcha", pattern: /g-recaptcha|recaptcha\/api2|www\.google\.com\/recaptcha|grecaptcha/i },
  { kind: "hcaptcha", pattern: /h-captcha|hcaptcha\.com\/1\/api\.js|data-hcaptcha/i },
  { kind: "funcaptcha", pattern: /funcaptcha|arkoselabs|arkose/i },
  // A slider challenge is only recognised here, never dragged: it is handed over like the rest.
  {
    kind: "slider",
    pattern: /nc_1_n1z|geetest_slider|slide[- ]to[- ]verify|drag the slider|slider[-_ ]?captcha|sliderCaptcha|puzzle-slider/i,
  },
  { kind: "image_grid", pattern: /image[-_ ]?grid|select all (squares|images)|grid-captcha/i },
  { kind: "text_image", pattern: /captcha/i },
];

/** Selectors used on the live page to find (and photograph) the widget. */
export const CAPTCHA_SELECTORS: Readonly<Record<CaptchaKind, string>> = {
  turnstile: ".cf-turnstile, iframe[src*='challenges.cloudflare.com']",
  recaptcha: ".g-recaptcha, iframe[src*='recaptcha']",
  hcaptcha: ".h-captcha, iframe[src*='hcaptcha.com']",
  funcaptcha: "#arkose, iframe[src*='arkoselabs'], iframe[src*='funcaptcha']",
  slider:
    "#nc_1_n1z, .geetest_slider_button, .slider-handle, [class*='slider'] [class*='handle'], [class*='slider'] button",
  image_grid:
    "img[src*='captcha'], img[id*='captcha'], img[alt*='captcha' i], #captcha img, .captcha img, #captcha, .captcha",
  text_image: "img[src*='captcha'], img[alt*='captcha' i], #captcha img, [id*='captcha'] img, [id*='captcha']",
  unknown: "[id*='captcha'], [class*='captcha'], iframe[src*='captcha']",
};

/** What the user is told. One sentence, no jargon, no instruction to the agent. */
export const HANDOFF_TEXT =
  "ye captcha hai, main isse khud solve nahi karunga — tum solve karo, phir main wahin se aage badhunga";

/** Which challenge this markup contains, or null when there is none. Pure. */
export function detectCaptchaKind(markup: string | null | undefined): CaptchaKind | null {
  const text = String(markup ?? "");
  if (!text) {
    return null;
  }
  for (const mark of CAPTCHA_MARKS) {
    if (mark.pattern.test(text)) {
      return mark.kind;
    }
  }
  return null;
}

export type CaptchaHandoff = {
  status: "handoff";
  kind: CaptchaKind;
  screenshotPath: string | null;
  waitedSeconds: number;
  message: string;
  note: string;
  reason?: string;
};

/**
 * Stop here and hand the challenge over: a picture, a plain sentence, and nothing attempted. No
 * answer is typed, no cell is tapped, no handle is dragged.
 */
export function handoffCaptcha(input: {
  kind?: CaptchaKind;
  screenshotPath?: string | null;
  waitedSeconds?: number;
  reason?: string;
}): CaptchaHandoff {
  const kind = input.kind ?? "unknown";
  const waitedSeconds = Math.max(0, Math.round(Number(input.waitedSeconds) || 0));
  const result: CaptchaHandoff = {
    status: "handoff",
    kind,
    screenshotPath: input.screenshotPath ?? null,
    waitedSeconds,
    message: HANDOFF_TEXT,
    note: `challenge handed to the user (${kind}); nothing was typed, clicked or dragged`,
  };
  const reason = String(input.reason ?? "").trim();
  if (reason) {
    result.reason = reason;
  }
  return result;
}

export type WaitForHumanResult = {
  resumed: boolean;
  kind: CaptchaKind;
  waitedSeconds: number;
  polls: number;
  reason?: string;
};

/**
 * Wait for the human to clear the challenge. Polls the page and returns as soon as the widget is
 * gone, so the run continues from where it stopped instead of starting the step again.
 */
export async function waitForHuman(input: {
  kind?: CaptchaKind;
  detect: () => Promise<CaptchaKind | null> | CaptchaKind | null;
  timeoutSeconds?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}): Promise<WaitForHumanResult> {
  const kind = input.kind ?? "unknown";
  const limitSeconds = Math.max(5, Math.min(Number(input.timeoutSeconds) || 300, 900));
  const pollMs = Math.max(500, Number(input.pollMs) || 2000);
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = input.now ?? (() => Date.now());
  const startedAt = now();
  let polls = 0;
  while (now() - startedAt < limitSeconds * 1000) {
    polls += 1;
    const stillThere = await input.detect();
    if (!stillThere) {
      return { resumed: true, kind, waitedSeconds: Math.round((now() - startedAt) / 100) / 10, polls };
    }
    await sleep(pollMs);
  }
  return {
    resumed: false,
    kind,
    waitedSeconds: limitSeconds,
    polls,
    reason: `still on the page after ${limitSeconds}s`,
  };
}

/** One line for the user or a log. */
export function describeCaptchaHandoff(result: CaptchaHandoff): string {
  const picture = result.screenshotPath ? " (screenshot attached)" : "";
  const why = result.reason ? ` [${result.reason}]` : "";
  return `captcha handoff: ${result.kind}${picture}${why}`;
}
