import { theme } from "../../packages/terminal-core/src/theme.js";
import {
  formatNonAuroHubInstallWarning,
  NON_AUROHUB_INSTALL_FORCE_FLAG,
  type NonAuroHubInstallSourceClass,
} from "../plugins/install-provenance.js";
import type { RuntimeEnv } from "../runtime.js";
import { promptYesNo } from "./prompt.js";

export {
  NON_AUROHUB_INSTALL_FORCE_FLAG,
  type NonAuroHubInstallSourceClass,
} from "../plugins/install-provenance.js";

export async function confirmNonAuroHubInstall(params: {
  acknowledged?: boolean;
  runtime: RuntimeEnv;
  sourceClass: NonAuroHubInstallSourceClass;
  spec: string;
}): Promise<boolean> {
  const warning = formatNonAuroHubInstallWarning({
    sourceClass: params.sourceClass,
    spec: params.spec,
  });
  if (params.acknowledged || (process.stdin.isTTY && process.stdout.isTTY)) {
    params.runtime.log(theme.warn(warning));
    return params.acknowledged || (await promptYesNo("Install this non-AuroHub plugin source?"));
  }
  params.runtime.error(
    `${warning}\nInstall cancelled; rerun with ${NON_AUROHUB_INSTALL_FORCE_FLAG} after reviewing the source.`,
  );
  return false;
}
