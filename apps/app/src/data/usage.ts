import type { UsageSnapshot, UsageWindow } from "@nyte-ai/schema";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { keys } from "./query-client.ts";
import { connected } from "./connection.ts";
import { useCatalogGeneration } from "./catalog.ts";

interface UsageRead {
  readonly window: UsageWindow;
  readonly report: UsageSnapshot;
}

const USAGE_READ = {
  placeholderData: keepPreviousData,
  refetchOnMount: true,
  staleTime: 60_000,
  gcTime: Infinity,
} as const;

export function usageReportOptions(window: UsageWindow) {
  return {
    queryKey: keys.usage(window.sinceDay, window.untilDay),
    queryFn: async (): Promise<UsageRead> => ({
      window,
      report: await (await connected()).call("usage.history", window),
    }),
    ...USAGE_READ,
  } as const;
}

interface UsageQueryView {
  readonly read: UsageRead | undefined;
  readonly superseded: boolean;
  readonly error: Error | null;
  readonly isFetching: boolean;
  readonly refresh: () => void;
}

export function useUsageReport(window: UsageWindow): UsageQueryView {
  const query = useQuery(usageReportOptions(window));

  return {
    read: query.data,
    superseded: query.isPlaceholderData,
    error: query.error,
    isFetching: query.isFetching,
    refresh: () => void query.refetch({ cancelRefetch: false }),
  };
}

export function useAccountLimits() {
  return useQuery({
    queryKey: keys.accountLimits(useCatalogGeneration()),
    queryFn: async () => ({
      accounts: await (await connected()).models.usage(),
      readAt: Date.now(),
    }),
    ...USAGE_READ,
  });
}
