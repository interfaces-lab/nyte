import { useRef, useState } from "react";

/**
 * The part of TanStack Query's `useMutation` the settings and customize pages copied from the old
 * app call: run one change at a time, say whether it is running or finished, and report success or
 * failure. Only the latest run updates the state, so a slow earlier run can't overwrite a newer one.
 */
export interface MutationOptions<V, R> {
  readonly mutationFn: (variables: V) => Promise<R>;
  readonly onSuccess?: (result: R, variables: V) => unknown;
  readonly onError?: (error: Error, variables: V) => unknown;
}

export interface Mutation<V> {
  readonly mutate: (variables: V) => void;
  readonly reset: () => void;
  readonly isPending: boolean;
  readonly isSuccess: boolean;
  readonly variables: V | undefined;
}

type Status = "idle" | "pending" | "success" | "error";

export function useMutation<V = void, R = unknown>(options: MutationOptions<V, R>): Mutation<V> {
  const [state, setState] = useState<{ readonly status: Status; readonly variables?: V }>({
    status: "idle",
  });
  const latest = useRef(0);

  const mutate = (variables: V): void => {
    latest.current += 1;
    const run = latest.current;
    setState({ status: "pending", variables });

    void new Promise<R>((resolve) => resolve(options.mutationFn(variables)))
      .then((result) => {
        if (run !== latest.current) return;
        setState({ status: "success", variables });
        return options.onSuccess?.(result, variables);
      })
      .catch((cause: unknown) => {
        if (run !== latest.current) return;
        setState({ status: "error", variables });
        options.onError?.(cause instanceof Error ? cause : new Error(String(cause)), variables);
      });
  };

  return {
    mutate,
    reset: () => {
      latest.current += 1;
      setState({ status: "idle" });
    },
    isPending: state.status === "pending",
    isSuccess: state.status === "success",
    variables: state.variables,
  };
}
