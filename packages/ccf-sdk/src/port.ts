import { createRequestId, type PortMeta } from "./shared.js";

export type PortRequestDefinition<
  Payload,
  Responses extends Record<string, unknown> = Record<string, never>,
> = {
  payload: Payload;
  responses: Responses;
};

export type PortContract = Record<string, PortRequestDefinition<any, any>>;

export type PortResponseMeta = {
  requestId?: string;
};

export type PortRequest<
  Action extends string,
  Payload,
> = {
  kind: "request";
  port: symbol;
  action: Action;
  requestId: string;
  correlationId?: string;
  payload: Payload;
};

export type PortResponse<
  RequestAction extends string,
  Action extends string,
  Payload,
> = {
  kind: "response";
  port: symbol;
  requestAction: RequestAction;
  action: Action;
  requestId: string;
  correlationId: string;
  payload: Payload;
};

export type PortRequestUnion<Contract extends PortContract> = {
  [Action in keyof Contract & string]: PortRequest<Action, Contract[Action]["payload"]>;
}[keyof Contract & string];

export type PortResponseUnion<Contract extends PortContract> = {
  [RequestAction in keyof Contract & string]: {
    [Action in keyof Contract[RequestAction]["responses"] & string]: PortResponse<
      RequestAction,
      Action,
      Contract[RequestAction]["responses"][Action]
    >;
  }[keyof Contract[RequestAction]["responses"] & string];
}[keyof Contract & string];

export type PortDefinition<Contract extends PortContract = PortContract> = {
  isRequest: (message: unknown) => message is PortRequestUnion<Contract>;
  isResponse: (message: unknown) => message is PortResponseUnion<Contract>;
  request: <Action extends keyof Contract & string>(
    action: Action,
    payload: Contract[Action]["payload"],
    meta?: PortMeta,
  ) => PortRequest<Action, Contract[Action]["payload"]>;
  response: <RequestAction extends keyof Contract & string, Action extends keyof Contract[RequestAction]["responses"] & string>(
    request: PortRequest<RequestAction, Contract[RequestAction]["payload"]>,
    action: Action,
    payload: Contract[RequestAction]["responses"][Action],
    meta?: PortResponseMeta,
  ) => PortResponse<RequestAction, Action, Contract[RequestAction]["responses"][Action]>;
};

export type PortRequestFromDefinition<Port extends PortDefinition<any>> =
  Port extends PortDefinition<infer Contract>
    ? PortRequestUnion<Contract>
    : never;

export type PortResponseFromDefinition<Port extends PortDefinition<any>> =
  Port extends PortDefinition<infer Contract>
    ? PortResponseUnion<Contract>
    : never;

export type PortDefinitions = readonly PortDefinition<any>[];

export type PortRequestFromDefinitions<Ports extends PortDefinitions> =
  PortRequestFromDefinition<Ports[number]>;

export type PortResponseFromDefinitions<Ports extends PortDefinitions> =
  PortResponseFromDefinition<Ports[number]>;

export function definePort<Contract extends PortContract = PortContract>(): PortDefinition<Contract> {
  const port = Symbol();

  return {
    isRequest(message): message is PortRequestUnion<Contract> {
      return (
        typeof message === "object" &&
        message !== null &&
        "kind" in message &&
        message.kind === "request" &&
        "port" in message &&
        message.port === port
      );
    },
    isResponse(message): message is PortResponseUnion<Contract> {
      return (
        typeof message === "object" &&
        message !== null &&
        "kind" in message &&
        message.kind === "response" &&
        "port" in message &&
        message.port === port
      );
    },
    request<Action extends keyof Contract & string>(
      action: Action,
      payload: Contract[Action]["payload"],
      meta: PortMeta = {},
    ) {
      return {
        kind: "request",
        port,
        action,
        requestId: meta.requestId ?? createRequestId(),
        correlationId: meta.correlationId,
        payload,
      };
    },
    response<RequestAction extends keyof Contract & string, Action extends keyof Contract[RequestAction]["responses"] & string>(
      request: PortRequest<RequestAction, Contract[RequestAction]["payload"]>,
      action: Action,
      payload: Contract[RequestAction]["responses"][Action],
      meta: PortResponseMeta = {},
    ) {
      if (request.port !== port) {
        throw new Error("Cannot create a response for a request from another port");
      }

      return {
        kind: "response",
        port,
        requestAction: request.action,
        action,
        requestId: meta.requestId ?? createRequestId(),
        correlationId: request.requestId,
        payload,
      };
    },
  };
}
