import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { experimental_showErrorToast, useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { Bot, ConversationSearchResult } from "../contract";
import {
  errorText,
  useBoundThreads,
  useBotModeSnapshot,
  useBotModeRpc,
  useNeedsYouOpen,
  useOrderedBots,
} from "../hooks/useBotModeData";
import { BotOrb } from "./bot-orb";
import { IconMessagePlus, IconPinFilled, IconRefresh, IconSearch } from "./icons";
import { SectionPanel } from "./section-panel";

export const SEARCH_DEBOUNCE_MS = 150;
export const SEARCH_SCOPE = "Search conversation names and recent messages";
export const SEARCH_HINT = "Type at least 2 characters to search history";

type Row = {
  threadId: string;
  bot: Bot;
  botId: string;
  title: string;
  updatedAt: number | null;
  pinned: boolean;
  waiting: boolean;
  snippet?: string | null;
};

function byUpdated(a: Row, b: Row): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
}

function ChannelRow({
  row,
  active,
  onOpen,
  registerRef,
}: {
  row: Row;
  active: boolean;
  onOpen: () => void;
  registerRef: (id: string, node: HTMLButtonElement | null) => void;
}) {
  return (
    <li>
      <button
        ref={(node) => registerRef(row.threadId, node)}
        type="button"
        data-thread-id={row.threadId}
        aria-current={active ? "page" : undefined}
        onClick={onOpen}
        className={`channel-row group flex min-h-12 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-foreground/5 ${active ? "bg-foreground/5" : ""}`}
      >
        <BotOrb
          name={row.bot.name}
          seed={row.bot.avatar || row.bot.id}
          size={24}
          state={row.waiting ? "waiting" : "idle"}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[11px] leading-4 text-muted-foreground">{row.bot.name}</span>
          <span className={`truncate text-sm leading-5 ${row.waiting ? "font-semibold" : ""}`}>{row.title}</span>
          {row.snippet ? (
            <span className="truncate text-xs leading-4 text-muted-foreground">{row.snippet}</span>
          ) : null}
        </span>
        {row.pinned ? (
          <IconPinFilled
            aria-hidden="true"
            size={12}
            className="ml-auto shrink-0 text-muted-foreground"
          />
        ) : null}
      </button>
    </li>
  );
}

function SkeletonRow() {
  return (
    <li className="flex h-12 animate-pulse items-center gap-2.5 px-2.5">
      <span className="size-6 rounded-full bg-foreground/10" />
      <span className="flex flex-1 flex-col gap-1.5">
        <span className="h-2 w-14 rounded bg-foreground/10" />
        <span className="h-3 w-2/3 rounded bg-foreground/10" />
      </span>
    </li>
  );
}

