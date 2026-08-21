import assert from "node:assert/strict";
import test from "node:test";
import {
  defineComponent,
  definePort,
  type PortRequestFromDefinition,
} from "@furo9/ccf-sdk";
import { connect, createApp } from "../src/index.js";

const sourcePort = definePort<{
  trigger: {
    payload: {
      value: number;
      duplicateRequest?: boolean;
      duplicateResponse?: boolean;
      delayed?: boolean;
      reuseAfterResponse?: boolean;
      wrongResponseAction?: boolean;
    };
    responses: {};
  };
}>();

const targetPort = definePort<{
  receive: {
    payload: {
      value: number;
      duplicateResponse?: boolean;
      delayed?: boolean;
      reuseAfterResponse?: boolean;
      wrongResponseAction?: boolean;
    };
    responses: { received: { value: number; reuseAfterResponse?: boolean } };
  };
  other: { payload: {}; responses: { otherReceived: {} } };
}>();

const source = defineComponent({
  name: "source",
  ports: [sourcePort],
  requires: [targetPort],
  init: () => ({ sent: 0, results: [] as number[] }),
  handle(state, message, { send }) {
    if (sourcePort.isRequest(message)) {
      const request = targetPort.request(
        "receive",
        {
          value: message.payload.value,
          duplicateResponse: message.payload.duplicateResponse,
          delayed: message.payload.delayed,
          reuseAfterResponse: message.payload.reuseAfterResponse,
          wrongResponseAction: message.payload.wrongResponseAction,
        },
        { requestId: `${message.requestId}:target` },
      );
      send(request);
      if (message.payload.duplicateRequest) {
        send(request);
      }
      return { ...state, sent: state.sent + 1 };
    }

    if (targetPort.isResponse(message) && message.action === "received") {
      if (message.payload.reuseAfterResponse) {
        send(
          targetPort.request(
            "receive",
            { value: message.payload.value },
            { requestId: message.correlationId },
          ),
        );
      }
      return { ...state, results: [...state.results, message.payload.value] };
    }

    return state;
  },
});

type TargetState = {
  received: number[];
  pending: Extract<
    PortRequestFromDefinition<typeof targetPort>,
    { action: "receive" }
  > | null;
};

const target = defineComponent({
  name: "target",
  ports: [targetPort],
  asyncRequests: {
    finish: {
      timeout: 50,
      async execute({ value }: { value: number }) {
        await new Promise((resolve) => setTimeout(resolve, 2));
        return value * 2;
      },
    },
  },
  init: (): TargetState => ({ received: [], pending: null }),
  handle(state, message, { asyncRequests, respond, run }): TargetState {
    if (targetPort.isRequest(message) && message.action === "receive") {
      const nextState = {
        received: [...state.received, message.payload.value],
        pending: null,
      };
      if (message.payload.delayed) {
        run(asyncRequests.finish, message.payload);
        return { ...nextState, pending: message };
      }

      if (message.payload.wrongResponseAction) {
        const wrongRequest = targetPort.request(
          "other",
          {},
          { requestId: message.requestId },
        );
        respond(targetPort.response(wrongRequest, "otherReceived", {}));
        return nextState;
      }

      respond(
        targetPort.response(message, "received", {
          value: message.payload.value * 2,
          reuseAfterResponse: message.payload.reuseAfterResponse,
        }),
      );
      if (message.payload.duplicateResponse) {
        respond(
          targetPort.response(message, "received", {
            value: message.payload.value * 2,
            reuseAfterResponse: message.payload.reuseAfterResponse,
          }),
        );
      }
      return nextState;
    }

    if (asyncRequests.finish.succeeded(message) && state.pending !== null) {
      respond(
        targetPort.response(state.pending, "received", {
          value: message.value,
          reuseAfterResponse: state.pending.payload.reuseAfterResponse,
        }),
      );
      if (state.pending.payload.duplicateResponse) {
        respond(
          targetPort.response(state.pending, "received", {
            value: message.value,
            reuseAfterResponse: state.pending.payload.reuseAfterResponse,
          }),
        );
      }
      return { ...state, pending: null };
    }

    return state;
  },
});

test("routes requests between connected components", async () => {
  const app = createApp({
    components: [source, target],
    connectors: [connect(source, targetPort, target)],
  });

  await app.send(source, sourcePort.request("trigger", { value: 7 }));
  await app.waitForIdle();

  assert.deepEqual(app.getState(source), { sent: 1, results: [14] });
  assert.deepEqual(app.getState(target), { received: [7], pending: null });
});

test("routes responses produced after internal async work", async () => {
  const app = createApp({
    components: [source, target],
    connectors: [connect(source, targetPort, target)],
  });

  await app.send(
    source,
    sourcePort.request("trigger", { value: 4, delayed: true }),
  );
  await app.waitForIdle();

  assert.deepEqual(app.getState(source).results, [8]);
});

test("requires every required port to have one connector", () => {
  assert.throws(
    () => createApp({ components: [source, target] }),
    /requires exactly one connector/,
  );
});

test("rejects duplicate live request IDs", async () => {
  const app = createApp({
    components: [source, target],
    connectors: [connect(source, targetPort, target)],
  });

  await app.send(
    source,
    sourcePort.request("trigger", { value: 1, duplicateRequest: true }),
  );

  await assert.rejects(app.waitForIdle(), /App routing failed/);
});

test("delivers only one terminal response", async () => {
  const app = createApp({
    components: [source, target],
    connectors: [connect(source, targetPort, target)],
  });

  await app.send(
    source,
    sourcePort.request("trigger", { value: 1, duplicateResponse: true }),
  );

  await assert.rejects(app.waitForIdle(), /App routing failed/);
  assert.deepEqual(app.getState(source).results, [2]);
});

test("rejects request ID reuse from a response handler", async () => {
  const app = createApp({
    components: [source, target],
    connectors: [connect(source, targetPort, target)],
  });

  await app.send(
    source,
    sourcePort.request("trigger", { value: 1, reuseAfterResponse: true }),
  );

  await assert.rejects(app.waitForIdle(), /App routing failed/);
  assert.deepEqual(app.getState(source).results, [2]);
});

test("rejects a response for another action on the same port", async () => {
  const app = createApp({
    components: [source, target],
    connectors: [connect(source, targetPort, target)],
  });

  await app.send(
    source,
    sourcePort.request("trigger", { value: 1, wrongResponseAction: true }),
  );

  await assert.rejects(app.waitForIdle(), /App routing failed/);
  assert.deepEqual(app.getState(source).results, []);
});
