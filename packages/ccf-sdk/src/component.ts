import {
  createAsyncRequestDefinitions,
  type AnyAsyncRequestDefinition,
  type AsyncRequestCallOptions,
  type AsyncRequestDeclarations,
  type AsyncRequestDefinitions,
  type AsyncRequestDefinitionInput,
  type AsyncRequestExecution,
  type AsyncRequestOutcomes,
} from "./async-request.js";
import type {
  PortDefinitions,
  PortRequestFromDefinitions,
  PortResponseFromDefinitions,
} from "./port.js";

export type ComponentMessage<
  Ports extends PortDefinitions,
  AsyncRequests extends AsyncRequestDeclarations = {},
  RequiredPorts extends PortDefinitions = [],
> =
  | PortRequestFromDefinitions<Ports>
  | PortResponseFromDefinitions<RequiredPorts>
  | AsyncRequestOutcomes<AsyncRequests>;

export type ComponentContext<
  Ports extends PortDefinitions,
  RequiredPorts extends PortDefinitions,
  AsyncRequests extends AsyncRequestDeclarations,
> = {
  asyncRequests: AsyncRequestDefinitions<AsyncRequests>;
  run: <
    Definition extends AsyncRequestDefinitions<AsyncRequests>[
      keyof AsyncRequestDefinitions<AsyncRequests>
    ],
  >(
    asyncRequest: Definition,
    input: AsyncRequestDefinitionInput<Definition>,
    options?: AsyncRequestCallOptions,
  ) => AsyncRequestExecution;
  respond: (response: PortResponseFromDefinitions<Ports>) => void;
  dispatch: (request: PortRequestFromDefinitions<Ports>) => void;
  send: (request: PortRequestFromDefinitions<RequiredPorts>) => void;
};

export type ComponentDefinition<
  State,
  Ports extends PortDefinitions,
  RequiredPorts extends PortDefinitions = [],
  AsyncRequests extends AsyncRequestDeclarations = {},
  InitInput = void,
> = {
  name: string;
  ports: Ports;
  requires: RequiredPorts;
  asyncRequests: AsyncRequestDefinitions<AsyncRequests>;
  init: (input?: InitInput) => State;
  handle: (
    state: State,
    message: ComponentMessage<Ports, AsyncRequests, RequiredPorts>,
    context: ComponentContext<Ports, RequiredPorts, AsyncRequests>,
  ) => State;
};

type ComponentDeclaration<
  State,
  Ports extends PortDefinitions,
  RequiredPorts extends PortDefinitions,
  AsyncRequests extends AsyncRequestDeclarations,
  InitInput,
> = {
  name: string;
  ports: Ports;
  requires?: RequiredPorts;
  asyncRequests?: AsyncRequests;
  init: (input?: InitInput) => State;
  handle: (
    state: State,
    message: ComponentMessage<Ports, AsyncRequests, RequiredPorts>,
    context: ComponentContext<Ports, RequiredPorts, AsyncRequests>,
  ) => State;
};

export function defineComponent<
  State,
  const Ports extends PortDefinitions,
  const RequiredPorts extends PortDefinitions = [],
  const AsyncRequests extends AsyncRequestDeclarations = {},
  InitInput = void,
>(
  declaration: ComponentDeclaration<
    State,
    Ports,
    RequiredPorts,
    AsyncRequests,
    InitInput
  >,
): ComponentDefinition<State, Ports, RequiredPorts, AsyncRequests, InitInput> {
  const asyncRequests = createAsyncRequestDefinitions(
    declaration.asyncRequests ?? ({} as AsyncRequests),
  );

  return {
    name: declaration.name,
    ports: declaration.ports,
    requires: declaration.requires ?? ([] as unknown as RequiredPorts),
    asyncRequests,
    init: declaration.init,
    handle: declaration.handle,
  };
}

export type StagedAsyncRequest = {
  definition: AnyAsyncRequestDefinition;
  executionId: string;
  input: unknown;
  timeout?: number;
  correlationId: string;
};