export function ConversationsPanel({
  hidden,
  onNavigate,
  activeThreadId,
  dataPanel,
}: {
  hidden?: boolean;
  onNavigate: () => void;
  activeThreadId: string | null;
  dataPanel: string;
}) {
  const navigate = useBbNavigate();
  const rpc = useBotModeRpc();
  const snapshot = useBotModeSnapshot();
  const needsYou = useNeedsYouOpen();
  const bots = useOrderedBots(snapshot.data);
  const bindings = snapshot.data?.bindings ?? [];
  const threadIds = useMemo(() => bindings.map((binding) => binding.threadId), [bindings]);
  const threads = useBoundThreads(threadIds);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [searchSettled, setSearchSettled] = useState(true);
  const [searchResults, setSearchResults] = useState<ConversationSearchResult[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<unknown>(null);
  const searchToken = useRef(0);
  const scrollRoot = useRef<HTMLDivElement | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    const next = search.trim().toLowerCase();
    if (!next) {
      setTerm("");
      setSearchSettled(true);
      return;
    }
    setSearchSettled(false);
    const timer = window.setTimeout(() => {
      setTerm(next);
      setSearchSettled(true);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);
  const searching = search.trim().length > 0;
  const searchable = term.length >= 2;

  useEffect(() => {
    if (!term || term.length < 2) {
      searchToken.current += 1;
      setSearchResults(null);
      setSearchLoading(false);
      setSearchError(null);
      return;
    }
    const token = ++searchToken.current;
    setSearchLoading(true);
    setSearchError(null);
    rpc
      .call("threads.search", { query: term })
      .then((results) => {
        if (searchToken.current !== token) return;
        setSearchResults(results);
        setSearchLoading(false);
      })
      .catch((error) => {
        if (searchToken.current !== token) return;
        setSearchError(error);
        setSearchResults([]);
        setSearchLoading(false);
      });
  }, [term]);

  const waitingByThread = useMemo(() => {
    const map = new Set<string>();
    for (const item of needsYou.data ?? []) {
      if (item.threadId) map.add(item.threadId);
    }
    return map;
  }, [needsYou.data]);

  const rows = useMemo<Row[]>(() => {
    const botById = new Map(bots.map((bot) => [bot.id, bot]));
    return bindings
      .map((binding) => {
        const bot = botById.get(binding.botId);
        if (!bot) return null;
        const thread = threads.threads[binding.threadId];
        return {
          threadId: binding.threadId,
          botId: binding.botId,
          bot,
          title: thread?.title ?? (threads.isLoading ? "Loading conversation…" : "New conversation"),
          updatedAt: thread?.updatedAt ?? null,
          pinned: thread?.pinned ?? false,
          waiting: waitingByThread.has(binding.threadId),
        } satisfies Row;
      })
      .filter((row): row is Row => row !== null);
  }, [bindings, bots, threads.threads, threads.isLoading, waitingByThread]);

  const visibleRows = useMemo(() => {
    if (!term) return rows;
    if (term.length < 2) {
      return rows.filter(
        (row) =>
          row.title.toLowerCase().includes(term) || row.bot.name.toLowerCase().includes(term),
      );
    }
    const matched = new Map((searchResults ?? []).map((result) => [result.threadId, result]));
    return rows
      .filter((row) => matched.has(row.threadId))
      .map((row) => {
        const result = matched.get(row.threadId)!;
        const messageMatch =
          result.matches.find((match) => match.kind === "user" || match.kind === "assistant") ??
          null;
        return { ...row, snippet: messageMatch?.text ?? null };
      });
  }, [rows, term, searchResults]);

  const registerRef = useCallback((id: string, node: HTMLButtonElement | null) => {
    if (node) refs.current.set(id, node);
    else refs.current.delete(id);
  }, []);

  useEffect(() => {
    if (!activeThreadId) return;
    const node = refs.current.get(activeThreadId);
    node?.scrollIntoView({ block: "nearest" });
  }, [activeThreadId, visibleRows]);

  const openThread = (threadId: string) => {
    onNavigate();
    navigate.toThread(threadId);
  };

  const newConversation = () => {
    try {
      onNavigate();
      navigate.toPluginPanel("openbot", { subPath: "new" });
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: "Couldn’t open a new conversation." });
    }
  };

  const loading = snapshot.isPending || (threadIds.length > 0 && threads.isLoading && !snapshot.error);
  const loadError = snapshot.error ?? threads.error;

  const pinnedRows = useMemo(
    () => visibleRows.filter((row) => row.pinned).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
    [visibleRows],
  );
  const recentRows = useMemo(
    () => visibleRows.filter((row) => !row.pinned).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
    [visibleRows],
  );

  return (
    <SectionPanel
      dataPanel={dataPanel}
      hidden={hidden}
      title="Conversations"
      actions={
        <button
          type="button"
          className="panel-icon-button"
          aria-label="New conversation"
          title="New conversation"
          onClick={newConversation}
        >
          <IconMessagePlus aria-hidden="true" size={18} />
        </button>
      }
    >
      <div ref={scrollRoot} className="scroll-fade-b flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex flex-col gap-1 px-2 pt-1">
          <div className="relative flex items-center">
            <span className="pointer-events-none absolute left-2.5 flex text-muted-foreground">
              <IconSearch aria-hidden="true" size={16} />
            </span>
            <input
              className="search-input pl-8"
              aria-label="Search conversations"
              aria-describedby={search.trim() ? "conversation-search-scope" : undefined}
              placeholder="Search…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {searching ? (
            <p id="conversation-search-scope" className="px-2 pt-1.5 text-xs text-muted-foreground">
              {searchable ? SEARCH_SCOPE : SEARCH_HINT}
            </p>
          ) : null}
        </div>

        {loadError && rows.length === 0 ? (
          <div role="alert" className="mx-2 mt-3 rounded-lg border border-border p-3 text-sm">
            <p className="flex items-center gap-2">
              <IconRefresh aria-hidden="true" size={16} />
              {errorText(loadError, "Couldn’t load conversations.")}
            </p>
            <button
              type="button"
              className="openbot-button openbot-button-secondary mt-2 w-full"
              onClick={() => {
                void snapshot.refetch();
                void threads.refetch();
              }}
            >
              Retry
            </button>
          </div>
        ) : null}

        {loading && rows.length === 0 ? (
          <ul className="mt-2 flex flex-col gap-px" aria-label="Loading conversations">
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </ul>
        ) : null}

        {!loading && rows.length === 0 && !searching && !loadError ? (
          <div className="px-2 py-4">
            <div className="flex min-h-[40dvh] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border px-2 py-6 text-center">
              <p className="text-sm font-medium">No conversations yet</p>
              <p className="text-pretty text-xs text-muted-foreground">
                Start a conversation with a Bot and it shows up here.
              </p>
            </div>
          </div>
        ) : null}

        {searching && !searchable ? null : searching && (!searchSettled || searchLoading) ? (
          <p role="status" className="px-2 py-3 text-xs text-muted-foreground">
            Searching…
          </p>
        ) : searching && searchError ? (
          <div role="alert" className="mx-2 mt-3 rounded-lg border border-border p-3 text-sm">
            <p className="flex items-center gap-2">
              <IconRefresh aria-hidden="true" size={16} />
              {errorText(searchError, "Couldn’t search conversations.")}
            </p>
          </div>
        ) : searching && visibleRows.length === 0 && !loadError ? (
          <div className="px-2 py-4">
            <div className="flex min-h-[40dvh] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border px-2 py-6 text-center">
              <p className="text-sm font-medium">No conversations match your search</p>
              <p className="text-pretty text-xs text-muted-foreground">
                {`No conversation has “${term}” in its name or recent messages.`}
              </p>
            </div>
          </div>
        ) : searching && visibleRows.length > 0 ? (
          <ul className="mt-1 flex flex-col gap-px pb-4" aria-label="Search results">
            {visibleRows.map((row) => (
              <ChannelRow
                key={row.threadId}
                row={row}
                active={activeThreadId === row.threadId}
                onOpen={() => openThread(row.threadId)}
                registerRef={registerRef}
              />
            ))}
          </ul>
        ) : null}

        {!searching && visibleRows.length > 0 ? (
          <div className="mt-1 flex flex-col pb-4">
            {pinnedRows.length > 0 ? (
              <section aria-label="Pinned" className="flex flex-col gap-px pt-2">
                <h3 className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Pinned
                </h3>
                <ul className="flex flex-col gap-px">
                  {pinnedRows.map((row) => (
                    <ChannelRow
                      key={row.threadId}
                      row={row}
                      active={activeThreadId === row.threadId}
                      onOpen={() => openThread(row.threadId)}
                      registerRef={registerRef}
                    />
                  ))}
                </ul>
              </section>
            ) : null}
            {recentRows.length > 0 ? (
              <section aria-label="Recents" className="flex flex-col gap-px pt-2">
                <h3 className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Recents
                </h3>
                <ul className="flex flex-col gap-px">
                  {recentRows.map((row) => (
                    <ChannelRow
                      key={row.threadId}
                      row={row}
                      active={activeThreadId === row.threadId}
                      onOpen={() => openThread(row.threadId)}
                      registerRef={registerRef}
                    />
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </SectionPanel>
  );
}
