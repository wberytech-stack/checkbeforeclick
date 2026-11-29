"use client";

import { type ReactNode } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useAzureTheme } from "../../../src/client/useAzureTheme";

/** Keep page metadata server-rendered while sharing the Security Center's preference. */
export function AzureWelcomeTheme({ children }: { children: ReactNode }) {
  const { preference, isDark, choose: chooseTheme } = useAzureTheme();
  return (
    <div className={isDark ? "dark" : ""}>
      <div className="min-h-screen bg-[#f3f6fa] text-slate-900 transition-colors dark:bg-[#080f1c] dark:text-slate-100">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-slate-950">
          Skip to main content
        </a>
        <section aria-label="Appearance settings" className="flex justify-end border-b border-slate-200 bg-white px-4 py-1.5 dark:border-slate-700 dark:bg-[#0b1626]"><div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-600 dark:bg-[#122238]" role="group" aria-label="Appearance">
          {([
            { value: "light", label: "Light theme", Icon: Sun },
            { value: "dark", label: "Dark theme", Icon: Moon },
            { value: "system", label: "System theme", Icon: Monitor },
          ] as const).map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={preference === value}
              title={label}
              onClick={() => chooseTheme(value)}
              className={`flex min-h-10 min-w-10 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${preference === value ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"}`}
            >
              <Icon size={18} aria-hidden="true" />
            </button>
          ))}
        </div></section>
        {children}
      </div>
    </div>
  );
}
