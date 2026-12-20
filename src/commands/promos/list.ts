import { sanitizeTerminalText } from "../../../packages/terminal-core/src/safe-text.js";
import { formatCliCommand } from "../../cli/command-format.js";
import { AuroHubRequestError } from "../../infra/aurohub-client.js";
import { fetchAuroHubPromotions, type AuroHubPromotion } from "../../infra/aurohub-promotions.js";
import { type RuntimeEnv, writeRuntimeJson } from "../../runtime.js";

export async function promosListCommand(opts: { json?: boolean }, runtime: RuntimeEnv) {
  let promotions: AuroHubPromotion[];
  try {
    promotions = await fetchAuroHubPromotions();
  } catch (error) {
    if (!(error instanceof AuroHubRequestError) || error.status !== 404) {
      throw error;
    }
    if (opts.json) {
      writeRuntimeJson(runtime, { promotions: [] });
    } else {
      runtime.log("Promotions are not available from AuroHub yet.");
    }
    return;
  }
  if (opts.json) {
    writeRuntimeJson(runtime, { promotions });
    return;
  }
  if (promotions.length === 0) {
    runtime.log("No active promotions right now.");
    return;
  }
  const safe = sanitizeTerminalText;
  for (const promotion of promotions) {
    const sponsor = promotion.sponsor ? ` — ${safe(promotion.sponsor)}` : "";
    const title = safe(promotion.title);
    const daysLeft = Math.max(0, Math.floor((promotion.endsAt - Date.now()) / 86_400_000));
    const windowEnd =
      daysLeft === 0 ? "ends today" : daysLeft === 1 ? "1 day left" : `${daysLeft} days left`;
    runtime.log(`${title}${sponsor} (${windowEnd})`);
    runtime.log(`  ${safe(promotion.blurb)}`);
    for (const model of promotion.models) {
      const alias = model.alias ? ` (${safe(model.alias)})` : "";
      const suggested = model.suggestedDefault ? " — suggested default" : "";
      runtime.log(`  · ${safe(model.modelRef)}${alias}${suggested}`);
    }
    runtime.log(`  Claim: ${formatCliCommand(`aurotrone promos claim ${safe(promotion.slug)}`)}`);
  }
}
