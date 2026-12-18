"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, FileSearch, History, LayoutDashboard, LogIn, Monitor, Moon, RefreshCw, ScanSearch, Search, ShieldCheck, Sun } from "lucide-react";
import { AzureFooter } from "./AzureFooter";
import { AccountMenu } from "./AccountMenu";
import { nextAuthState, parseSessionAccount, sessionJustEnded, type AzureAuthState, type AzureSessionAccount } from "../../src/client/azureSessionUi";
import { useAzureTheme } from "../../src/client/useAzureTheme";
import {
  type AzureScanView,
  parseScanCreated,
  parseScanRead,
  scanPresentation,
  WAIT_TIMEOUT_MESSAGE,
  validateSubmittedUrl,
} from "../../src/client/azureScanUi";

import {
  type AzureHistoryFilter,
  type AzureHistoryView,
  filterAzureHistory,
  sortAzureHistory,
  historyRiskLabel,
  parseAzureScanHistory,
} from "../../src/client/azureHistoryUi";

const POLL_INTERVAL_MS = 2500;
const MAX_POLLS = 72;

export default function AzureScanPage() {
  const [input, setInput] = useState("");
  // Keep the selected URL with its scan ID. The editable form and refreshed
  // history are independent and must never relabel an investigation in flight.
  const [investigationTarget, setInvestigationTarget] = useState<{ id: string; rawInput: string } | null>(null);
  const scanId = investigationTarget?.id ?? null;
  const [scan, setScan] = useState<AzureScanView | null>(null);
  const [busy, setBusy] = useState(false);
  const [loginRequired, setLoginRequired] = useState(false);
  const [authState, setAuthState] = useState<AzureAuthState>("checking");
  const [account, setAccount] = useState<AzureSessionAccount | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const authRef = useRef<AzureAuthState>("checking");
  const [error, setError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const generation = useRef(0);
  const [waitedSeconds, setWaitedSeconds] = useState(0);
  const submittedAt = useRef<Record<string, number>>({});
  const { preference: theme, isDark, choose: chooseTheme } = useAzureTheme();
  const [refreshKey, setRefreshKey] = useState(0);
  const [history, setHistory] = useState<AzureHistoryView | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyBusy, setHistoryBusy] = useState(true);
  const [historyKey, setHistoryKey] = useState(0);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyFilter, setHistoryFilter] = useState<AzureHistoryFilter>("all");
  const [historySort, setHistorySort] = useState<"newest" | "oldest" | "severity">("newest");

  // One place decides the signed-in state. When a signed-in browser is found signed out (expiry or revocation),
  // evidence and history from the old session are cleared from the screen at once.
  const applyAuth = useCallback((next: AzureAuthState) => {
    const previous = authRef.current;
    authRef.current = next;
    setAuthState(next);
    if (next === "signed_in") setSessionEnded(false);
    if (next === "signed_out") setAccount(null);
    if (sessionJustEnded(previous, next)) {
      generation.current++;
      setSessionEnded(true);
      setInvestigationTarget(null);
      setScan(null);
      setHistory(null);
      setBusy(false);
    }
  }, []);



  useEffect(() => {
    if (!scanId) return;
    const current = ++generation.current;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    // Wait is measured from submission (or the server-recorded creation time for a scan opened from history).
    const startedMs = submittedAt.current[scanId] ?? Date.now();
    submittedAt.current[scanId] = startedMs;
    setWaitedSeconds(Math.max(0, Math.floor((Date.now() - startedMs) / 1000)));

    async function refresh() {
      try {
        const response = await fetch(`/api/azure/scans/${scanId}`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (controller.signal.aborted || current !== generation.current) return;
        if (response.status === 401 || response.status === 403) {
          // Clear investigation evidence when authentication or authorization is lost.
          setScan(null);
          setLoginRequired(response.status === 401);
          if (response.status === 401) applyAuth("signed_out");
          setError(response.status === 401
            ? "Sign in to view your scan."
            : "Access to this scan was denied.");
          return;
        }
        if (!response.ok) throw new Error("Scan results are temporarily unavailable.");
        const result = parseScanRead(await response.json(), scanId!);
        if (controller.signal.aborted || current !== generation.current) return;
        setScan(result);
        setError(null);
        if (result.scan.status === "complete" || result.scan.status === "failed") {
          setHistoryKey((value) => value + 1);
        }
        if (result.scan.status === "pending" || result.scan.status === "processing") {
          setWaitedSeconds(Math.max(0, Math.floor((Date.now() - startedMs) / 1000)));
          if (++polls >= MAX_POLLS) {
            setError(WAIT_TIMEOUT_MESSAGE);
            return;
          }
          timer = setTimeout(refresh, POLL_INTERVAL_MS);
        }
      } catch {
        if (controller.signal.aborted || current !== generation.current) return;
        // A transient network/parse failure must not strand an in-flight scan.
        // Keep retries bounded, and preserve the last known result while retrying.
        if (++polls >= MAX_POLLS) {
          setError("Scan results are temporarily unavailable. Select Check again to retry.");
          return;
        }
        setError("Connection interrupted. Retrying scan results automatically.");
        timer = setTimeout(refresh, POLL_INTERVAL_MS);
      }
    }
    void refresh();
    return () => {
      generation.current++;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [scanId, refreshKey, applyAuth]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadHistory() {
      setHistoryBusy(true);
      try {
        const response = await fetch("/api/azure/history", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) {
          if (response.status === 401) { applyAuth("signed_out"); throw new Error("Sign in to see your recent scans."); }
          if (response.status === 403) throw new Error("Access to recent scans was denied.");
          throw new Error("Recent scans are temporarily unavailable.");
        }
        const parsed = parseAzureScanHistory(await response.json());
        if (!controller.signal.aborted) {
          setHistory(parsed);
          setHistoryError(null);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          // Preserve history on transient failures, but clear it if authentication or access is denied.
          const denied = cause instanceof Error && (
            cause.message === "Sign in to see your recent scans." ||
            cause.message === "Access to recent scans was denied."
          );
          if (denied) setHistory(null);
          setHistoryError(denied && cause instanceof Error
            ? cause.message : "Recent scans are temporarily unavailable.");
        }
      } finally {
        if (!controller.signal.aborted) setHistoryBusy(false);
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [historyKey, applyAuth]);

  useEffect(() => {
    let cancelled = false;
    let controller: AbortController | null = null;
    async function check() {
      controller?.abort();
      const mine = new AbortController();
      controller = mine;
      try {
        const response = await fetch("/api/azure/session", {
          credentials: "same-origin",
          cache: "no-store",
          signal: mine.signal,
          headers: { Accept: "application/json" },
        });
        let body: unknown = null;
        try { body = await response.json(); } catch { body = null; }
        if (cancelled || mine.signal.aborted) return;
        const next = nextAuthState(authRef.current, response.status, body);
        if (response.status === 200 && next === "signed_in") {
          const parsed = parseSessionAccount(body);
          if (parsed) setAccount(parsed);
        }
        applyAuth(next);
      } catch {
        // A network failure never signs anyone out.
        if (cancelled || mine.signal.aborted) return;
        applyAuth(nextAuthState(authRef.current, 0, null));
      }
    }
    void check();
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    const timer = window.setInterval(onVisible, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [applyAuth]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setSubmitError(null);
    const normalized = validateSubmittedUrl(input);
    if (!normalized) {
      setSubmitError("Enter a valid public http:// or https:// link (without credentials).");
      return;
    }
    generation.current++;
    setInvestigationTarget(null);
    setScan(null);
    setSubmitError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/azure/scans", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ input_type: "url", raw_input: normalized }),
      });
      if (response.status === 401) {
        setLoginRequired(true);
        applyAuth("signed_out");
        setSubmitError("Sign in to submit a scan.");
        return;
      }
      if (response.status === 403) {
        setSubmitError("Your account cannot submit scans.");
        return;
      }
      if (response.status === 429) {
        const wait = Number(response.headers.get("retry-after"));
        setSubmitError(Number.isFinite(wait) && wait > 0
          ? `You have reached the scan limit for now (checks still in progress count toward it). Try again in about ${wait >= 120 ? Math.ceil(wait / 60) + " minutes" : wait >= 60 ? "a minute" : wait + " seconds"}.`
          : "You have reached the scan limit for now. Try again shortly.");
        return;
      }
      if (!response.ok) throw new Error("Scan submission failed.");
      const id = parseScanCreated(await response.json());
      submittedAt.current[id] = Date.now();
      setInvestigationTarget({ id, rawInput: normalized });
      setHistoryKey((value) => value + 1);
      setLoginRequired(false);
    } catch {
      setSubmitError("Scan submission is temporarily unavailable. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const presentation = scan ? scanPresentation(scan.scan, waitedSeconds) : null;
  const isDangerous = scan?.scan.verdict === "dangerous" && scan.scan.status === "complete";
  const recentScans = history?.scans ?? [];
  const filteredHistory = sortAzureHistory(filterAzureHistory(recentScans, historyQuery, historyFilter), historySort);
  const attentionCount = recentScans.filter((item) => item.status === "complete" &&
    (item.verdict === "dangerous" || item.verdict === "suspicious")).length;
  const activeCount = recentScans.filter((item) =>
    item.status === "pending" || item.status === "processing").length;

  return (
    <div className={isDark ? "dark" : ""}>
      <a href="#security-main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-white">
        Skip to main content
      </a>
      <div className="min-h-screen bg-[#f3f6fa] text-slate-900 transition-colors dark:bg-[#0b1220] dark:text-slate-100">
        <header className="border-b border-slate-200 bg-white dark:border-slate-700 dark:bg-[#111d30]">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-600 text-white" aria-hidden="true"><ShieldCheck size={23} /></span>
              <div>
                <p className="text-base font-bold tracking-tight">CheckBeforeClick</p>
                <p className="text-xs text-slate-600 dark:text-slate-400">Security Center · Azure edition</p>
              </div>
            </div>
            <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-start">
              <div role="group" aria-label="Appearance" className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-600 dark:bg-[#19283c]">
                {([
                  { value: "light", label: "Light", Icon: Sun },
                  { value: "dark", label: "Dark", Icon: Moon },
                  { value: "system", label: "System", Icon: Monitor },
                ] as const).map(({ value, label, Icon }) => (
                  <button key={value} type="button" onClick={() => chooseTheme(value)} aria-pressed={theme === value}
                    className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 ${theme === value ? "bg-white text-blue-700 shadow-sm dark:bg-[#334b6c] dark:text-white" : "text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"}`}>
                    <Icon size={14} aria-hidden="true" />{label}
                  </button>
                ))}
              </div>
              {authState === "checking" && (
              <span aria-hidden="true" className="cbc-skeleton inline-block h-9 w-24" />
              )}
              {authState === "checking" && (
              <noscript>
                <a href="/auth/azure/start" className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold">Sign in</a>
              </noscript>
              )}
              {authState !== "signed_in" && authState !== "checking" && (
              <a href="/auth/azure/start" className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-600 dark:hover:bg-slate-700">
                <LogIn size={15} aria-hidden="true" /> Sign in
              </a>
              )}
              {authState === "signed_in" && <AccountMenu account={account} />}
            </div>
          </div>
        </header>
        <div className="mx-auto flex max-w-[1600px]">
          <aside className="hidden min-h-[calc(100vh-66px)] w-60 shrink-0 border-r border-slate-200 bg-white px-3 py-6 lg:block dark:border-slate-700 dark:bg-[#111d30]">
            <p className="px-3 pb-3 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">Workspace</p>
            <nav aria-label="Security Center" className="space-y-1 text-sm">
              <a href="#overview" aria-current="page" className="flex items-center gap-3 rounded-lg bg-blue-50 px-3 py-2.5 font-semibold text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-500 dark:bg-[#183d65] dark:text-blue-200"><LayoutDashboard size={18} aria-hidden="true" /> Overview</a>
              <a href="#analyze" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-slate-200 dark:hover:bg-[#233650]"><ScanSearch size={18} aria-hidden="true" /> Analyze URL</a>
              <a href="#investigation" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-slate-200 dark:hover:bg-[#233650]"><FileSearch size={18} aria-hidden="true" /> Investigation</a>
              <a href="#history" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-slate-200 dark:hover:bg-[#233650]"><History size={18} aria-hidden="true" /> Scan history</a>
            </nav>
            <div className="mt-10 rounded-lg border border-blue-100 bg-blue-50 p-3 text-xs leading-relaxed text-slate-700 dark:border-[#274668] dark:bg-[#152c45] dark:text-slate-300">
              <ShieldCheck size={18} className="mb-2 text-blue-600 dark:text-blue-300" aria-hidden="true" />
              <strong className="block text-slate-900 dark:text-white">Check before you click</strong>
              A reputation result is one signal, never a guarantee that a link is safe.
            </div>
          </aside>
          <main id="security-main" className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
            <nav aria-label="Mobile navigation" className="mb-5 flex flex-wrap gap-2 text-xs lg:hidden">
              <a href="#overview" className="rounded-md bg-blue-100 px-3 py-2 font-semibold text-blue-800 dark:bg-[#183d65] dark:text-blue-100">Overview</a>
              <a href="#analyze" className="rounded-md border border-slate-300 px-3 py-2 dark:border-slate-600">Analyze</a>
              <a href="#investigation" className="rounded-md border border-slate-300 px-3 py-2 dark:border-slate-600">Investigation</a>
              <a href="#history" className="rounded-md border border-slate-300 px-3 py-2 dark:border-slate-600">History</a>
            </nav>
            {authState === "signed_out" && (
              <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950 dark:border-blue-800 dark:bg-[#12294a] dark:text-blue-50">
                <p>{sessionEnded ? "Your session ended. Sign in again to continue." : "Sign in or create an account to analyze URLs and see your scan history."}</p>
                <a href="/auth/azure/start" className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500">
                  <LogIn size={15} aria-hidden="true" /> Sign in or create account
                </a>
              </div>
            )}
            {authState === "unknown" && (
              <div role="status" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-[#3d2b18] dark:text-amber-100">
                We could not check your sign-in status. Some actions may fail until the connection recovers.
              </div>
            )}
            <div id="overview" className="mb-6">
              <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-blue-700 dark:text-blue-300">Security overview</p>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Link intelligence</h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-300">Analyze a suspicious URL and inspect evidence before deciding what to do next.</p>
            </div>
            <div className="mb-6 grid gap-3 sm:grid-cols-3" aria-label="Current investigation metrics">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-[#142238]">
                <p className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400"><Activity size={15} aria-hidden="true" /> Current scan</p>
                <p className="mt-3 text-lg font-bold capitalize">{scan?.scan.status ?? (scanId ? "Loading" : "Not started")}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-[#142238]">
                <p className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400"><ShieldCheck size={15} aria-hidden="true" /> Current verdict</p>
                <p className="mt-3 text-lg font-bold">{presentation?.label ?? "Awaiting analysis"}</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-[#142238]">
                <p className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400"><FileSearch size={15} aria-hidden="true" /> Evidence items</p>
                <p className="mt-3 text-lg font-bold">{scan ? scan.evidence.length : "—"}</p>
              </div>
            </div>
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.8fr)]">
              <section id="analyze" aria-labelledby="analyze-heading" className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#142238]">
                <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-700">
                  <h2 id="analyze-heading" className="flex items-center gap-2 text-base font-bold"><ScanSearch size={19} className="text-blue-600 dark:text-blue-300" aria-hidden="true" /> Analyze a URL</h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">The scanner checks reputation without opening the submitted website.</p>
                </div>
                <form onSubmit={submit} aria-busy={busy} className="space-y-4 p-5">
                  <label htmlFor="scan-url" className="block text-sm font-semibold">URL to investigate</label>
                  <input id="scan-url" type="url" inputMode="url" autoComplete="url" value={input}
                    onChange={(event) => setInput(event.target.value)}
                    placeholder="https://example.com/path" maxLength={2048} required
                    className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-600 dark:bg-[#0d192b] dark:text-white dark:placeholder:text-slate-500" />
                  <button type="submit" disabled={busy || authState === "signed_out"} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-wait disabled:opacity-60">
                    <ScanSearch size={17} aria-hidden="true" /> {busy ? "Submitting…" : "Analyze URL"}
                  </button>
                  {submitError && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-[#3d2b18] dark:text-amber-100">
                    {submitError} {loginRequired && <a className="font-semibold underline" href="/auth/azure/start">Sign in with Microsoft</a>}
                  </div>}
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">Do not open a suspicious link to test it. An unknown verdict is not a safety clearance.</p>
                </form>
              </section>
              <section id="investigation" aria-labelledby="investigation-heading" aria-live="polite" className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#142238]">
                <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
                  <h2 id="investigation-heading" className="flex items-center gap-2 text-base font-bold"><FileSearch size={19} className="text-blue-600 dark:text-blue-300" aria-hidden="true" /> Investigation</h2>
                  {scanId && <button type="button" onClick={() => { setRefreshKey((value) => value + 1); }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-blue-300 dark:hover:bg-[#203752]">
                    <RefreshCw size={14} aria-hidden="true" /> Check again
                  </button>}
                </div>
                <div className="p-5">
                  {error && <div role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-[#3d2b18] dark:text-amber-100">
                    {error} {loginRequired && <a className="font-semibold underline" href="/auth/azure/start">Sign in with Microsoft</a>}
                  </div>}
                  {!scanId ? (
                    <div className="flex min-h-44 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center dark:border-slate-600 dark:bg-[#0d192b]">
                      <ScanSearch size={30} className="text-slate-400" aria-hidden="true" />
                      <p className="text-sm font-semibold">Ready for your first investigation</p>
                      <p className="max-w-xs text-xs text-slate-600 dark:text-slate-400">Submit a URL to see its status, risk explanation and available evidence here.</p>
                    </div>
                  ) : (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">Submitted URL</p>
                      <p className="mt-1 break-all text-sm font-medium">{scan?.scan.raw_input ?? investigationTarget?.rawInput}</p>
                      {scan && error && <p className="mt-3 text-sm text-amber-900 dark:text-amber-200">Last retrieved result — it may be out of date. Check again to confirm the current status.</p>}
                      {presentation ? (
                        <div className={`mt-4 rounded-lg border p-4 ${isDangerous ? "border-rose-300 bg-rose-50 dark:border-rose-700 dark:bg-[#3d202c]" : "border-blue-200 bg-blue-50 dark:border-[#35587c] dark:bg-[#152c45]"}`}>
                          <p className={`text-lg font-bold ${isDangerous ? "text-rose-800 dark:text-rose-200" : "text-slate-900 dark:text-white"}`}>{presentation.label}</p>
                          <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">{presentation.description}</p>
                        </div>
                      ) : error ? <p role="status" className="mt-4 text-sm text-slate-700 dark:text-slate-200">Current scan status unavailable. No safety assessment is available here. Check again to retry.</p>
                        : <div role="status" className="mt-4 space-y-3"><span className="sr-only">Loading scan status…</span><div aria-hidden="true" className="cbc-skeleton h-16 w-full" /><div aria-hidden="true" className="cbc-skeleton h-4 w-2/3" /></div>}
                      {scan?.scan.status === "complete" && scan.scan.ai_explanation && (
                        <div className="mt-4 rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-700">
                          <h3 className="font-semibold">Analysis explanation</h3>
                          <p className="mt-2 whitespace-pre-wrap break-words text-slate-700 dark:text-slate-200">{scan.scan.ai_explanation}</p>
                        </div>
                      )}
                      {scan?.scan.status === "complete" && scan.scan.recommended_action && (
                        <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm dark:border-[#35587c] dark:bg-[#152c45]">
                          <h3 className="font-semibold">Recommended action</h3>
                          <p className="mt-2 whitespace-pre-wrap break-words">{scan.scan.recommended_action}</p>
                        </div>
                      )}
                      {scan && scan.evidence.length > 0 && (
                        <div className="mt-5 space-y-3">
                          <h3 className="text-sm font-bold">Evidence ({scan.evidence.length})</h3>
                          {scan.evidence.map((item, index) => (
                            <div key={index} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
                              <p className="font-semibold">{item.title}</p>
                              <p className="mt-1 whitespace-pre-wrap break-words text-slate-600 dark:text-slate-300">{item.detail ?? "No additional details."}</p>
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="mt-5 break-all text-[11px] text-slate-600 dark:text-slate-400">Scan ID: {scanId}</p>
                    </div>
                  )}
                </div>
              </section>
            </div>

            <section id="history" aria-labelledby="history-heading" className="mt-6 rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-[#142238]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
                <div>
                  <h2 id="history-heading" className="flex items-center gap-2 text-base font-bold"><History size={19} className="text-blue-600 dark:text-blue-300" aria-hidden="true" /> Recent scan history</h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Most recent 50 URL scans in your workspace. Counts are not all-time totals.</p>
                </div>
                <button type="button" onClick={() => setHistoryKey((value) => value + 1)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-600 dark:hover:bg-slate-700">
                  <RefreshCw size={14} aria-hidden="true" /> Refresh
                </button>
              </div>
              <div className="grid gap-3 px-5 py-4 sm:grid-cols-3" aria-label="Recent history summary">
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-[#0d192b]"><p className="text-xs text-slate-600 dark:text-slate-400">Recent scans</p><p className="mt-1 text-xl font-bold">{history ? recentScans.length : "—"}</p></div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-[#0d192b]"><p className="text-xs text-slate-600 dark:text-slate-400">Needs attention</p><p className="mt-1 text-xl font-bold">{history ? attentionCount : "—"}</p></div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-[#0d192b]"><p className="text-xs text-slate-600 dark:text-slate-400">In progress</p><p className="mt-1 text-xl font-bold">{history ? activeCount : "—"}</p></div>
              </div>
              <div className="flex flex-wrap items-end gap-3 px-5 pb-4">
                <div className="min-w-[180px] flex-1">
                  <label htmlFor="history-search" className="mb-1 block text-xs font-semibold">Search recent scans</label>
                  <div className="relative">
                    <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 text-slate-600" />
                    <input id="history-search" type="search" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)}
                      placeholder="URL or scan ID" className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-600 dark:bg-[#0d192b]" />
                  </div>
                </div>
                <div>
                  <label htmlFor="history-filter" className="mb-1 block text-xs font-semibold">Status / risk</label>
                  <select id="history-filter" value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value as AzureHistoryFilter)}
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-600 dark:bg-[#0d192b]">
                    <option value="all">All recent</option><option value="attention">Needs attention</option>
                    <option value="dangerous">Dangerous</option><option value="suspicious">Suspicious</option>
                    <option value="active">In progress</option><option value="complete">Completed</option>
                  </select>
                </div>
                <div className="lg:hidden">
                  <label htmlFor="history-sort" className="mb-1 block text-xs font-semibold">Sort by</label>
                  <select id="history-sort" value={historySort} onChange={(event) => setHistorySort(event.target.value as "newest" | "oldest" | "severity")}
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-600 dark:bg-[#0d192b]">
                    <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="severity">Severity</option>
                  </select>
                </div>
              </div>
              {historyError && <p role="alert" className="mx-5 mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-[#3d2b18] dark:text-amber-100">{historyError}</p>}
              {historyBusy ? <div role="status" className="space-y-3 px-5 pb-5"><span className="sr-only">Loading recent scans…</span>{[0, 1, 2].map(i => <div key={i} aria-hidden="true" className="cbc-skeleton h-12 w-full" />)}</div>
                : history && recentScans.length === 0 ? <p className="px-5 pb-5 text-sm text-slate-600 dark:text-slate-300">No scans yet. Analyze your first URL above.</p>
                : history && filteredHistory.length === 0 ? <p className="px-5 pb-5 text-sm text-slate-600 dark:text-slate-300">No recent scans match your filters.</p>
                : history && <div className="lg:overflow-x-auto">
                  <table className="block w-full text-left text-sm lg:table lg:min-w-[650px] lg:border-collapse">
                    <thead className="hidden bg-slate-50 text-xs lg:table-header-group text-slate-600 dark:bg-[#0d192b] dark:text-slate-300">
                      <tr><th scope="col" className="px-5 py-3 font-semibold">URL</th><th scope="col" className="px-3 py-3 font-semibold">Status</th>
                        <th scope="col" className="px-3 py-3 font-semibold">Risk</th>
                        <th scope="col" className="px-3 py-3 font-semibold">
                          <button type="button" onClick={() => setHistorySort((value) => value === "newest" ? "oldest" : value === "oldest" ? "severity" : "newest")}
                            aria-label={historySort === "newest" ? "Sort oldest first" : historySort === "oldest" ? "Sort by severity" : "Sort newest first"}
                            className="rounded underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-blue-500">{historySort === "severity" ? "Severity ↓" : "Submitted " + (historySort === "newest" ? "↓" : "↑")}</button>
                        </th><th scope="col" className="px-5 py-3 font-semibold">Details</th></tr>
                    </thead>
                    <tbody className="block lg:table-row-group">
                      {filteredHistory.map((item) => (
                        <tr key={item.id} className={"block border-t border-slate-200 px-4 py-3 lg:table-row lg:p-0 dark:border-slate-700 " + (scanId === item.id ? "bg-blue-50 dark:bg-[#183d65]" : "")}>
                          <td className="block break-all px-0 py-1 font-medium lg:table-cell lg:max-w-[350px] lg:truncate lg:break-normal lg:px-5 lg:py-3 lg:font-normal" title={item.raw_input}>{item.raw_input}</td>
                          <td className="block px-0 py-1 capitalize lg:table-cell lg:px-3 lg:py-3"><span className="mr-2 text-xs font-semibold text-slate-600 lg:hidden dark:text-slate-300">Status</span>{item.status}</td>
                          <td className="block px-0 py-1 lg:table-cell lg:px-3 lg:py-3"><span className="mr-2 text-xs font-semibold text-slate-600 lg:hidden dark:text-slate-300">Risk</span><span className={item.verdict === "dangerous" && item.status === "complete" ? "font-semibold text-rose-700 dark:text-rose-300" : item.verdict === "suspicious" && item.status === "complete" ? "font-semibold text-amber-700 dark:text-amber-300" : ""}>{historyRiskLabel(item)}</span></td>
                          <td className="block px-0 py-1 text-xs lg:table-cell lg:whitespace-nowrap lg:px-3 lg:py-3"><span className="mr-2 text-xs font-semibold text-slate-600 lg:hidden dark:text-slate-300">Submitted</span>{new Date(item.created_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                          <td className="block px-0 py-1 lg:table-cell lg:px-5 lg:py-3"><button type="button" onClick={() => { submittedAt.current[item.id] ??= Date.parse(item.created_at); setInvestigationTarget({ id: item.id, rawInput: item.raw_input }); setScan(null); setError(null); setRefreshKey((value) => value + 1); document.getElementById("investigation")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); }}
                            aria-label={"Inspect scan " + item.id}
                            className="rounded-md px-2 py-1 font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-blue-300 dark:hover:bg-[#203752]">Inspect</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>}
              {history?.has_more && <p className="border-t border-slate-200 px-5 py-3 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400">Showing the latest 50 scans. Older scans are not included in this view.</p>}
            </section>
            <p className="mt-6 text-xs text-slate-600 dark:text-slate-400">Current investigation metrics describe only the selected scan. Recent history and its counts cover at most 50 URL scans, not your entire organization history.</p>
          </main>
        </div>
        <AzureFooter />
      </div>
    </div>
  );
}
