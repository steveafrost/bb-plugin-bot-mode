import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  useRealtime,
  useRpc,
  useSdk,
  type StandardSchemaV1InferOutput,
} from "@get-bb/plugin-sdk/app";
import type { AcpAgent, BotModeRpcContract, BotModeSnapshot, NeedsYouItem } from "../contract";
import { BOT_MODE_CHANGED_CHANNEL } from "../lib/realtime";

type Rpc = ReturnType<typeof useRpc<BotModeRpcContract>>;

type Loadable<T> = {
  data: T | undefined;
  isPending: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
};

type StoreState<T> = {
  data: T | undefined;
  isPending: boolean;
  error: Error | null;
};

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function createSharedQuery<T>(initialPending: boolean) {
  let state: StoreState<T> = {
    data: undefined,
    isPending: initialPending,
    error: null,
  };
  const listeners = new Set<() => void>();
  let inflight: Promise<void> | null = null;
  let generation = 0;

  const emit = () => {
    for (const listener of listeners) listener();
  };
  const setState = (next: StoreState<T>) => {
    state = next;
    emit();
  };
  const refetch = (run: () => Promise<T>): Promise<void> => {
    if (inflight) return inflight;
    const current = generation;
    inflight = (async () => {
      setState({ ...state, isPending: state.data === undefined, error: null });
      try {
        const data = await run();
        if (current !== generation) return;
        setState({ data, isPending: false, error: null });
      } catch (error) {
        if (current !== generation) return;
        setState({ ...state, isPending: false, error: asError(error) });
      } finally {
        if (current === generation) inflight = null;
      }
    })();
    return inflight;
  };
  const reset = () => {
    generation += 1;
    inflight = null;
    setState({ data: undefined, isPending: initialPending, error: null });
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    getState: () => state,
    subscribe,
    refetch,
    reset,
  };
}

const snapshotQuery = createSharedQuery<BotModeSnapshot>(true);
const needsYouQuery = createSharedQuery<NeedsYouItem[]>(true);
const acpAgentsQuery = createSharedQuery<AcpAgent[]>(true);

export function resetBotModeDataForTests(): void {
  snapshotQuery.reset();
  needsYouQuery.reset();
  acpAgentsQuery.reset();
}

export function useBotModeSnapshot(): Loadable<BotModeSnapshot> {
  const rpc = useRpc<BotModeRpcContract>();
  const state = useSyncExternalStore(snapshotQuery.subscribe, snapshotQuery.getState, snapshotQuery.getState);
  const refetch = useCallback(
    () => snapshotQuery.refetch(() => rpc.call("snapshot")),
    [rpc],
  );
  useEffect(() => {
    if (state.data === undefined && !state.isPending) return;
    if (state.data === undefined) void refetch();
  }, [state.data, state.isPending, refetch]);
  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => {
    void refetch();
  });
  return { ...state, refetch };
}

export function useAcpAgents(): Loadable<AcpAgent[]> {
  const rpc = useRpc<BotModeRpcContract>();
  const state = useSyncExternalStore(acpAgentsQuery.subscribe, acpAgentsQuery.getState, acpAgentsQuery.getState);
  const refetch = useCallback(
    () => acpAgentsQuery.refetch(() => rpc.call("agents.list", null)),
    [rpc],
  );
  useEffect(() => {
    if (state.data === undefined && !state.isPending) return;
    if (state.data === undefined) void refetch();
  }, [state.data, state.isPending, refetch]);
  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => {
    void refetch();
  });
  return { ...state, refetch };
}

export function useNeedsYouOpen(): Loadable<NeedsYouItem[]> {
  const rpc = useRpc<BotModeRpcContract>();
  const state = useSyncExternalStore(needsYouQuery.subscribe, needsYouQuery.getState, needsYouQuery.getState);
  const refetch = useCallback(
    () => needsYouQuery.refetch(() => rpc.call("needsYou.list", { status: "open" })),
    [rpc],
  );
  useEffect(() => {
    if (state.data === undefined) void refetch();
  }, [state.data, refetch]);
  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => {
    void refetch();
  });
  return { ...state, refetch };
}

