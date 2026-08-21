import { createHost } from "@furo9/ccf-sdk";
import { counterPort } from "@furo9/ccf-example-counter-port";
import { counterComponent } from "./counter.js";

export async function runIncrementScenario() {
  const host = createHost(counterComponent);
  return host.send(counterPort.request("increment", { by: 2 }));
}

export async function runLoadScenario() {
  const host = createHost(counterComponent);
  await host.send(counterPort.request("load", { userId: "user-123" }));
  await host.waitForIdle();
  return host.getState();
}

export async function runResetScenario() {
  const host = createHost(counterComponent);
  await host.send(counterPort.request("increment", { by: 2 }));
  return host.send(counterPort.request("reset", { reason: "manual" }));
}
