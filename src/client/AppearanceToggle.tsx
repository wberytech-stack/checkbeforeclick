"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useAzureTheme } from "./useAzureTheme";

/** Compact Light/Dark/System control for page headers. State is shared with every other consumer of useAzureTheme. */
export function AppearanceToggle() {
  const { preference, choose } = useAzureTheme();
  return (
    <div role="group" aria-label="Appearance settings" className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-600 dark:bg-[#19283c]">
      {([
        { value: "light", label: "Light theme", Icon: Sun },
        { value: "dark", label: "Dark theme", Icon: Moon },
        { value: "system", label: "System theme", Icon: Monitor },
      ] as const).map(({ value, label, Icon }) => (
        <button key={value} type="button" aria-label={label} aria-pressed={preference === value} title={label}
          onClick={() => choose(value)}
          className={`flex min-h-9 min-w-9 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${preference === value ? "bg-white text-blue-700 shadow-sm dark:bg-[#334b6c] dark:text-white" : "text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"}`}>
          <Icon size={16} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
