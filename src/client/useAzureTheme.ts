"use client";
// Shared, hydration-safe appearance preference for the Azure pages. Uses
// useSyncExternalStore so the stored preference and the OS setting are read
// without calling setState inside an effect. Display preference only; never an
// authorization signal.
import { useCallback, useSyncExternalStore } from "react";
import {
  AZURE_THEME_STORAGE_KEY,
  parseAzureThemePreference,
  resolveAzureDarkTheme,
  type AzureThemePreference,
} from "./azureTheme";

const listeners = new Set<() => void>();
// Used when storage is blocked so the choice still applies for this visit.
let memoryPreference: AzureThemePreference | null = null;

function emit() { listeners.forEach(l => l()); }

function readPreference(): AzureThemePreference {
  if (memoryPreference) return memoryPreference;
  try { return parseAzureThemePreference(window.localStorage.getItem(AZURE_THEME_STORAGE_KEY)); }
  catch { return "system"; }
}

function subscribePreference(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === AZURE_THEME_STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(onChange); window.removeEventListener("storage", onStorage); };
}

function subscribeSystem(onChange: () => void) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useAzureTheme() {
  const preference = useSyncExternalStore(subscribePreference, readPreference, () => "system" as const);
  const systemDark = useSyncExternalStore(
    subscribeSystem, () => window.matchMedia("(prefers-color-scheme: dark)").matches, () => false);
  const choose = useCallback((next: AzureThemePreference) => {
    memoryPreference = next;
    try { window.localStorage.setItem(AZURE_THEME_STORAGE_KEY, next); } catch { /* blocked: keep for this visit */ }
    emit();
  }, []);
  return { preference, isDark: resolveAzureDarkTheme(preference, systemDark), choose };
}
