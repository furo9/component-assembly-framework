import { connect, createApp } from "@furo9/ccf-runtime";
import { defineComponent, definePort } from "@furo9/ccf-sdk";

const counterPort = definePort<{
  increment: {
    payload: { by: number };
    responses: { changed: { count: number } };
  };
}>();

const logPort = definePort<{
  write: {
    payload: { message: string };
    responses: { written: { message: string } };
  };
}>();

const counter = defineComponent({
  name: "counter",
  ports: [counterPort],
  requires: [logPort],
  init: () => ({ count: 0, lastLog: null as string | null }),
  handle(state, message, { respond, send }) {
    if (counterPort.isRequest(message)) {
      const count = state.count + message.payload.by;
      respond(counterPort.response(message, "changed", { count }));
      send(logPort.request("write", { message: `Counter changed to ${count}` }));
      return { ...state, count };
    }

    if (logPort.isResponse(message) && message.action === "written") {
      return { ...state, lastLog: message.payload.message };
    }

    return state;
  },
});

const logger = defineComponent({
  name: "logger",
  ports: [logPort],
  init: () => ({ messages: [] as string[] }),
  handle(state, message, { respond }) {
    if (!logPort.isRequest(message)) {
      return state;
    }

    respond(
      logPort.response(message, "written", {
        message: message.payload.message,
      }),
    );
    return { messages: [...state.messages, message.payload.message] };
  },
});

const app = createApp({
  components: [counter, logger],
  connectors: [connect(counter, logPort, logger)],
});

const responses = await app.send(
  counter,
  counterPort.request("increment", { by: 2 }),
);
await app.waitForIdle();

console.log("Responses:", responses.map((response) => response.payload));
console.log("Counter state:", app.getState(counter));
console.log("Logger state:", app.getState(logger));
