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
type AnyHost = ComponentHost<any, any, any>;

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
  const errors: unknown[] = [];

  validateConnectors(components, connectors);

  const reportError = (error: unknown) => {
    errors.push(error);
    try {
      options.onError?.(error);
    } catch {
      // Error observers cannot interrupt message routing.
    }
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

          const delivery = target.send(request);
          deliveries.add(delivery);
          void delivery.then(
            () => deliveries.delete(delivery),
            (error) => {
              deliveries.delete(delivery);
              reportError(error);
            },
          );
        },
        onResponse(response: unknown) {
          options.onResponse?.(response, component);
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
      do {
        await Promise.all([...hosts.values()].map((host) => host.waitForIdle()));
        await Promise.allSettled([...deliveries]);
      } while (deliveries.size > 0);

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
