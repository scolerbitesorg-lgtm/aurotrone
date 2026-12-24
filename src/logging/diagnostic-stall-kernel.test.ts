import { expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const port1 = { unref: vi.fn(), close: vi.fn() };
  const port2 = { close: vi.fn() };
  const worker = { on: vi.fn(), unref: vi.fn(), terminate: vi.fn() };
  return { port1, port2, worker };
});

vi.mock("node:worker_threads", async (original) => {
  const actual = await original<typeof import("node:worker_threads")>();
  // The source constructs both, so the stubs have to be constructors, not arrow functions.
  class FakeMessageChannel {
    port1 = fake.port1;
    port2 = fake.port2;
  }
  class FakeWorker {
    on = fake.worker.on;
    unref = fake.worker.unref;
    terminate = fake.worker.terminate;
  }
  return {
    ...actual,
    get isMainThread() {
      return true;
    },
    MessageChannel: FakeMessageChannel,
    receiveMessageOnPort: () => undefined,
    Worker: FakeWorker,
  };
});

vi.mock("../infra/runtime-worker-url.js", async (original) => ({
  ...(await original<typeof import("../infra/runtime-worker-url.js")>()),
  resolveRuntimeWorkerUrl: () => new URL("file:///fake/stall-observer.js"),
  resolveRuntimeWorkerThreadExecArgv: () => [],
}));

vi.mock("./diagnostic-profile.js", async (original) => ({
  ...(await original<typeof import("./diagnostic-profile.js")>()),
  hasProfilerConflict: () => false,
}));

import { createStallKernelRecorder } from "./diagnostic-stall-kernel.js";

it("unrefs the main-side MessagePort so a recording process can exit on its own", () => {
  const recorder = createStallKernelRecorder(() => {}, "/fake/package");

  expect(recorder).toBeDefined();
  expect(fake.port1.unref).toHaveBeenCalledOnce();
  expect(fake.worker.unref).toHaveBeenCalledOnce();
  expect(recorder?.take()).toBe("");
});
