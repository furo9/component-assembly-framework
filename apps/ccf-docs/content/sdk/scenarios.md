# SDK scenarios

These snippets use the `counterPort` and component APIs from the API page.

## Updating state

The host retains state between messages. The handler only returns the next state.

```ts
const host = createHost(counter);

await host.send(counterPort.request("increment", { by: 2 }));
await host.send(counterPort.request("increment", { by: 3 }));

host.getState(); // { count: 5 }
```

## Emitting a response

Use `respond` to stage a typed response during the handler turn.

```ts
handle(state, message, { respond }) {
  if (counterPort.isRequest(message) && message.action === "increment") {
    const count = state.count + message.payload.by;
    respond(counterPort.response(message, "changed", { count }));
    return { count };
  }

  return state;
}
```

## Dispatching an internal message

Use `dispatch` when a component request should be processed again through the same mailbox without asynchronous work.

```ts
handle(state, message, { dispatch }) {
  if (counterPort.isRequest(message) && message.action === "resetTwice") {
    dispatch(counterPort.request("reset", {}));
  }

  return state;
}
```

## Receiving a dependency response

A response from a required port returns as a later mailbox message:

```ts
if (profilePort.isResponse(message) && message.action === "found") {
  return { ...state, profile: message.payload.profile };
}
```

The handler remains synchronous. It does not await the component that provides the required port.

## Running internal async work

Use a named declaration for work that leaves the synchronous handler turn.

```ts
asyncRequests: {
  loadCount: {
    timeout: 5_000,
    execute: async (
      { userId }: { userId: string },
      { signal }: { signal: AbortSignal },
    ) => {
      return fetchCount(userId, signal);
    },
  },
}
```

Trigger it through the handler context:

```ts
const execution = run(asyncRequests.loadCount, { userId });

return {
  ...state,
  loading: true,
  pendingExecutionId: execution.id,
};
```

The result later arrives as a mailbox message and is recognized through `succeeded`, `failed`, or `timedOut`.

## Avoiding stale results

Store the execution ID when starting work and compare it when applying an outcome:

```ts
if (
  asyncRequests.loadCount.succeeded(message) &&
  message.executionId === state.pendingExecutionId
) {
  return { ...state, count: message.value, pendingExecutionId: null };
}
```

This keeps delayed or superseded outcomes from changing current state.
