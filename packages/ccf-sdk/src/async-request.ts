export type AsyncRequestExecutionContext = {
  signal: AbortSignal;
};

export type AsyncRequestDeclaration<Input, Output> = {
  timeout?: number;
  execute: (input: Input, context: AsyncRequestExecutionContext) => Promise<Output>;
};

export type AsyncRequestDeclarations = Record<
  string,
  AsyncRequestDeclaration<any, any>
>;

export type AsyncRequestCallOptions = {
  timeout?: number;
};

export type AsyncRequestExecution = {
  id: string;
};

export type AsyncRequestError = {
  name: string;
  message: string;
};

export type AsyncRequestSuccess<Name extends string, Output> = {
  kind: "async-request-outcome";
  name: Name;
  status: "succeeded";
  executionId: string;
  requestId: string;
  correlationId: string;
  value: Output;
};

export type AsyncRequestFailure<Name extends string> = {
  kind: "async-request-outcome";
  name: Name;
  status: "failed";
  executionId: string;
  requestId: string;
  correlationId: string;
  error: AsyncRequestError;
};

export type AsyncRequestTimeout<Name extends string> = {
  kind: "async-request-outcome";
  name: Name;
  status: "timed-out";
  executionId: string;
  requestId: string;
  correlationId: string;
};

export type AsyncRequestOutcome<Name extends string, Output> =
  | AsyncRequestSuccess<Name, Output>
  | AsyncRequestFailure<Name>
  | AsyncRequestTimeout<Name>;

export type AnyAsyncRequestOutcome = AsyncRequestOutcome<string, unknown>;

export type AsyncRequestDefinition<Name extends string, Input, Output> = {
  name: Name;
  timeout?: number;
  execute: (input: Input, context: AsyncRequestExecutionContext) => Promise<Output>;
  succeeded: (message: unknown) => message is AsyncRequestSuccess<Name, Output>;
  failed: (message: unknown) => message is AsyncRequestFailure<Name>;
  timedOut: (message: unknown) => message is AsyncRequestTimeout<Name>;
};

type InputFromDeclaration<Declaration> =
  Declaration extends AsyncRequestDeclaration<infer Input, any> ? Input : never;

type OutputFromDeclaration<Declaration> =
  Declaration extends AsyncRequestDeclaration<any, infer Output> ? Output : never;

export type AsyncRequestDefinitions<Declarations extends AsyncRequestDeclarations> = {
  [Name in keyof Declarations & string]: AsyncRequestDefinition<
    Name,
    InputFromDeclaration<Declarations[Name]>,
    OutputFromDeclaration<Declarations[Name]>
  >;
};

export type AsyncRequestOutcomes<Declarations extends AsyncRequestDeclarations> = {
  [Name in keyof Declarations & string]: AsyncRequestOutcome<
    Name,
    OutputFromDeclaration<Declarations[Name]>
  >;
}[keyof Declarations & string];

export type AnyAsyncRequestDefinition = AsyncRequestDefinition<string, any, any>;

export type AsyncRequestDefinitionInput<Definition> =
  Definition extends AsyncRequestDefinition<string, infer Input, any> ? Input : never;

export function createAsyncRequestDefinitions<Declarations extends AsyncRequestDeclarations>(
  declarations: Declarations,
): AsyncRequestDefinitions<Declarations> {
  return Object.fromEntries(
    Object.entries(declarations).map(([name, declaration]) => {
      validateTimeout(declaration.timeout);

      return [
        name,
        {
          name,
          timeout: declaration.timeout,
          execute: declaration.execute,
          succeeded: (message: unknown) => isOutcome(message, name, "succeeded"),
          failed: (message: unknown) => isOutcome(message, name, "failed"),
          timedOut: (message: unknown) => isOutcome(message, name, "timed-out"),
        },
      ];
    }),
  ) as AsyncRequestDefinitions<Declarations>;
}

export function validateTimeout(timeout: number | undefined): void {
  if (timeout !== undefined && (!Number.isFinite(timeout) || timeout < 0)) {
    throw new RangeError("Async request timeout must be a non-negative finite number");
  }
}

function isOutcome(
  message: unknown,
  name: string,
  status: AnyAsyncRequestOutcome["status"],
): boolean {
  if (typeof message !== "object" || message === null) {
    return false;
  }

  const outcome = message as Partial<AnyAsyncRequestOutcome>;
  return (
    outcome.kind === "async-request-outcome" &&
    outcome.name === name &&
    outcome.status === status
  );
}
