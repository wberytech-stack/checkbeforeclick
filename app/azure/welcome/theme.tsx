"use client";

import { type ReactNode } from "react";
import { useAzureTheme } from "../../../src/client/useAzureTheme";

/** Keep page metadata server-rendered while sharing the Security Center's preference. */
export function AzureWelcomeTheme({ children }: { children: ReactNode }) {
  const { isDark } = useAzureTheme();
  return (
    <div className={isDark ? "dark" : ""}>
      <div className="min-h-screen bg-az-bg text-az-tx transition-colors">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-az-sf focus:px-4 focus:py-3 focus:text-az-tx">
          Skip to main content
        </a>
        {children}
      </div>
    </div>
  );
}
