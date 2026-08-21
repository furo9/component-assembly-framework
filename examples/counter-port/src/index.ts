import {
  definePort,
} from "@furo9/ccf-sdk";

type CounterPortContract = {
  increment: {
    payload: { by: number };
    responses: {
      changed: { count: number };
    };
  };
  reset: {
    payload: { reason: string };
    responses: {
      changed: { count: number };
    };
  };
  load: {
    payload: { userId: string };
    responses: {};
  };
};

export const counterPort = definePort<CounterPortContract>();
