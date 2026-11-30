"use client";

import { type ReactNode } from "react";
import { useAzureTheme } from "../../../src/client/useAzureTheme";

/** Keep page metadata server-rendered while sharing the Security Center's preference. */
export function AzureWelcomeTheme({ children }: { children: ReactNode }) {
  const { isDark } = useAzureTheme();
  return (
    <div className={isDark ? "dark" : ""}>
      <div className="min-h-screen bg-[#f3f6fa] text-slate-900 transition-colors dark:bg-[#080f1c] dark:text-slate-100">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-slate-950">
          Skip to main content
        </a>
        {children}
      </div>
    </div>
  );
}
