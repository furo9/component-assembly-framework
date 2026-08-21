import {
  defineComponent,
  type AsyncRequestExecutionContext,
} from "@furo9/ccf-sdk";
import { counterPort } from "@furo9/ccf-example-counter-port";

type CounterState = {
  count: number;
  loading: boolean;
  pendingExecutionId: string | null;
  lastAction: string | null;
};

export const counterComponent = defineComponent({
  name: "counter",
  ports: [counterPort],
  asyncRequests: {
    loadCount: {
      timeout: 5_000,
      async execute(
        { userId }: { userId: string },
        { signal }: AsyncRequestExecutionContext,
      ) {
        return fetchUserCount(userId, signal);
      },
    },
  },
  init: (): CounterState => ({
    count: 0,
    loading: false,
    pendingExecutionId: null,
    lastAction: null,
  }),
  handle(state, message, { asyncRequests, respond, run }) {
    if (counterPort.isRequest(message)) {
      switch (message.action) {
        case "increment": {
          const count = state.count + message.payload.by;
          respond(counterPort.response(message, "changed", { count }));
          return { ...state, count, lastAction: message.action };
        }
        case "reset": {
          const count = 0;
          respond(counterPort.response(message, "changed", { count }));
          return {
            ...state,
            count,
            loading: false,
            pendingExecutionId: null,
            lastAction: message.action,
          };
        }
        case "load": {
          const execution = run(asyncRequests.loadCount, {
            userId: message.payload.userId,
          });
          return {
            ...state,
            loading: true,
            pendingExecutionId: execution.id,
            lastAction: message.action,
          };
        }
      }
    }

    if (
      asyncRequests.loadCount.succeeded(message) &&
      message.executionId === state.pendingExecutionId
    ) {
      return {
        ...state,
        loading: false,
        count: message.value,
        pendingExecutionId: null,
      };
    }

    if (
      (asyncRequests.loadCount.failed(message) ||
        asyncRequests.loadCount.timedOut(message)) &&
      message.executionId === state.pendingExecutionId
    ) {
      return { ...state, loading: false, pendingExecutionId: null };
    }

    return state;
  },
});

async function fetchUserCount(userId: string, signal: AbortSignal): Promise<number> {
  if (signal.aborted) {
    throw signal.reason;
  }

  return userId.length * 10;
}
