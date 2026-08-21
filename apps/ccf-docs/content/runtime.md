# Runtime

The runtime hosts multiple components and routes requests through explicit connectors.

## Creating an app

Components declare the ports they provide and require:

```ts
const counter = defineComponent({
  name: "counter",
  ports: [counterPort],
  requires: [logPort],
  init: () => ({ count: 0 }),
  handle(state, message, { send }) {
    if (!counterPort.isRequest(message)) {
      return state;
    }

    const count = state.count + message.payload.by;
    send(logPort.request("write", { message: `Count: ${count}` }));
    return { count };
  },
});
```

The app connects required ports to providers using component and port objects:

```ts
const app = createApp({
  components: [counter, logger],
  connectors: [connect(counter, logPort, logger)],
});
```

Each required port must have exactly one connector. The target component must provide the same port object.

## Sending a request

```ts
await app.send(
  counter,
  counterPort.request("increment", { by: 2 }),
);

await app.waitForIdle();

console.log(app.getState(counter));
console.log(app.getState(logger));
```

`waitForIdle` waits for component mailboxes, routed deliveries, and internal async requests to settle.

## Running the example

The repository includes a counter that sends a message to a separate logger component:

```sh
pnpm example:simple-app
```
