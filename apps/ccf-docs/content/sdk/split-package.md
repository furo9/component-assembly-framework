# Split package

This pattern keeps a public port contract in one package and the component implementation in another.

## Port package

The port package owns request and response shapes.

```ts
// examples/counter-port/src/index.ts
export const counterPort = definePort<CounterPortContract>();
```

## Component package

The component imports its port objects and uses them for request recognition and response creation.

```ts
// examples/counter-component/src/counter.ts
import { counterPort } from "@furo9/ccf-example-counter-port";

export const counterComponent = defineComponent({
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

Each imported object is a port's runtime identity. Components list all accepted ports in `ports`, and connectors use those objects directly instead of coordinating on repeated string names.

Async request declarations remain private to the component package. They do not expand the public port contract.

## Why this is useful

- The public port contract is reusable
- Components depend on typed contract data rather than another implementation
- Alternative components can implement the same port
- Internal async work remains an implementation detail
- Requests and responses remain aligned across packages