export type BoundThreadSummary = {
  id: string;
  title: string;
  status: string;
  updatedAt: number | null;
  pinned: boolean;
};

export type ThreadRows = Record<string, BoundThreadSummary>;

export function useBoundThreads(threadIds: readonly string[]): {
  threads: ThreadRows;
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
} {
  const sdk = useSdk();
  const key = useMemo(() => [...new Set(threadIds)].sort().join("\n"), [threadIds]);
  const ids = useMemo(() => (key ? key.split("\n") : []), [key]);
  const [threads, setThreads] = useState<ThreadRows>({});
  const [isLoading, setIsLoading] = useState(ids.length > 0);
  const [error, setError] = useState<Error | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const current = ++requestId.current;
    if (ids.length === 0) {
      setThreads({});
      setIsLoading(false);
      setError(null);
      return;
    }
    setIsLoading(true);
    try {
      const rows: ThreadRows = {};
      for (let offset = 0; offset < ids.length; offset += 200) {
        const batch = ids.slice(offset, offset + 200);
        const list = await sdk.threads.list({
          threadIds: batch,
          includeHidden: true,
          limit: batch.length,
        });
        for (const thread of list) {
          rows[thread.id] = {
            id: thread.id,
            title: thread.title ?? thread.titleFallback ?? "New conversation",
            status: thread.status ?? "idle",
            updatedAt: typeof thread.updatedAt === "number" ? thread.updatedAt : null,
            pinned: thread.pinnedAt != null,
          };
        }
      }
      if (current !== requestId.current) return;
      setThreads(rows);
      setError(null);
    } catch (cause) {
      if (current !== requestId.current) return;
      setError(asError(cause));
    } finally {
      if (current === requestId.current) setIsLoading(false);
    }
  }, [ids, sdk]);

  useEffect(() => {
    if (ids.length === 0) {
      setThreads({});
      setIsLoading(false);
      setError(null);
      return;
    }
    void load();
  }, [ids, load]);

  // Keep titles/statuses fresh when a thread changes even if bindings did not.
  useEffect(() => {
    if (ids.length === 0) return;
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [ids, load]);

  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => {
    void load();
  });

  return { threads, isLoading, error, refetch: load };
}

export function useReviews(limit = 50) {
  const rpc = useRpc<BotModeRpcContract>();
  type Review = StandardSchemaV1InferOutput<BotModeRpcContract["reviews.list"]["output"]>[number];
  const [data, setData] = useState<Review[] | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [isPending, setIsPending] = useState(true);
  const load = useCallback(async () => {
    setIsPending(true);
    try {
      setData(await rpc.call("reviews.list", { limit }));
      setError(null);
    } catch (cause) {
      setError(asError(cause));
    } finally {
      setIsPending(false);
    }
  }, [limit, rpc]);
  useEffect(() => {
    void load();
  }, [load]);
  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => {
    void load();
  });
  return { data, error, isPending, refetch: load };
}

export function useBotMessages(limit = 100) {
  const rpc = useRpc<BotModeRpcContract>();
  type Msg = StandardSchemaV1InferOutput<BotModeRpcContract["messages.list"]["output"]>[number];
  const [data, setData] = useState<Msg[] | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const [isPending, setIsPending] = useState(true);
  const load = useCallback(async () => {
    setIsPending(true);
    try {
      setData(await rpc.call("messages.list", { limit }));
      setError(null);
    } catch (cause) {
      setError(asError(cause));
    } finally {
      setIsPending(false);
    }
  }, [limit, rpc]);
  useEffect(() => {
    void load();
  }, [load]);
  useRealtime(BOT_MODE_CHANGED_CHANNEL, () => {
    void load();
  });
  return { data, error, isPending, refetch: load };
}

export function useBotModeRpc() {
  return useRpc<BotModeRpcContract>();
}

export function errorText(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.trim() ? message : fallback;
}

export function useOrderedBots(snapshot: BotModeSnapshot | undefined) {
  return useMemo(() => {
    const bots = (snapshot?.bots ?? []).filter((bot) => !bot.archived);
    return bots.sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) || a.order - b.order || a.name.localeCompare(b.name),
    );
  }, [snapshot]);
}

export type { Rpc };
