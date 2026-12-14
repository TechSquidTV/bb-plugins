import { keepPreviousData, useInfiniteQuery, type QueryKey } from "@tanstack/react-query";
import { queries } from "../data/queries";
import { Button } from "bb-plugins-ui";
import "./shared.css";

type Page = { items: readonly unknown[]; nextCursor: string | null };

/** The items of every loaded page, in order. */
export function cursorItems<P extends Page>(pages: readonly P[] | undefined): P["items"][number][] {
  return pages?.flatMap((page) => page.items) ?? [];
}

/**
 * A cursor-paginated list. `fetch` receives no cursor for the first page and each page's
 * `nextCursor` after it. Returns the query and the items of every loaded page.
 */
export function useCursorList<P extends Page>({
  queryKey,
  fetch,
  enabled = true,
  keepPrevious = false,
  refetchOnWindowFocus,
  refetchOnReconnect,
}: {
  queryKey: QueryKey;
  fetch: (cursor: { cursor?: string }) => Promise<P>;
  enabled?: boolean;
  /** Show the previous key's pages while a new key loads its first page. */
  keepPrevious?: boolean;
  refetchOnWindowFocus?: boolean;
  refetchOnReconnect?: boolean;
}) {
  const query = useInfiniteQuery(
    {
      queryKey,
      enabled,
      ...(keepPrevious && { placeholderData: keepPreviousData }),
      ...(refetchOnWindowFocus !== undefined && { refetchOnWindowFocus }),
      ...(refetchOnReconnect !== undefined && { refetchOnReconnect }),
      queryFn: ({ pageParam }) => fetch(pageParam === null ? {} : { cursor: pageParam }),
      initialPageParam: null as string | null,
      getNextPageParam: (page) => page.nextCursor,
    },
    queries,
  );
  return { query, items: cursorItems(query.data?.pages) };
}

type Pager = {
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => Promise<unknown>;
};

/** Loads the next page on request. Hidden once every page is loaded. */
export function LoadMore({
  query,
  label = "Load more",
  className = "trg-load",
  disabled = false,
}: {
  query: Pager;
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  if (!query.hasNextPage) return null;
  return (
    <Button
      className={className}
      disabled={disabled || query.isFetching}
      onClick={() => {
        void query.fetchNextPage();
      }}
    >
      {query.isFetchingNextPage ? "Loading…" : label}
    </Button>
  );
}
