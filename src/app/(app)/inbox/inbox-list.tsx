"use client";

import { MessagesSquare, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { InboxCounts, InboxItem } from "@/modules/inbox/list";
import { listShrank, mergeInboxItems, reviveInboxItem } from "@/modules/inbox/merge";
import { nextPollDelay } from "@/shared/ui/chat/polling";
import { cn } from "@/shared/ui/cn";
import { InboxRow } from "./inbox-row";

export type InboxPage = { items: InboxItem[]; nextCursor: string | null; counts: InboxCounts; syncedAt: string };

/** URL value of the filter (`f`) → the chip's label key and count. */
const FILTERS = [
  { param: "all", label: "inbox.filter_all", count: "all" },
  { param: "unread", label: "inbox.filter_unread", count: "unread" },
  { param: "needs", label: "inbox.filter_needs", count: "needsHuman" },
] as const;
type FilterParam = (typeof FILTERS)[number]["param"];

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_MAX = 100;

/** `?f=…&q=…` of the current URL, kept when opening a conversation and going back. */
export function useInboxQuery(): { f: FilterParam; q: string; suffix: string } {
  const params = useSearchParams();
  const f = FILTERS.find((x) => x.param === params.get("f"))?.param ?? "all";
  const q = (params.get("q") ?? "").trim().slice(0, SEARCH_MAX);
  const search = new URLSearchParams();
  if (f !== "all") search.set("f", f);
  if (q) search.set("q", q);
  const query = search.toString();
  return { f, q, suffix: query ? `?${query}` : "" };
}

function apiUrl(f: FilterParam, q: string, extra: Record<string, string>): string {
  const search = new URLSearchParams({ f, ...(q ? { q } : {}), ...extra });
  return `/api/inbox?${search.toString()}`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`inbox ${response.status}`);
  return response.json() as Promise<T>;
}

/**
 * The conversations list: filter chips with counts, search, rows, polling and "more" on scroll.
 * `initial`: the server's first page for "all" without a search (used when the URL asks for exactly that).
 * Polls "changed since" every 3 s while things change, 15 s when quiet, never while the tab is hidden.
 */
