"use client";

import { useEffect, useState } from "react";
import type { WebPackageCatalogPage } from "@/types/webPackages";
import { websitesRequest } from "@/utils/websitesApi";
import { PACKAGE_CATALOG_PAGE_SIZE } from "@/lib/web-packages/catalog";

const emptyPage: WebPackageCatalogPage = {
  items: [],
  total: 0,
  page: 1,
  pages: 1,
  pageSize: PACKAGE_CATALOG_PAGE_SIZE,
};
export function useWebsitePackageCatalog(
  enabled: boolean,
  scope: string | null,
) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    url: string;
    scope: string | null;
    data: WebPackageCatalogPage;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timeout);
  }, [search]);
  const url =
    "/api/websites/packages/catalog?" +
    new URLSearchParams({
      page: String(page),
      search: debouncedSearch,
      filter,
      sort,
    });
  useEffect(() => {
    if (!enabled || !scope) return;
    const controller = new AbortController();
    setPending(true);
    setError("");
    websitesRequest<WebPackageCatalogPage>(
      url,
      undefined,
      "GET",
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setSnapshot({ url, scope, data });
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error ? e.message : "No se pudo cargar el catálogo.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [enabled, scope, url, attempt]);
  const data = snapshot?.scope === scope ? snapshot.data : emptyPage;
  const loading =
    enabled &&
    (pending ||
      search.trim() !== debouncedSearch ||
      (!error && (snapshot?.url !== url || snapshot?.scope !== scope)));
  return {
    ...data,
    search,
    filter,
    sort,
    loading,
    error,
    onSearch: (value: string) => {
      setSearch(value);
      setPage(1);
    },
    onFilter: (value: string) => {
      setFilter(value);
      setPage(1);
    },
    onSortChange: (value: string) => {
      setSort(value);
      setPage(1);
    },
    onPageChange: setPage,
    retry: () => setAttempt((value) => value + 1),
  };
}
