"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { installAnalyticsListeners, trackPageView } from "@/lib/analytics";

/** Records one anonymous page view per route change. See src/lib/analytics.ts for what is sent. */
export function AnalyticsTracker() {
  const pathname = usePathname();
  useEffect(() => {
    installAnalyticsListeners();
  }, []);
  useEffect(() => {
    if (pathname) trackPageView(pathname);
  }, [pathname]);
  return null;
}