export function InboxList({ initial, openId }: { initial: InboxPage; openId: string | null }) {
  const t = useTranslations();
  const format = useFormatter();
  const router = useRouter();
  const pathname = usePathname();
  const { f, q, suffix } = useInboxQuery();

  const [usesInitial] = useState(f === "all" && !q); // the server already gave this view's first page
  const [items, setItems] = useState<InboxItem[]>(() => (usesInitial ? initial.items.map(reviveInboxItem) : []));
  const [counts, setCounts] = useState<InboxCounts>(initial.counts);
  const [hasMore, setHasMore] = useState(usesInitial ? initial.nextCursor !== null : false);
  const [loading, setLoading] = useState(!usesInitial);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [search, setSearch] = useState(q);
  // The URL changed by itself (back button, "clear filters"): the box shows its search.
  const [urlQ, setUrlQ] = useState(q);
  if (urlQ !== q) {
    setUrlQ(q);
    if (search.trim().slice(0, SEARCH_MAX) !== q) setSearch(q);
  }

  const syncedAt = useRef(initial.syncedAt);
  const generation = useRef(0); // a new filter/search makes older responses stale
  const lastChangeAt = useRef(0); // set when polling starts
  const itemsRef = useRef(items);
  const hasMoreRef = useRef(hasMore);
  const totalRef = useRef(counts.all);
  useEffect(() => {
    itemsRef.current = items;
    hasMoreRef.current = hasMore;
    totalRef.current = counts.all;
  });

  // A new filter or search: start over from the first page.
  const view = `${f}|${q}`;
  const firstView = useRef(view);
  useEffect(() => {
    if (firstView.current === view && usesInitial) return; // the server already gave this page
    firstView.current = "";
    const gen = ++generation.current;
    setLoading(true);
    fetchJson<InboxPage>(apiUrl(f, q, {}))
      .then((page) => {
        if (gen !== generation.current) return;
        setItems(page.items.map(reviveInboxItem));
        setCounts(page.counts);
        setHasMore(page.nextCursor !== null);
        syncedAt.current = page.syncedAt;
        setFailed(false);
      })
      .catch(() => gen === generation.current && setFailed(true))
      .finally(() => gen === generation.current && setLoading(false));
  }, [view, f, q, usesInitial]);

  // Polling: changes since the last sync, merged into the list.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    lastChangeAt.current = Date.now();
    const schedule = () => {
      const delay = nextPollDelay({ hidden: document.visibilityState === "hidden", lastNewMessageAt: lastChangeAt.current, now: Date.now() });
      if (delay !== null && !stopped) timer = setTimeout(poll, delay);
    };
    const poll = async () => {
      timer = null;
      const gen = generation.current;
      try {
        const changes = await fetchJson<{ items: InboxItem[]; counts: InboxCounts; syncedAt: string; truncated: boolean }>(
          apiUrl(f, q, { since: syncedAt.current }),
        );
        if ((changes.truncated || listShrank(totalRef.current, changes.counts.all)) && gen === generation.current && !stopped) {
          // Over 100 changes (the tab was hidden for long), or a deleted customer: start over from page 1.
          const page = await fetchJson<InboxPage>(apiUrl(f, q, {}));
          if (gen === generation.current && !stopped) {
            lastChangeAt.current = Date.now();
            setItems(page.items.map(reviveInboxItem));
            setHasMore(page.nextCursor !== null);
            setCounts(page.counts);
            syncedAt.current = page.syncedAt;
            setFailed(false);
          }
        } else if (gen === generation.current && !stopped) {
          const incoming = changes.items.map(reviveInboxItem);
          if (incoming.length > 0) lastChangeAt.current = Date.now();
          // Rows that belong below the loaded pages wait for "more" (see mergeInboxItems).
          setItems((current) => mergeInboxItems(current, incoming, { hasMore: hasMoreRef.current }));
          setCounts(changes.counts);
          syncedAt.current = changes.syncedAt;
          setFailed(false);
        }
      } catch {
        if (!stopped) setFailed(true);
      }
      setNow(new Date());
      schedule();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && !timer) void poll();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [f, q]);

  // "More" when the end of the list comes into view. The cursor is the last row shown: it is in the
  // server's current order even after polls moved rows around, and polls never add rows below it.
  const sentinel = useRef<HTMLLIElement>(null);
  const loadingMore = useRef(false);
  const loadMore = useCallback(async () => {
    const last = itemsRef.current.at(-1);
    if (!last || loadingMore.current) return;
    loadingMore.current = true;
    const gen = generation.current;
    try {
      const page = await fetchJson<InboxPage>(apiUrl(f, q, { cursor: last.conversationId }));
      if (gen !== generation.current) return;
      setItems((current) => mergeInboxItems(current, page.items.map(reviveInboxItem)));
      setHasMore(page.nextCursor !== null);
    } catch {
      setFailed(true);
    } finally {
      loadingMore.current = false;
    }
  }, [f, q]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void loadMore(), {
      root: node.closest("[data-inbox-scroll]"),
      rootMargin: "200px",
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadMore, items.length]);

  // Search: update the URL (and so the list) shortly after typing stops.
  useEffect(() => {
    const value = search.trim().slice(0, SEARCH_MAX);
    if (value === q) return;
    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (f !== "all") params.set("f", f);
      if (value) params.set("q", value);
      const query = params.toString();
      router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, q, f, pathname, router]);

  // The phone layout hides the list while a conversation is open; going back restores its scroll position.
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  useLayoutEffect(() => {
    if (openId === null && scroller.current) scroller.current.scrollTop = savedScroll.current;
  }, [openId]);

  const filterHref = (param: FilterParam) => {
    const params = new URLSearchParams();
    if (param !== "all") params.set("f", param);
    if (q) params.set("q", q);
    const query = params.toString();
    return `${pathname}${query ? `?${query}` : ""}`;
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="grid gap-3 px-4 pt-5 pb-3">
        <h1 className="text-xl font-semibold">{t("inbox.title")}</h1>
        <form role="search" onSubmit={(event) => event.preventDefault()}>
          <label className="flex h-10 items-center gap-2 rounded-xl bg-canvas px-3 text-muted-foreground focus-within:bg-white focus-within:ring-2 focus-within:ring-ring/40">
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="sr-only">{t("inbox.searchLabel")}</span>
            <input
              type="text"
              inputMode="search"
              value={search}
              maxLength={SEARCH_MAX}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("inbox.searchPlaceholder")}
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
            {search && (
              <button type="button" onClick={() => setSearch("")} className="grid size-5 place-items-center rounded-full hover:bg-black/5">
                <X className="size-3.5" aria-hidden />
                <span className="sr-only">{t("inbox.clearSearch")}</span>
              </button>
            )}
          </label>
        </form>
        <nav aria-label={t("inbox.filtersLabel")} className="grid grid-cols-3 gap-1 rounded-xl bg-canvas p-1">
          {FILTERS.map((filter) => {
            const on = filter.param === f;
            const count = counts[filter.count];
            return (
              <Link
                key={filter.param}
                href={filterHref(filter.param)}
                replace
                scroll={false}
                prefetch={false}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "rounded-lg px-2 py-1.5 text-center text-[12.5px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  on ? "bg-white font-semibold text-foreground shadow-sm" : "text-ink-2 hover:text-foreground",
                )}
              >
                {t(filter.label)}
                {count > 0 && (
                  <span className={cn("ms-1.5 tabular-nums", filter.param === "needs" && !on && "font-semibold text-attention")}>
                    {format.number(count)}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </header>

      {failed && (
        <p role="status" className="mx-3.5 mt-2 rounded-lg bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {t("inbox.loadError")}
        </p>
      )}

      <div
        ref={scroller}
        data-inbox-scroll
        onScroll={(event) => {
          savedScroll.current = event.currentTarget.scrollTop;
        }}
        className="min-h-0 flex-1 overflow-y-auto">
        {loading && items.length === 0 ? (
          <ul aria-hidden className="grid">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3">
                <span className="size-11 animate-pulse rounded-full bg-black/6" />
                <span className="grid flex-1 gap-2">
                  <span className="h-3 w-2/5 animate-pulse rounded bg-black/6" />
                  <span className="h-3 w-4/5 animate-pulse rounded bg-black/5" />
                </span>
              </li>
            ))}
          </ul>
        ) : items.length === 0 ? (
          counts.all === 0 ? (
            <div className="grid justify-items-center gap-3 px-6 py-14 text-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-night text-dawn" aria-hidden>
                <MessagesSquare className="size-6" strokeWidth={1.8} />
              </span>
              <h2 className="font-semibold">{t("inbox.emptyTitle")}</h2>
              <p className="text-sm leading-7 text-muted-foreground">{t("inbox.emptyBody")}</p>
            </div>
          ) : (
            <div className="grid justify-items-center gap-2 px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">{t("inbox.noResults")}</p>
              <Link
                href={pathname}
                replace
                scroll={false}
                className="text-sm font-medium text-brand hover:underline"
              >
                {t("inbox.clearFilters")}
              </Link>
            </div>
          )
        ) : (
          <ul aria-label={t("inbox.listLabel")} className="grid gap-0.5 pb-2">
            {items.map((item) => (
              <InboxRow
                key={item.conversationId}
                item={item}
                href={`/inbox/${encodeURIComponent(item.conversationId)}${suffix}`}
                open={item.conversationId === openId}
                now={now}
              />
            ))}
            {hasMore && (
              <li ref={sentinel} className="px-3.5 py-3 text-center text-xs text-muted-foreground">
                {t("inbox.loadingMore")}
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
