"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api } from "@/lib/api";

type Query = Record<string, string | number | boolean | undefined | null>;

export interface Resource<T> {
  data: T | undefined;
  error: ApiError | Error | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (updater: T | ((prev: T | undefined) => T)) => void;
}

/**
 * Fetch a GET endpoint with loading/error state. `pollMs` refreshes while `shouldPoll(data)` is true,
 * which is how document processing and agent runs update live without websockets.
 */
export function useApi<T>(
  path: string | null,
  query?: Query,
  options: { pollMs?: number; shouldPoll?: (data: T | undefined) => boolean } = {},
): Resource<T> {
  const queryJson = JSON.stringify(query ?? {});
  const key = path ? `${path}?${queryJson}` : null;
  const [data, setDataState] = useState<T>();
  const [error, setError] = useState<ApiError | Error | null>(null);
  // The key whose request last finished. Loading is derived: a request for the current key is in flight.
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  });

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!path || !key) return;
      try {
        const result = await api.get<T>(path, JSON.parse(queryJson) as Query, signal);
        setDataState(result);
        setError(null);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError(e as Error);
      }
      setSettledKey(key);
    },
    [path, key, queryJson],
  );

  useEffect(() => {
    const controller = new AbortController();
    const id = window.setTimeout(() => void load(controller.signal), 0);
    return () => {
      window.clearTimeout(id);
      controller.abort();
    };
  }, [load]);

  useEffect(() => {
    const { pollMs, shouldPoll } = optionsRef.current;
    if (!pollMs || !shouldPoll?.(data)) return;
    const id = window.setTimeout(() => void load(), pollMs);
    return () => window.clearTimeout(id);
  }, [data, load]);

  const setData = useCallback((updater: T | ((prev: T | undefined) => T)) => {
    setDataState((prev) => (typeof updater === "function" ? (updater as (p: T | undefined) => T)(prev) : updater));
  }, []);

  return { data, error, loading: key !== null && settledKey !== key, reload: () => load(), setData };
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return debounced;
}
