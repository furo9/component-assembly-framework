import assert from "node:assert/strict";
import test from "node:test";
import {
  createHost,
  defineComponent,
  definePort,
  type AsyncRequestDeclarations,
} from "../src/index.js";

const testPort = definePort<{
  add: {
    payload: { by: number };
    responses: { changed: { value: number } };
  };
  sequence: { payload: {}; responses: {} };
  load: { payload: { by: number; delay: number }; responses: {} };
  fail: { payload: {}; responses: {} };
  timeout: { payload: {}; responses: {} };
}>();

const controlPort = definePort<{
  set: {
    payload: { value: number };
    responses: { changed: { value: number } };
  };
}>();

const dependencyPort = definePort<{
  calculate: {
    payload: { value: number };
    responses: { calculated: { value: number } };
  };
}>();

let delayedAddExecutions = 0;

const testAsyncRequests = {
  delayedAdd: {
    timeout: 50,
    execute: async (
      { by, delay }: { by: number; delay: number },
      { signal }: { signal: AbortSignal },
    ) => {
      delayedAddExecutions += 1;
      await wait(delay, signal);
      return by;
    },
  },
  fail: {
    execute: async () => {
      throw new Error("request failed");
    },
  },
  slow: {
    timeout: 100,
    execute: async (_input: {}, { signal }: { signal: AbortSignal }) => {
      await wait(100, signal);
      return true;
    },
  },
} satisfies AsyncRequestDeclarations;

type TestState = {
  value: number;
  status: "idle" | "loading" | "failed" | "timed-out";
  pending: string | null;
};

const testComponent = defineComponent({
  name: "test",
  ports: [testPort, controlPort],
  requires: [dependencyPort],
  asyncRequests: testAsyncRequests,
  init: (): TestState => ({ value: 0, status: "idle", pending: null }),
  handle(state, message, { asyncRequests, dispatch, respond, run }): TestState {
    if (testPort.isRequest(message)) {
      switch (message.action) {
        case "add": {
          const value = state.value + message.payload.by;
          respond(testPort.response(message, "changed", { value }));
          return { ...state, value };
        }
        case "sequence":
          dispatch(testPort.request("add", { by: 1 }));
          dispatch(testPort.request("add", { by: 2 }));
          return state;
        case "load": {
          const execution = run(asyncRequests.delayedAdd, message.payload);
          return { ...state, status: "loading", pending: execution.id };
        }
        case "fail": {
          const execution = run(asyncRequests.fail, {});
          return { ...state, status: "loading", pending: execution.id };
        }
        case "timeout": {
          const execution = run(asyncRequests.slow, {}, { timeout: 1 });
          return { ...state, status: "loading", pending: execution.id };
        }
      }
    }

    if (controlPort.isRequest(message) && message.action === "set") {
      respond(
        controlPort.response(message, "changed", {
          value: message.payload.value,
        }),
      );
      return { ...state, value: message.payload.value };
    }

    if (
      dependencyPort.isResponse(message) &&
      message.requestAction === "calculate" &&
      message.action === "calculated"
    ) {
      return { ...state, value: message.payload.value };
    }

    if (
      asyncRequests.delayedAdd.succeeded(message) &&
      message.executionId === state.pending
    ) {
      return {
        value: state.value + message.value,
        status: "idle",
        pending: null,
      };
    }

    if (
      asyncRequests.fail.failed(message) &&
      message.executionId === state.pending
    ) {
      return { ...state, status: "failed", pending: null };
    }

    if (
      asyncRequests.slow.timedOut(message) &&
      message.executionId === state.pending
    ) {
      return { ...state, status: "timed-out", pending: null };
    }

    return state;
  },
});

test("runs a synchronous handler and returns its responses", async () => {
  const host = createHost(testComponent);
  const responses = await host.send(testPort.request("add", { by: 3 }));

  assert.equal(host.getState().value, 3);
  assert.deepEqual(responses.map((response) => response.payload), [{ value: 3 }]);
});

test("processes dispatched messages in declaration order", async () => {
  const host = createHost(testComponent);
  const responses = await host.send(testPort.request("sequence", {}));

  assert.equal(host.getState().value, 3);
  assert.deepEqual(responses.map((response) => response.payload), [
    { value: 1 },
    { value: 3 },
  ]);
});

