# SDK API

The SDK gives each component a synchronous message handler. The host owns its state, serializes messages, and runs declared async requests outside the handler.

## Defining a port

A port groups related request and response contracts. Its runtime identity is created by the SDK, so component code does not coordinate ports with raw string identifiers.

```ts
const counterPort = definePort<{
  increment: {
    payload: { by: number };
    responses: { changed: { count: number } };
  };
  load: {
    payload: { userId: string };
    responses: {};
  };
}>();
```

## Defining a component

`handle` receives the current state, one mailbox message, and a context. It must return the next state synchronously.

```ts
const counter = defineComponent({
  name: "counter",
  ports: [counterPort],
  init: () => ({ count: 0 }),
  handle(state, message, { respond }) {
    if (counterPort.isRequest(message) && message.action === "increment") {
      const count = state.count + message.payload.by;
      respond(counterPort.response(message, "changed", { count }));
      return { count };
    }

    return state;
  },
});
```

An `async` handler is rejected by TypeScript. Responses and follow-up messages are staged through the context so they are only published after the handler returns successfully.

## Using multiple ports

A component declares every boundary it accepts through `ports`. The handler message and response types are inferred from the complete tuple.

```ts
const component = defineComponent({
  name: "counter",
  ports: [counterPort, adminPort],
  init: () => ({ count: 0 }),
  handle(state, message, { respond }) {
    if (counterPort.isRequest(message)) {
      // message is narrowed to a counter request
    }

    if (adminPort.isRequest(message)) {
      // message is narrowed to an admin request
    }

    return state;
  },
});
```

Port objects provide the association. Components do not repeat port names or manually build a request union.

## Handling required-port responses

Requests sent through a required port can return a response as a later mailbox message.

```ts
const component = defineComponent({
  name: "consumer",
  ports: [consumerPort],
  requires: [dataPort],
  init: () => ({ value: null as string | null }),
  handle(state, message, { send }) {
    if (consumerPort.isRequest(message)) {
      send(dataPort.request("read", { key: message.payload.key }));
      return state;
    }

    if (
      dataPort.isResponse(message) &&
      message.requestAction === "read" &&
      message.action === "found"
    ) {
      return { value: message.payload.value };
    }

    return state;
  },
});
```

`isResponse` narrows the message to that port's response union. Response correlation is created automatically from the request being answered.

## Declaring async requests

Async requests are named, internal component capabilities. Their implementation and default configuration live in the component declaration.

```ts
const userCounter = defineComponent({
  name: "user-counter",
  ports: [counterPort],
  asyncRequests: {
    loadCount: {
      timeout: 5_000,
      async execute(
        { userId }: { userId: string },
        { signal }: { signal: AbortSignal },
      ) {
        const response = await fetch(`/users/${userId}/count`, { signal });
        return (await response.json()) as number;
      },
    },
  },
  init: () => ({ count: 0, status: "idle" as const, pending: null as string | null }),
  handle(state, message, { asyncRequests, run }) {
    if (counterPort.isRequest(message) && message.action === "load") {
      const execution = run(asyncRequests.loadCount, {
        userId: message.payload.userId,
      });
      return { ...state, status: "loading" as const, pending: execution.id };
    }

    if (
      asyncRequests.loadCount.succeeded(message) &&
      message.executionId === state.pending
    ) {
      return {
        count: message.value,
        status: "idle" as const,
        pending: null,
      };
    }

    if (
      (asyncRequests.loadCount.failed(message) ||
        asyncRequests.loadCount.timedOut(message)) &&
      message.executionId === state.pending
    ) {
      return { ...state, status: "idle" as const, pending: null };
    }

    return state;
  },
});
```

The declaration key, such as `loadCount`, is the async request name. `run` only stages execution during the handler turn. The host commits the returned state before calling `execute`.

## Overriding configuration

Call sites can override declaration-level configuration for one execution:

```ts
run(asyncRequests.loadCount, { userId }, { timeout: 1_000 });
```

The host aborts the supplied `AbortSignal` when a timeout wins. Success, failure, and timeout are mutually exclusive terminal outcomes; late results are ignored.

## Running a component

```ts
const host = createHost(counter);
const responses = await host.send(
  counterPort.request("increment", { by: 2 }),
);

console.log(responses);
console.log(host.getState());
```

`send` processes the request synchronously through the mailbox but does not wait for async requests. `waitForIdle` is available when tests or controlled shutdown need to wait for all current async work and resulting mailbox messages.

Use `onResponse` when a runtime or connector needs every emitted response, including responses produced while handling an async outcome:

```ts
const host = createHost(component, {
  onResponse(response, message) {
    route(response, message);
  },
});
```

## Replay data

Host events include ordered messages, state transitions, async request declarations, and async outcomes. Async request events contain the name, deterministic execution ID, input, effective timeout, and correlation ID.

During replay, recorded outcomes should be injected in their original mailbox order. The async `execute` function must not run again.

```ts
const host = createHost(component, { executeAsyncRequests: false });

await host.send(recordedRequest);
await host.deliverAsyncOutcome(recordedOutcome);
```

`deliverAsyncOutcome` verifies the execution name, ID, and correlation before accepting an outcome. A replay controller should deliver recorded requests and outcomes in journal order.
