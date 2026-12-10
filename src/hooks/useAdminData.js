import { useCallback, useEffect, useRef, useState } from "react";
import {
  getApplications, getLeads, getInternships, getTourEnquiries, getOffers,
  getAuthLog, getAdminGallery, getAdminAds, getExpenses, getAttendanceData,
} from "../api.js";

const RESOURCES = {
  applications: { fetch: getApplications, paged: true },
  leads: { fetch: getLeads, paged: true },
  interns: { fetch: getInternships, paged: true },
  tours: { fetch: getTourEnquiries, paged: true },
  offers: { fetch: getOffers, paged: true },
  authlog: { fetch: getAuthLog, paged: true },
  gallery: { fetch: getAdminGallery, paged: true },
  ads: { fetch: getAdminAds },
  finance: { fetch: getExpenses },
  attendance: { fetch: getAttendanceData },
};
const DEFAULT_QUERY = { q: "", type: "", category: "", cursors: [""], page: 0 };
const CACHE_MS = 60_000;
export const ADMIN_PAGE_SIZE = 50;

// One page per tab stays in memory. Switching tabs reuses recent data; requests
// for hidden tabs are cancelled, and a late response can never replace a newer one.
export default function useAdminData(tab, enabled, onUnauthorized, blocked = false) {
  const cache = useRef({});
  const pending = useRef(null);
  const [entries, setEntries] = useState({});
  const [queries, setQueries] = useState({});
  const [searches, setSearches] = useState({});
  const [revision, setRevision] = useState(0);
  const unauthorized = useRef(onUnauthorized);
  unauthorized.current = onUnauthorized;
  const query = queries[tab] || DEFAULT_QUERY;
  const search = searches[tab] || "";
  const resource = RESOURCES[tab];
  const cursor = query.cursors[query.page] || "";
  const key = JSON.stringify([query.q, query.type, query.category, cursor]);

  const publish = useCallback((name, entry, cacheResult = true) => {
    if (cacheResult) cache.current[name] = entry;
    setEntries((prev) => ({ ...prev, [name]: entry }));
  }, []);

  useEffect(() => {
    if (search.trim() === query.q) return;
    const timer = setTimeout(() => {
      setQueries((prev) => ({
        ...prev, [tab]: { ...(prev[tab] || DEFAULT_QUERY), q: search.trim(), cursors: [""], page: 0 },
      }));
    }, 300);
    return () => clearTimeout(timer);
  }, [tab, search, query.q]);

  useEffect(() => {
    if (!enabled) {
      cache.current = {};
      setEntries({});
      return;
    }
    if (blocked) {
      delete cache.current[tab];
      setEntries((prev) => { const next = { ...prev }; delete next[tab]; return next; });
      return;
    }
    const cached = cache.current[tab];
    if (cached?.key === key && Date.now() - cached.updatedAt < CACHE_MS) {
      // An interrupted search may leave this tab showing a loading/error state.
      // Restore the successful snapshot when returning to its cached query.
      publish(tab, { ...cached, loading: false, error: "" }, false);
      return;
    }
    const controller = new AbortController();
    pending.current = { tab, controller };
    publish(tab, { ...cached, loading: true, error: "" }, false);
    const options = { signal: controller.signal };
    const params = { limit: ADMIN_PAGE_SIZE, cursor, q: query.q, type: query.type, category: query.category };
    const request = resource.paged ? resource.fetch(params, options) : resource.fetch(options);
    request.then((result) => {
      if (controller.signal.aborted) return;
      if (resource.paged && !Array.isArray(result?.items)) throw new Error("Could not read this page. Please refresh and try again.");
      publish(tab, {
        key, data: resource.paged ? result.items : result,
        total: resource.paged ? result.total : undefined,
        nextCursor: result?.nextCursor || "", hasMore: Boolean(result?.hasMore),
        updatedAt: Date.now(), loading: false, error: "",
      });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      if (error.status === 401) unauthorized.current();
      publish(tab, {
        ...(cached?.key === key ? cached : {}), key,
        hasMore: false, nextCursor: "", loading: false, status: error.status,
        error: error.message || "Could not load data. Please retry.",
      }, false);
    }).finally(() => {
      if (pending.current?.controller === controller) pending.current = null;
    });
    return () => {
      controller.abort();
      if (pending.current?.controller === controller) pending.current = null;
    };
  }, [tab, enabled, blocked, key, revision, publish]);

  const reload = useCallback((name = tab, reset = false) => {
    if (pending.current?.tab === name) pending.current.controller.abort();
    if (cache.current[name]) cache.current[name] = { ...cache.current[name], updatedAt: 0 };
    if (reset) setQueries((prev) => ({ ...prev, [name]: { ...(prev[name] || DEFAULT_QUERY), cursors: [""], page: 0 } }));
    setRevision((value) => value + 1);
  }, [tab]);

  const updateData = useCallback((name, updater) => {
    const entry = cache.current[name] || {};
    publish(name, { ...entry, data: typeof updater === "function" ? updater(entry.data) : updater });
    // A mutation may race a refresh. Abort that response and revalidate so it
    // cannot bring deleted rows back or replace newly saved values.
    if (pending.current?.tab === name) reload(name);
  }, [publish, reload]);

  const setFilter = (name, value) => setQueries((prev) => ({
    ...prev, [tab]: { ...(prev[tab] || DEFAULT_QUERY), [name]: value, cursors: [""], page: 0 },
  }));
  const entry = entries[tab] || {};
  const busy = enabled && !blocked && (entry.loading || (entry.key !== key && !entry.error));
  return {
    entries, entry, query, search, busy, paged: Boolean(resource.paged),
    setSearch: (value) => setSearches((prev) => ({ ...prev, [tab]: value })),
    setFilter, updateData, reload,
    previous: () => setQueries((prev) => ({ ...prev, [tab]: { ...query, page: Math.max(0, query.page - 1) } })),
    next: () => {
      if (!entry.hasMore || !entry.nextCursor || busy) return;
      setQueries((prev) => ({ ...prev, [tab]: {
        ...query, cursors: [...query.cursors.slice(0, query.page + 1), entry.nextCursor], page: query.page + 1,
      } }));
    },
  };
}
