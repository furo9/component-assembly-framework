import {
  validateTimeout,
  type AnyAsyncRequestDefinition,
  type AnyAsyncRequestOutcome,
  type AsyncRequestDeclarations,
  type AsyncRequestFailure,
  type AsyncRequestSuccess,
  type AsyncRequestTimeout,
} from "./async-request.js";
import type {
  ComponentDefinition,
  ComponentMessage,
  StagedAsyncRequest,
} from "./component.js";
import type {
  PortDefinitions,
  PortRequestFromDefinitions,
  PortResponseFromDefinitions,
} from "./port.js";

export type HostEvent<State, Message, Response, OutgoingRequest = never> =
  | {
      kind: "message";
      sequence: number;
      message: Message;
      state: State;
    }
  | {
      kind: "transition";
      sequence: number;
      message: Message;
      previousState: State;
      state: State;
    }
  | {
      kind: "response";
      sequence: number;
      message: Message;
      response: Response;
      state: State;
    }
  | {
      kind: "outgoing-request";
      sequence: number;
      message: Message;
      request: OutgoingRequest;
      state: State;
    }
  | {
      kind: "async-requested";
      sequence: number;
      name: string;
      executionId: string;
      input: unknown;
      timeout?: number;
      correlationId: string;
      state: State;
    }
  | {
      kind: "async-outcome";
      sequence: number;
      outcome: AnyAsyncRequestOutcome;
      state: State;
    };

export type HostOptions<
  State,
  Message,
  Response,
  OutgoingRequest,
  InitInput,
> = {
  init?: InitInput;
  executeAsyncRequests?: boolean;
  onEvent?: (event: HostEvent<State, Message, Response, OutgoingRequest>) => void;
  onError?: (error: unknown) => void;
  onRequest?: (request: OutgoingRequest, message: Message) => void;
  onResponse?: (response: Response, message: Message) => void;
};

export type ComponentHost<State, Request, Response, IncomingResponse = never> = {
  getState: () => State;
  send: (request: Request) => Promise<Response[]>;
  deliverResponse: (response: IncomingResponse) => Promise<Response[]>;
  deliverAsyncOutcome: (outcome: AnyAsyncRequestOutcome) => Promise<Response[]>;
  waitForIdle: () => Promise<void>;
};

type HostEventInput<State, Message, Response, OutgoingRequest> = HostEvent<
  State,
  Message,
  Response,
  OutgoingRequest
> extends infer Event
  ? Event extends { sequence: number }
    ? Omit<Event, "sequence">
    : never
  : never;

export function createHost<
  State,
  const Ports extends PortDefinitions,
  const RequiredPorts extends PortDefinitions = [],
  AsyncRequests extends AsyncRequestDeclarations = {},
  InitInput = void,
>(
  component: ComponentDefinition<
    State,
    Ports,
    RequiredPorts,
    AsyncRequests,
    InitInput
  >,
  options: HostOptions<
    State,
    ComponentMessage<Ports, AsyncRequests, RequiredPorts>,
    PortResponseFromDefinitions<Ports>,
    PortRequestFromDefinitions<RequiredPorts>,
    InitInput
  > = {},
): ComponentHost<
  State,
  PortRequestFromDefinitions<Ports>,
  PortResponseFromDefinitions<Ports>,
  PortResponseFromDefinitions<RequiredPorts>
