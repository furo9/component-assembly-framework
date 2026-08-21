import assert from "node:assert/strict";
import test from "node:test";
import { defineComponent, definePort } from "@furo9/ccf-sdk";
import { connect, createApp } from "../src/index.js";

const sourcePort = definePort<{
  trigger: { payload: { value: number }; responses: {} };
}>();

const targetPort = definePort<{
  receive: { payload: { value: number }; responses: {} };
}>();

const source = defineComponent({
  name: "source",
  ports: [sourcePort],
  requires: [targetPort],
  init: () => ({ sent: 0 }),
  handle(state, message, { send }) {
    if (!sourcePort.isRequest(message)) {
      return state;
    }

    send(targetPort.request("receive", message.payload));
    return { sent: state.sent + 1 };
  },
});

const target = defineComponent({
  name: "target",
  ports: [targetPort],
  init: () => ({ received: [] as number[] }),
  handle(state, message) {
    if (!targetPort.isRequest(message)) {
      return state;
    }

    return { received: [...state.received, message.payload.value] };
  },
});

test("routes requests between connected components", async () => {
  const app = createApp({
    components: [source, target],
    connectors: [connect(source, targetPort, target)],
  });

  await app.send(source, sourcePort.request("trigger", { value: 7 }));
  await app.waitForIdle();

  assert.deepEqual(app.getState(source), { sent: 1 });
  assert.deepEqual(app.getState(target), { received: [7] });
});

test("requires every required port to have one connector", () => {
  assert.throws(
    () => createApp({ components: [source, target] }),
    /requires exactly one connector/,
  );
});
