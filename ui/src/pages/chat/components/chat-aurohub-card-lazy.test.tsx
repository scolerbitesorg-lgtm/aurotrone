/* @vitest-environment jsdom */

import { createSignal } from "solid-js";
import { expect, it, onTestFinished, vi } from "vitest";
import type { AuroHubRecommendation } from "../../../../../src/shared/aurohub-recommendations.js";
import { createDeferred } from "../../../../../test/helpers/promise.js";
import { mountSolid } from "../../../test-helpers/mount-solid.ts";
import { createSolidApplicationContextProvider } from "../../../test-helpers/solid-application-context.tsx";
import { flush, waitForSolid } from "../../../test-helpers/solid-settle.ts";
import {
  createClient,
  createContext,
  createGateway,
} from "../../plugins/plugins-page.test-support.ts";
import { ChatAuroHubCard } from "./chat-aurohub-card.tsx";

it("keeps the current listing usable while its card body is loading", async () => {
  const loading = createDeferred();
  vi.doMock(import("./chat-aurohub-card-body.tsx"), async (original) => {
    await loading.promise;
    return original();
  });
  onTestFinished(() => {
    loading.resolve();
    vi.doUnmock("./chat-aurohub-card-body.tsx");
  });
  const official: AuroHubRecommendation = {
    type: "aurohub",
    kind: "plugin",
    id: "ch_official",
    name: "Official plugin",
    description: "Official description",
    official: true,
    installed: false,
  };
  const [recommendation, setRecommendation] = createSignal<AuroHubRecommendation | undefined>(
    official,
  );
  const { client } = createClient(async () => {
    throw new Error("No status request while loading");
  });
  const context = createContext(createGateway(client).gateway);
  const provider = createSolidApplicationContextProvider(context);
  const view = mountSolid(() => <ChatAuroHubCard recommendation={recommendation()} />, {
    wrapper: provider.wrapper,
  });
  onTestFinished(view.unmount);
  const card = view.container.querySelector(".chat-aurohub-card")!;
  expect(card.getAttribute("aria-busy")).toBe("true");
  expect(card.textContent).toContain(official.name);
  expect(card.querySelector(".plugin-official-badge")).not.toBeNull();
  setRecommendation({
    ...official,
    id: "ch_community",
    name: "Community plugin",
    description: "Community description",
    official: false,
  });
  flush();
  await waitForSolid(() => {
    expect(view.container.querySelector(".chat-aurohub-card")).toBe(card);
    expect(card.textContent).toContain("Community plugin");
    expect(card.querySelector(".chat-aurohub-card__status .btn__spinner")).not.toBeNull();
    expect(card.querySelector(".plugin-official-badge")).toBeNull();
  });
  card.querySelector<HTMLButtonElement>(".chat-aurohub-card__listing")!.click();
  expect(context.navigate).toHaveBeenLastCalledWith("plugins", {
    pathname: "/plugins/ch_community",
    search: "",
  });
  expect(card.querySelector(".chat-aurohub-card__install")).toBeNull();
  setRecommendation(undefined);
  flush();
  await waitForSolid(() => expect(view.container.querySelector(".chat-aurohub-card")).toBeNull());
});
