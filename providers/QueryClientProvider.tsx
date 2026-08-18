"use client";

import React from "react";
import { QueryClient, QueryClientProvider as TanstackQueryClientProvider } from "@tanstack/react-query";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 1,
      // Don't gate retries on the browser's online heuristic. With the default
      // "online" mode a retry is parked until an `online` event fires, which
      // never happens if the browser already considers itself online, leaving
      // the query pending forever instead of surfacing the error.
      networkMode: "always",
    },
    mutations: {
      // Creating a post is not idempotent: it uploads an image and inserts a
      // row. Retrying a failed attempt risks duplicates, so fail fast and let
      // the user decide whether to try again.
      retry: 0,
      networkMode: "always",
    },
  },
});

export function QueryClientProvider({ children }: { children: React.ReactNode }) {
  return (
    <TanstackQueryClientProvider client={queryClient}>
      {children}
    </TanstackQueryClientProvider>
  );
}





