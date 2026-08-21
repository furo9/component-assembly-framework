import {
  createHost,
  type AsyncRequestDeclarations,
  type ComponentDefinition,
  type ComponentHost,
  type PortDefinition,
  type PortDefinitions,
  type PortRequestFromDefinitions,
  type PortResponseFromDefinitions,
} from "@furo9/ccf-sdk";

type AnyComponent = {
  name: string;
  ports: PortDefinitions;
  requires: PortDefinitions;
  asyncRequests: AsyncRequestDeclarations;
  init: (...args: any[]) => any;
  handle: (...args: any[]) => any;
};
type AnyHost = ComponentHost<any, any, any, any>;

export type Connector = {
  source: AnyComponent;
  port: PortDefinition<any>;
  target: AnyComponent;
};

export type AppOptions<Components extends readonly AnyComponent[]> = {
  components: Components;
  connectors?: readonly Connector[];
  onError?: (error: unknown) => void;
  onResponse?: (response: unknown, component: AnyComponent) => void;
};

export type App = {
  send: <
    State,
    Ports extends PortDefinitions,
    RequiredPorts extends PortDefinitions,
    AsyncRequests extends AsyncRequestDeclarations,
    InitInput,
  >(
    component: ComponentDefinition<
      State,
      Ports,
      RequiredPorts,
      AsyncRequests,
      InitInput
    >,
    request: PortRequestFromDefinitions<Ports>,
  ) => Promise<PortResponseFromDefinitions<Ports>[]>;
  getState: <State>(component: ComponentDefinition<State, any, any, any, any>) => State;
  waitForIdle: () => Promise<void>;
};

export function connect(
  source: AnyComponent,
  port: PortDefinition<any>,
  target: AnyComponent,
): Connector {
  return { source, port, target };
}

export function createApp<const Components extends readonly AnyComponent[]>(
  options: AppOptions<Components>,
): App {
  const components = new Set<AnyComponent>(options.components);
  const connectors = options.connectors ?? [];
  const hosts = new Map<AnyComponent, AnyHost>();
  const deliveries = new Set<Promise<unknown>>();
  const pendingResponses = new Map<
    string,
    {
      source: AnyComponent;
      target: AnyComponent;
      port: PortDefinition<any>;
      requestAction: string;
    }
  >();
  const completedResponses = new Set<string>();
  const errors: unknown[] = [];
  let deliveryGeneration = 0;

  validateConnectors(components, connectors);

  const reportError = (error: unknown) => {
    errors.push(error);
    try {
      options.onError?.(error);
    } catch {
      // Error observers cannot interrupt message routing.
    }
  };

  const trackDelivery = (delivery: Promise<unknown>, onFailure?: () => void) => {
    deliveryGeneration += 1;
    deliveries.add(delivery);
    void delivery.then(
      () => deliveries.delete(delivery),
      (error) => {
        deliveries.delete(delivery);
        onFailure?.();
        reportError(error);
      },
    );
  };

  for (const component of components) {
    hosts.set(
      component,
      createHost(component as any, {
        onError: reportError,
        onRequest(request: unknown) {
          const connector = connectors.find(
            (candidate) =>
              candidate.source === component && candidate.port.isRequest(request),
          );
          if (connector === undefined) {
            reportError(
              new Error(`No connector can route a request from ${component.name}`),
            );
            return;
          }

          const target = hosts.get(connector.target);
          if (target === undefined) {
            reportError(new Error("Connector target is not running"));
            return;
          }

          const routedRequest = request as { requestId: string; action: string };
          if (
            pendingResponses.has(routedRequest.requestId) ||
            completedResponses.has(routedRequest.requestId)
          ) {
            reportError(new Error("A request with this ID is already in use"));
            return;
          }

          const requestId = routedRequest.requestId;
          pendingResponses.set(requestId, {
            source: component,
            target: connector.target,
            port: connector.port,
            requestAction: routedRequest.action,
          });

          const delivery = target.send(request);
          trackDelivery(delivery, () => pendingResponses.delete(requestId));
        },
        onResponse(response: unknown) {
          try {
            options.onResponse?.(response, component);
          } catch (error) {
            reportError(error);
          }
          const routedResponse = response as {
            correlationId: string;
            requestAction: string;
          };
          const route = pendingResponses.get(routedResponse.correlationId);
          if (route === undefined) {
            if (completedResponses.has(routedResponse.correlationId)) {
              reportError(new Error("A terminal response was already delivered"));
            }
            return;
          }
          if (
            route.target !== component ||
            route.requestAction !== routedResponse.requestAction ||
            !route.port.isResponse(response)
          ) {
            pendingResponses.delete(routedResponse.correlationId);
            reportError(new Error("Response does not match its pending request route"));
            return;
          }

          const source = hosts.get(route.source);
          if (source === undefined) {
            pendingResponses.delete(routedResponse.correlationId);
            reportError(new Error("Response target component is not running"));
            return;
          }

          pendingResponses.delete(routedResponse.correlationId);
          completedResponses.add(routedResponse.correlationId);
          trackDelivery(source.deliverResponse(response));
        },
      }) as AnyHost,
    );
  }

  return {
    send(component, request) {
      const host = hosts.get(component as AnyComponent);
      if (host === undefined) {
        return Promise.reject(new Error("Component is not part of this app"));
      }
      return host.send(request);
    },
    getState<State>(component: ComponentDefinition<State, any, any, any, any>): State {
      const host = hosts.get(component as AnyComponent);
      if (host === undefined) {
        throw new Error("Component is not part of this app");
      }
      return host.getState() as State;
    },
    async waitForIdle() {
      for (;;) {
        const generation = deliveryGeneration;
        await Promise.all([...hosts.values()].map((host) => host.waitForIdle()));
        await Promise.allSettled([...deliveries]);
        if (generation === deliveryGeneration && deliveries.size === 0) {
          break;
        }
      }

      pendingResponses.clear();
      completedResponses.clear();

      if (errors.length > 0) {
        throw new AggregateError(errors.splice(0), "App routing failed");
      }
    },
  };
}

function validateConnectors(
  components: Set<AnyComponent>,
  connectors: readonly Connector[],
): void {
  for (const connector of connectors) {
    if (!components.has(connector.source) || !components.has(connector.target)) {
      throw new Error("Connector components must be part of the app");
    }
    if (!connector.source.requires.includes(connector.port)) {
      throw new Error(`${connector.source.name} does not require the connected port`);
    }
    if (!connector.target.ports.includes(connector.port)) {
      throw new Error(`${connector.target.name} does not provide the connected port`);
    }
  }

  for (const component of components) {
    for (const port of component.requires) {
      const matches = connectors.filter(
        (connector) => connector.source === component && connector.port === port,
      );
      if (matches.length !== 1) {
        throw new Error(
          `${component.name} requires exactly one connector for each required port`,
        );
      }
    }
  }
}