> {
  type Request = PortRequestFromDefinitions<Ports>;
  type Response = PortResponseFromDefinitions<Ports>;
  type OutgoingRequest = PortRequestFromDefinitions<RequiredPorts>;
  type IncomingResponse = PortResponseFromDefinitions<RequiredPorts>;
  type Message = ComponentMessage<Ports, AsyncRequests, RequiredPorts>;

  let state = component.init(options.init);
  let pending = Promise.resolve();
  let eventSequence = 0;
  let mailboxSequence = 0;
  let activeAsyncRequests = 0;
  let queuedMessages = 0;
  const idleWaiters = new Set<() => void>();
  const declaredAsyncRequests = new Set<AnyAsyncRequestDefinition>(
    Object.values(component.asyncRequests) as AnyAsyncRequestDefinition[],
  );
  const pendingAsyncRequests = new Map<
    string,
    {
      name: string;
      correlationId: string;
      settle: (outcome: AnyAsyncRequestOutcome) => Promise<Response[]>;
    }
  >();

  function emit(
    event: HostEventInput<State, Message, Response, OutgoingRequest>,
  ): void {
    const sequencedEvent = {
      ...event,
      sequence: ++eventSequence,
    } as HostEvent<State, Message, Response, OutgoingRequest>;

    try {
      options.onEvent?.(sequencedEvent);
    } catch (error) {
      reportError(error);
    }
  }

  function reportError(error: unknown): void {
    try {
      options.onError?.(error);
    } catch {
      // Observability callbacks cannot interrupt mailbox processing.
    }
  }

  function process(initialMessage: Message): Response[] {
    const messages = [initialMessage];
    const responses: Response[] = [];

    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      const currentMailboxSequence = ++mailboxSequence;
      if (
        message.kind === "request" &&
        !component.ports.some((port) => port.isRequest(message))
      ) {
        throw new Error("Cannot send a request from another port to this host");
      }
      if (
        message.kind === "response" &&
        !component.requires.some((port) => port.isResponse(message))
      ) {
        throw new Error("Cannot deliver a response from an undeclared required port");
      }

      const stagedAsyncRequests: StagedAsyncRequest[] = [];
      const stagedResponses: Response[] = [];
      const stagedMessages: Request[] = [];
      const stagedOutgoingRequests: OutgoingRequest[] = [];

      if (message.kind === "async-request-outcome") {
        emit({
          kind: "async-outcome",
          outcome: cloneReplayValue(message, "Async request outcome"),
          state,
        });
      }
      emit({ kind: "message", message, state });
      const previousState = state;
      const nextState = component.handle(state, message, {
        asyncRequests: component.asyncRequests,
        run(asyncRequest, input, callOptions = {}) {
          if (!declaredAsyncRequests.has(asyncRequest)) {
            throw new Error("Async request is not declared by this component");
          }

          validateTimeout(callOptions.timeout);
          const timeout = callOptions.timeout ?? asyncRequest.timeout;
          const executionId = `${message.requestId}:${currentMailboxSequence}:${asyncRequest.name}:${stagedAsyncRequests.length + 1}`;
          stagedAsyncRequests.push({
            definition: asyncRequest,
            executionId,
            input: cloneReplayValue(input, "Async request input"),
            timeout,
            correlationId: message.correlationId ?? message.requestId,
          });
          return { id: executionId };
        },
        respond(response) {
          stagedResponses.push(response);
        },
        dispatch(request) {
          stagedMessages.push({
            ...request,
            requestId: `${message.requestId}:dispatch:${stagedMessages.length + 1}`,
            correlationId: message.correlationId ?? message.requestId,
          } as Request);
        },
        send(request) {
          stagedOutgoingRequests.push(request);
        },
      });

      state = nextState;
      emit({ kind: "transition", message, previousState, state });

      for (const response of stagedResponses) {
        responses.push(response);
        emit({ kind: "response", message, response, state });
        try {
          options.onResponse?.(response, message);
        } catch (error) {
          reportError(error);
        }
      }

      messages.push(...stagedMessages);

      for (const request of stagedOutgoingRequests) {
        emit({ kind: "outgoing-request", message, request, state });
        try {
          options.onRequest?.(request, message);
        } catch (error) {
          reportError(error);
        }
      }

      for (const asyncRequest of stagedAsyncRequests) {
        emit({
          kind: "async-requested",
          name: asyncRequest.definition.name,
          executionId: asyncRequest.executionId,
          input: cloneReplayValue(asyncRequest.input, "Async request input"),
          timeout: asyncRequest.timeout,
          correlationId: asyncRequest.correlationId,
          state,
        });
        executeAsyncRequest(asyncRequest);
      }
    }

    return responses;
  }

  function enqueue(message: Message): Promise<Response[]> {
    queuedMessages += 1;
    const result = pending.then(() => process(message));
    pending = result.then(
      () => undefined,
      () => undefined,
    );
    result.then(messageFinished, messageFinished);
    return result;
  }

  function messageFinished(): void {
    queuedMessages -= 1;
    notifyIdle();
  }

  function executeAsyncRequest(request: StagedAsyncRequest): void {
    activeAsyncRequests += 1;
    const controller = new AbortController();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const settle = (outcome: AnyAsyncRequestOutcome): Promise<Response[]> => {
      if (settled) {
        return Promise.resolve([]);
      }

      settled = true;
      pendingAsyncRequests.delete(request.executionId);
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (outcome.status === "timed-out") {
        controller.abort();
      }

      const delivery = enqueue(outcome as Message);
      activeAsyncRequests -= 1;
      delivery.catch(reportError);
      notifyIdle();
      return delivery;
    };

    pendingAsyncRequests.set(request.executionId, {
      name: request.definition.name,
      correlationId: request.correlationId,
      settle,
    });

    if (options.executeAsyncRequests === false) {
      return;
    }

    if (request.timeout !== undefined) {
      timer = setTimeout(() => {
        const outcome: AsyncRequestTimeout<string> = {
          kind: "async-request-outcome",
          name: request.definition.name,
          status: "timed-out",
          executionId: request.executionId,
          requestId: `${request.executionId}:timed-out`,
          correlationId: request.correlationId,
        };
        void settle(outcome);
      }, request.timeout);
    }

    Promise.resolve()
      .then(() =>
        request.definition.execute(
          cloneReplayValue(request.input, "Async request input"),
          { signal: controller.signal },
        ),
      )
      .then(
        (value) => {
          const outcome: AsyncRequestSuccess<string, unknown> = {
            kind: "async-request-outcome",
            name: request.definition.name,
            status: "succeeded",
            executionId: request.executionId,
            requestId: `${request.executionId}:succeeded`,
            correlationId: request.correlationId,
            value: cloneReplayValue(value, "Async request result"),
          };
          void settle(outcome);
        },
        (error) => {
          const outcome: AsyncRequestFailure<string> = {
            kind: "async-request-outcome",
            name: request.definition.name,
            status: "failed",
            executionId: request.executionId,
            requestId: `${request.executionId}:failed`,
            correlationId: request.correlationId,
            error: normalizeError(error),
          };
          void settle(outcome);
        },
      );
  }

  function notifyIdle(): void {
    if (queuedMessages !== 0 || activeAsyncRequests !== 0) {
      return;
    }

    for (const resolve of idleWaiters) {
      resolve();
    }
    idleWaiters.clear();
  }

  return {
    getState: () => state,
    send(request) {
      return enqueue(request as Message);
    },
    deliverResponse(response: IncomingResponse) {
      return enqueue(response as Message);
    },
    deliverAsyncOutcome(outcome) {
      const pendingRequest = pendingAsyncRequests.get(outcome.executionId);
      if (pendingRequest === undefined) {
        return Promise.reject(
          new Error(`No pending async request matches ${outcome.executionId}`),
        );
      }
      if (
        outcome.name !== pendingRequest.name ||
        outcome.correlationId !== pendingRequest.correlationId
      ) {
        return Promise.reject(
          new Error("Recorded async outcome does not match the pending request"),
        );
      }

      return pendingRequest.settle(
        cloneReplayValue(outcome, "Async request outcome"),
      );
    },
    waitForIdle() {
      if (queuedMessages === 0 && activeAsyncRequests === 0) {
        return Promise.resolve();
      }

      return new Promise((resolve) => idleWaiters.add(resolve));
    },
  };
}

function normalizeError(error: unknown): { name: string; message: string } {
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }

  return { name: "Error", message: String(error) };
}

function cloneReplayValue<Value>(value: Value, label: string): Value {
  try {
    return structuredClone(value);
  } catch {
    throw new TypeError(`${label} must be structured-cloneable`);
  }
}