test("accepts requests from every declared component port", async () => {
  const host = createHost(testComponent);
  const responses = await host.send(controlPort.request("set", { value: 7 }));

  assert.equal(host.getState().value, 7);
  assert.deepEqual(responses.map((response) => response.payload), [{ value: 7 }]);
});

test("delivers required-port responses through the mailbox", async () => {
  const host = createHost(testComponent);
  const request = dependencyPort.request(
    "calculate",
    { value: 3 },
    { requestId: "calculate-1" },
  );

  await host.deliverResponse(
    dependencyPort.response(request, "calculated", { value: 6 }),
  );

  assert.equal(host.getState().value, 6);
});

test("rejects responses from undeclared required ports", async () => {
  const otherPort = definePort<{
    calculate: {
      payload: { value: number };
      responses: { calculated: { value: number } };
    };
  }>();
  const request = otherPort.request("calculate", { value: 3 });

  await assert.rejects(
    createHost(testComponent).deliverResponse(
      otherPort.response(request, "calculated", { value: 6 }),
    ),
    /undeclared required port/,
  );
});

test("executes a declared async request after committing state", async () => {
  const host = createHost(testComponent);

  await host.send(testPort.request("load", { by: 4, delay: 5 }));
  assert.equal(host.getState().status, "loading");

  await host.waitForIdle();
  assert.deepEqual(host.getState(), { value: 4, status: "idle", pending: null });
});

test("does not block the mailbox while an async request runs", async () => {
  const host = createHost(testComponent);

  await host.send(testPort.request("load", { by: 4, delay: 20 }));
  await host.send(testPort.request("add", { by: 1 }));

  assert.equal(host.getState().value, 1);
  assert.equal(host.getState().status, "loading");
  await host.waitForIdle();
  assert.equal(host.getState().value, 5);
});

test("delivers async failures through the mailbox", async () => {
  const host = createHost(testComponent);

  await host.send(testPort.request("fail", {}));
  await host.waitForIdle();

  assert.equal(host.getState().status, "failed");
});

test("allows call sites to override a declared timeout", async () => {
  const host = createHost(testComponent);

  await host.send(testPort.request("timeout", {}));
  await host.waitForIdle();

  assert.equal(host.getState().status, "timed-out");
});

test("emits replayable async request and outcome metadata", async () => {
  const events: Array<{ kind: string; [key: string]: unknown }> = [];
  const host = createHost(testComponent, {
    onEvent: (event) => events.push(event),
  });

  await host.send(
    testPort.request("load", { by: 1, delay: 1 }, { requestId: "load-1" }),
  );
  await host.waitForIdle();

  const requested = events.find((event) => event.kind === "async-requested");
  const outcome = events.find((event) => event.kind === "async-outcome");
  assert.equal(requested?.executionId, "load-1:1:delayedAdd:1");
  assert.equal(requested?.timeout, 50);
  assert.equal((outcome?.outcome as { status?: string }).status, "succeeded");
});

test("injects recorded outcomes without executing async work again", async () => {
  let recordedOutcome: import("../src/index.js").AnyAsyncRequestOutcome | undefined;
  const recordingHost = createHost(testComponent, {
    onEvent(event) {
      if (event.kind === "async-outcome") {
        recordedOutcome = event.outcome;
      }
    },
  });

  await recordingHost.send(
    testPort.request("load", { by: 2, delay: 1 }, { requestId: "replay-1" }),
  );
  await recordingHost.waitForIdle();
  assert.ok(recordedOutcome);

  const executionsBeforeReplay = delayedAddExecutions;
  const replayHost = createHost(testComponent, { executeAsyncRequests: false });
  await replayHost.send(
    testPort.request("load", { by: 2, delay: 1 }, { requestId: "replay-1" }),
  );
  await replayHost.deliverAsyncOutcome(recordedOutcome);
  await replayHost.waitForIdle();

  assert.equal(delayedAddExecutions, executionsBeforeReplay);
  assert.equal(replayHost.getState().value, 2);
});

test("associates requests with the port object that created them", async () => {
  const otherPort = definePort<{
    add: { payload: { by: number }; responses: {} };
  }>();

  await assert.rejects(
    createHost(testComponent).send(otherPort.request("add", { by: 1 })),
    /another port/,
  );
});

function wait(duration: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, duration);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
