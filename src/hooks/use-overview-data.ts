import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchOverviewSnapshot } from "@/lib/overview-data";
import { useAuth } from "@/hooks/use-auth";

export function useOverviewData(jaar: number) {
  const { user } = useAuth();
  const userId = user?.id;
  const client = useQueryClient();
  const [lastComplete, setLastComplete] = useState<{ userId: string; snapshot: Awaited<ReturnType<typeof fetchOverviewSnapshot>>; completedAt: number }>();
  const query = useQuery({
    queryKey: ["overview-complete-snapshot", userId, jaar],
    queryFn: async ({ signal }) => ({ snapshot: await fetchOverviewSnapshot(jaar, signal), completedAt: performance.now() }),
    enabled: !!userId,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const previous = lastComplete?.userId === userId ? lastComplete : undefined;
  // A cached older year must never supersede a more recent complete global read.
  const accepted = query.data && (!previous || query.data.completedAt >= previous.completedAt) ? query.data : previous;
  useEffect(() => {
    if (query.data && userId) setLastComplete(old => old?.userId === userId && old.completedAt > query.data.completedAt
      ? old : { ...query.data, userId });
  }, [query.data, userId]);
  useEffect(() => () => {
    client.removeQueries({ queryKey: ["overview-complete-snapshot", userId] });
  }, [client, userId]);
  const { refetch } = query;
  useEffect(() => {
    // Coalesce focus/retry with any active read instead of repeatedly aborting it.
    const onFocus = () => { if (userId) void refetch({ cancelRefetch: false }); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch, userId]);
  const refresh = useCallback(() => refetch({ cancelRefetch: false }), [refetch]);
  const refreshAfterEdit = useCallback(async () => {
    // An already-running read may have fetched a table before the edit completed.
    if (client.getQueryState(["overview-complete-snapshot", userId, jaar])?.fetchStatus === "fetching") await refetch({ cancelRefetch: false });
    return refetch({ cancelRefetch: false });
  }, [client, userId, jaar, refetch]);
  return { snapshot: userId ? accepted?.snapshot : undefined, error: query.error, isFetching: query.isFetching, refresh, refreshAfterEdit };
}
