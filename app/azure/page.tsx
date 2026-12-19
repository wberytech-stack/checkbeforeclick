"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FileSearch, History, LayoutDashboard, LogIn, Monitor, Moon, RefreshCw, ScanSearch, Search, Sun } from "lucide-react";
import { AzureFooter } from "./AzureFooter";
import { AccountMenu } from "./AccountMenu";
import { BrandLockup } from "./BrandMark";
import { VERDICT_TONE, VerdictChip, VerdictIcon } from "./VerdictUi";
import { linkBreakdown, type AzureLinkBreakdown } from "../../src/client/azureLinkBreakdown";
import { verdictKind, formatElapsed } from "../../src/client/azureVerdictUi";
import { PENDING_CHECK_KEY, readPendingCheckHash, readPendingCheckStored } from "../../src/client/azurePendingCheck";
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

type HistoryRange = "any" | "24h" | "7d" | "30d";
const RANGE_MS: Record<HistoryRange, number> = { any: 0, "24h": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000 };
const FILTER_CHIPS: ReadonlyArray<{ value: AzureHistoryFilter; label: string }> = [
  { value: "all", label: "All" }, { value: "attention", label: "Needs attention" }, { value: "dangerous", label: "Dangerous" },
  { value: "suspicious", label: "Suspicious" }, { value: "active", label: "In progress" }, { value: "complete", label: "Completed" },
];

/** Link text with the full host name emphasised and the path muted (Gate 020P). No owner is inferred. */
function LinkText({ raw, breakdown }: { raw: string; breakdown: AzureLinkBreakdown | null }) {
  if (!breakdown) return <span className="text-az-tx">{raw}</span>;
  return (
    <span className="text-az-mu">
      <span className="text-az-tx">{breakdown.host}</span>{breakdown.path !== "/" && breakdown.path}
    </span>
  );
}

const POLL_INTERVAL_MS = 2500;
const MAX_POLLS = 72;

export default function AzureScanPage() {
  const [input, setInput] = useState("");
  // Gate 021B (PR #91): keep the selected URL with its scan ID. The editable form and refreshed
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
  const [historyRange, setHistoryRange] = useState<HistoryRange>("any");
  const [navCollapsed, setNavCollapsed] = useState(false);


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

  // Gate 020P: a link typed on the landing page arrives in the URL fragment (never sent to the server) and is kept
  // for this tab across the sign-in round trip. It only pre-fills the form; the person still starts the check.
  useEffect(() => {
    let pending: string | null = null;
    try {
      pending = readPendingCheckHash(window.location.hash);
      if (pending) {
        window.sessionStorage.setItem(PENDING_CHECK_KEY, pending);
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      } else {
        pending = readPendingCheckStored(window.sessionStorage.getItem(PENDING_CHECK_KEY));
      }
    } catch { /* storage blocked: the fragment value alone still pre-fills */ }
    const value = pending;
    if (value) setInput((current) => current || value);
  }, []);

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
      try { window.sessionStorage.removeItem(PENDING_CHECK_KEY); } catch { /* storage blocked */ }
    } catch {
      setSubmitError("Scan submission is temporarily unavailable. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const presentation = scan ? scanPresentation(scan.scan, waitedSeconds) : null;
  const kind = scan ? verdictKind(scan.scan.status, scan.scan.verdict) : null;
  const tone = kind ? VERDICT_TONE[kind] : null;
  const recentScans = history?.scans ?? [];
  const investigatedUrl = scan?.scan.raw_input ?? investigationTarget?.rawInput ?? "";
  const breakdown = scanId ? linkBreakdown(investigatedUrl) : null;
  const rangeStart = historyRange === "any" ? 0 : Date.now() - RANGE_MS[historyRange];
  const filteredHistory = sortAzureHistory(filterAzureHistory(recentScans, historyQuery, historyFilter)
    .filter((item) => Date.parse(item.created_at) >= rangeStart), historySort);
  const attentionCount = recentScans.filter((item) => item.status === "complete" &&
    (item.verdict === "dangerous" || item.verdict === "suspicious")).length;
  const activeCount = recentScans.filter((item) =>
    item.status === "pending" || item.status === "processing").length;
  const unconfirmedCount = recentScans.filter((item) => verdictKind(item.status, item.verdict) === "unconfirmed").length;
  const queued = scan?.scan.status === "pending";

  const navItems = [
    { href: "#overview", label: "Overview", Icon: LayoutDashboard, current: true },
    { href: "#analyze", label: "Analyze URL", Icon: ScanSearch, current: false },
    { href: "#investigation", label: "Investigation", Icon: FileSearch, current: false },
    { href: "#history", label: "Scan history", Icon: History, current: false },
  ] as const;
  const card = "rounded-2xl border border-az-ln bg-az-bg2";
  const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-az-ac";
  const notice = "rounded-xl border border-az-ln bg-az-ct-bg p-3 text-sm text-az-tx";

  return (
    <div className={isDark ? "dark" : ""}>
      <a href="#security-main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-az-ac focus:px-4 focus:py-2 focus:text-az-on-ac">
        Skip to main content
      </a>
      <div className="min-h-screen bg-az-bg font-sans text-az-tx">
        <header className="az-gold-rule border-b border-az-ln bg-az-bg2">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <a href="/azure/welcome" aria-label="CheckBeforeClick home" className={`rounded-lg ${focus}`}>
              <BrandLockup caption="Security Center" />
            </a>
            <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-start">
              <div role="group" aria-label="Appearance" className="flex items-center rounded-lg border border-az-ln bg-az-sf p-0.5">
                {([
                  { value: "light", label: "Light", Icon: Sun },
                  { value: "dark", label: "Dark", Icon: Moon },
                  { value: "system", label: "System", Icon: Monitor },
                ] as const).map(({ value, label, Icon }) => (
                  <button key={value} type="button" onClick={() => chooseTheme(value)} aria-pressed={theme === value}
                    className={`flex min-h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors ${focus} ${theme === value ? "bg-az-ac-soft text-az-ac-tx" : "text-az-mu hover:text-az-tx"}`}>
                    <Icon size={14} aria-hidden="true" />{label}
                  </button>
                ))}
              </div>
              {authState === "checking" && (
              <span aria-hidden="true" className="cbc-skeleton inline-block h-9 w-24" />
              )}
              {authState === "checking" && (
              <noscript>
                <a href="/auth/azure/start" className="inline-flex items-center gap-1.5 rounded-md border border-az-ln-strong px-3 py-2 text-xs font-semibold">Sign in</a>
              </noscript>
              )}
              {authState !== "signed_in" && authState !== "checking" && (
              <a href="/auth/azure/start" className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-az-ln-strong px-3 text-xs font-semibold hover:bg-az-rs ${focus}`}>
                <LogIn size={15} aria-hidden="true" /> Sign in
              </a>
              )}
              {authState === "signed_in" && <AccountMenu account={account} />}
            </div>
          </div>
        </header>
        <div className="mx-auto flex max-w-[1600px]">
          <aside className={`hidden min-h-[calc(100vh-66px)] shrink-0 flex-col border-r border-az-ln bg-az-bg2 px-3 py-6 transition-[width] lg:flex ${navCollapsed ? "w-[76px]" : "w-60"}`}>
            <nav aria-label="Security Center" className="space-y-1 text-sm">
              {navItems.map(({ href, label, Icon, current }) => (
                <a key={href} href={href} aria-current={current ? "page" : undefined} title={navCollapsed ? label : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ${focus} ${current ? "bg-az-ac-soft font-semibold text-az-tx" : "text-az-mu hover:bg-az-rs hover:text-az-tx"}`}>
                  <Icon size={18} aria-hidden="true" className={current ? "text-az-ac-tx" : "text-az-br/70"} />
                  <span className={navCollapsed ? "sr-only" : ""}>{label}</span>
                </a>
              ))}
            </nav>
            {!navCollapsed && (
              <p className="mt-10 rounded-xl border border-az-ln p-3 text-xs leading-relaxed text-az-mu">
                <strong className="mb-1 block font-semibold text-az-tx">Check before you click</strong>
                A reputation result is one signal, never a guarantee that a link is safe.
              </p>
            )}
            <button type="button" onClick={() => setNavCollapsed((value) => !value)} aria-expanded={!navCollapsed}
              aria-label={navCollapsed ? "Expand navigation" : "Collapse navigation"}
              className={`mt-auto flex min-h-10 items-center gap-2 rounded-lg px-3 text-xs font-medium text-az-mu hover:bg-az-rs hover:text-az-tx ${focus}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={navCollapsed ? "rotate-180" : ""}><path d="m15 18-6-6 6-6" /></svg>
              {!navCollapsed && "Collapse"}
            </button>
          </aside>
          <main id="security-main" className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <nav aria-label="Mobile navigation" className="mb-5 flex flex-wrap gap-2 text-xs lg:hidden">
              <a href="#overview" className={`rounded-lg bg-az-ac-soft px-3 py-2 font-semibold ${focus}`}>Overview</a>
              <a href="#analyze" className={`rounded-lg border border-az-ln px-3 py-2 text-az-mu ${focus}`}>Analyze</a>
              <a href="#investigation" className={`rounded-lg border border-az-ln px-3 py-2 text-az-mu ${focus}`}>Investigation</a>
              <a href="#history" className={`rounded-lg border border-az-ln px-3 py-2 text-az-mu ${focus}`}>History</a>
            </nav>
            {authState === "signed_out" && (
              <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-az-ln bg-az-ac-soft p-4 text-sm">
                <p>{sessionEnded ? "Your session ended. Sign in again to continue." : "Sign in or create an account to analyze URLs and see your scan history."}</p>
                <a href="/auth/azure/start" className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-az-ac px-4 text-xs font-semibold text-az-on-ac hover:bg-az-ac-hover ${focus}`}>
                  <LogIn size={15} aria-hidden="true" /> Sign in or create account
                </a>
              </div>
            )}
            {authState === "unknown" && (
              <div role="status" className={`mb-6 ${notice}`}>
                We could not check your sign-in status. Some actions may fail until the connection recovers.
              </div>
            )}
            <div id="overview" className="mb-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-br">Link intelligence</p>
              <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-[-0.01em] sm:text-4xl">Check a link</h1>
            </div>

            <section id="analyze" aria-labelledby="analyze-heading" className="mb-6">
              <h2 id="analyze-heading" className="sr-only">Analyze a URL</h2>
              <form onSubmit={submit} aria-busy={busy} className="flex flex-col gap-2.5">
                <label htmlFor="scan-url" className="text-sm font-semibold">URL to investigate</label>
                <div className="az-shadow flex flex-wrap items-center gap-2 rounded-2xl border border-az-ln-strong bg-az-sf p-2">
                  <ScanSearch size={20} aria-hidden="true" className="ml-2 shrink-0 text-az-br" />
                  <input id="scan-url" type="url" inputMode="url" autoComplete="url" value={input}
                    onChange={(event) => setInput(event.target.value)}
                    placeholder="Paste a link, for example https://…" maxLength={2048} required
                    className={`min-h-12 min-w-0 flex-[1_1_14rem] rounded-xl bg-transparent px-2 font-mono text-[15px] text-az-tx placeholder:text-az-mu ${focus}`} />
                  <button type="submit" disabled={busy || authState === "signed_out"} className={`inline-flex min-h-12 flex-none items-center gap-2 rounded-xl bg-az-ac px-6 text-sm font-semibold text-az-on-ac hover:bg-az-ac-hover disabled:cursor-not-allowed disabled:bg-az-rs disabled:text-az-mu ${focus}`}>
                    {busy ? "Submitting…" : "Analyze URL"}
                  </button>
                </div>
                {submitError && <div role="alert" className={notice}>
                  {submitError} {loginRequired && <a className="font-semibold underline" href="/auth/azure/start">Sign in with Microsoft</a>}
                </div>}
                <p className="text-xs leading-relaxed text-az-mu">We read the link text and check its reputation. The site is never opened. Don&rsquo;t open a suspicious link to test it, and an unknown verdict is not a safety clearance.</p>
              </form>
            </section>

            <div className="mb-2 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Recent history summary">
              {[
                { label: "Recent scans", value: recentScans.length, cls: "" },
                { label: "Needs attention", value: attentionCount, cls: attentionCount ? "text-az-dg" : "" },
                { label: "In progress", value: activeCount, cls: activeCount ? "text-az-cy" : "" },
                { label: "Not confirmed", value: unconfirmedCount, cls: "" },
              ].map((metric) => (
                <div key={metric.label} className={`${card} p-4`}>
                  <p className="text-xs text-az-mu">{metric.label}</p>
                  <p className={`mt-1.5 text-2xl font-semibold tracking-tight ${metric.cls}`}>{history ? metric.value : "—"}</p>
                </div>
              ))}
            </div>
            <p className="mb-6 text-xs text-az-mu">Counts cover at most your 50 most recent scans, not your entire organization history.</p>

            <section id="investigation" aria-labelledby="investigation-heading" aria-live="polite" className={`${card} overflow-hidden`}>
              <div className="flex items-center justify-between gap-3 border-b border-az-ln px-5 py-4">
                <h2 id="investigation-heading" className="flex items-center gap-2 text-base font-semibold"><FileSearch size={18} className="text-az-ac-tx" aria-hidden="true" /> Investigation</h2>
                {scanId && <button type="button" onClick={() => { setRefreshKey((value) => value + 1); }}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-az-ln px-3 text-xs font-semibold hover:bg-az-rs ${focus}`}>
                  <RefreshCw size={14} aria-hidden="true" /> Check again
                </button>}
              </div>
              {error && <div role="alert" className={`m-5 ${notice}`}>
                {error} {loginRequired && <a className="font-semibold underline" href="/auth/azure/start">Sign in with Microsoft</a>}
              </div>}
              {scanId && (
                <div className="border-b border-az-ln px-5 py-3 sm:px-7">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-mu">Submitted URL</p>
                  <p data-investigation-target="" className="mt-1 break-all font-mono text-[13px] text-az-tx">{investigatedUrl}</p>
                  {scan && error && <p className="mt-2 text-sm font-medium text-az-ct">Last retrieved result — it may be out of date. Check again to confirm the current status.</p>}
                </div>
              )}
              {!scanId ? (
                <div className="m-5 flex min-h-44 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-az-ln-strong p-6 text-center">
                  <ScanSearch size={30} className="text-az-mu" aria-hidden="true" />
                  <p className="text-sm font-semibold">Ready for your first investigation</p>
                  <p className="max-w-xs text-xs text-az-mu">Submit a URL to see its status, risk explanation and available evidence here.</p>
                </div>
              ) : (!presentation || !kind || !tone) && error ? (
                <p role="status" className="p-5 text-sm">Current scan status unavailable. No safety assessment is available here. Check again to retry.</p>
              ) : !presentation || !kind || !tone ? (
                <div role="status" className="space-y-3 p-5"><span className="sr-only">Loading scan status…</span><div aria-hidden="true" className="cbc-skeleton h-20 w-full" /><div aria-hidden="true" className="cbc-skeleton h-4 w-2/3" /></div>
              ) : kind === "checking" ? (
                <div>
                  <div className="h-[3px] overflow-hidden bg-az-rs" aria-hidden="true"><div className="az-sweep h-full w-[30%] bg-az-cy" /></div>
                  <div className="flex flex-col gap-5 p-5 sm:p-6">
                    <div className="flex flex-wrap items-baseline justify-between gap-3">
                      <p className={`text-2xl font-semibold ${tone.text}`}>{presentation.label}</p>
                      <p className="font-mono text-sm text-az-mu"><span className="sr-only">Time waited: </span>{formatElapsed(waitedSeconds)} elapsed</p>
                    </div>
                    <ol className="flex max-w-xl flex-col gap-3.5 text-sm" aria-label="Scan progress">
                      {[
                        { label: "Submitted", state: "done" },
                        { label: "Queued", state: queued ? "current" : "done" },
                        { label: "Checking reputation", state: queued ? "next" : "current" },
                        { label: "Result", state: "next" },
                      ].map((step) => (
                        <li key={step.label} className={`flex items-center gap-3 ${step.state === "current" ? "font-semibold" : step.state === "next" ? "text-az-mu" : ""}`}>
                          {step.state === "done" ? (
                            <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-az-ac-soft text-az-ac-tx" aria-hidden="true">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10" /></svg>
                            </span>
                          ) : step.state === "current" ? (
                            <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 border-az-cy" aria-hidden="true"><span className="az-pulse h-2 w-2 rounded-full bg-az-cy" /></span>
                          ) : <span className="h-[22px] w-[22px] rounded-full border border-dashed border-az-ln-strong" aria-hidden="true" />}
                          {step.label}
                          <span className="sr-only">{step.state === "done" ? " (done)" : step.state === "current" ? " (in progress)" : " (not started)"}</span>
                        </li>
                      ))}
                    </ol>
                    <p className="rounded-xl bg-az-rs px-4 py-3 text-sm leading-relaxed">{presentation.description}</p>
                  </div>
                </div>
              ) : (
                <div>
                  <div className={`flex flex-wrap items-center gap-4 px-5 py-6 sm:px-7 ${tone.soft}`}>
                    <span className={tone.text}><VerdictIcon kind={kind} size={52} strokeWidth={1.8} /></span>
                    <div className="min-w-0 flex-[1_1_16rem]">
                      <p className={`text-[1.75rem] font-bold leading-tight tracking-tight sm:text-4xl ${tone.text}`}>{presentation.label}</p>
                      <p className="mt-1.5 text-[15px] leading-relaxed">{presentation.description}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-az-ln px-5 py-3 text-xs text-az-mu sm:px-7">
                    <span className="capitalize">{scan!.scan.status}</span>
                    <span>{scan!.evidence.length} evidence {scan!.evidence.length === 1 ? "item" : "items"}</span>
                  </div>
                  <div className="grid xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
                    <div className="flex flex-col gap-6 border-az-ln p-5 sm:p-7 xl:border-r">
                      {scan!.scan.status === "complete" && scan!.scan.ai_explanation && (
                        <div>
                          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-mu">Analysis explanation</h3>
                          <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed">{scan!.scan.ai_explanation}</p>
                        </div>
                      )}
                      {scan!.scan.status === "complete" && scan!.scan.recommended_action && (
                        <div>
                          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-mu">Recommended action</h3>
                          <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-relaxed">{scan!.scan.recommended_action}</p>
                        </div>
                      )}
                      <div>
                        <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-mu">Evidence ({scan!.evidence.length})</h3>
                        {scan!.evidence.length === 0 ? (
                          <p className="mt-2 text-sm text-az-mu">No evidence items were returned for this scan. That is not proof the link is safe.</p>
                        ) : (
                          <ul className="mt-3 flex flex-col gap-2">
                            {scan!.evidence.map((item, index) => (
                              <li key={index} className="rounded-xl bg-az-rs p-3.5 text-sm">
                                <p className="font-semibold">{item.title}</p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-az-mu">{item.detail ?? "No additional details."}</p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col gap-4 border-t border-az-ln p-5 sm:p-7 xl:border-t-0">
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-mu">Link breakdown</h3>
                      {breakdown ? (
                        <>
                          <dl className="text-sm">
                            <div className="flex flex-col gap-1 border-b border-az-ln py-3"><dt className="text-az-mu">Host name</dt><dd className="break-all font-mono font-medium">{breakdown.host}</dd></div>
                            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-b border-az-ln py-3"><dt className="text-az-mu">Connection</dt><dd className="font-mono">{breakdown.scheme}</dd></div>
                            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-3"><dt className="text-az-mu">Path</dt><dd className="break-all font-mono">{breakdown.path}</dd></div>
                            {breakdown.queryKeys.length > 0 && <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-t border-az-ln py-3"><dt className="text-az-mu">Query names</dt><dd className="break-all font-mono">{breakdown.queryKeys.join(", ")}</dd></div>}
                          </dl>
                          {breakdown.international && <p className="rounded-xl bg-az-ct-bg px-4 py-3 text-sm leading-relaxed">The host contains an international name (shown as xn--…). Such names can imitate familiar letters.</p>}
                          <p className="text-xs leading-relaxed text-az-mu">Read from the link text in your browser; the site was not opened. A familiar name inside a host name does not show who runs the site. &ldquo;https&rdquo; means the connection is encrypted, not that the site is trustworthy.</p>
                        </>
                      ) : <p className="text-sm text-az-mu">This link&rsquo;s text could not be broken down.</p>}
                      <p className="mt-auto rounded-xl border border-az-ln px-4 py-3 text-xs leading-relaxed text-az-mu">A reputation result is one signal. No match is not proof that a link is safe, and new scam sites may not be listed yet.</p>
                    </div>
                  </div>
                  <p className="break-all border-t border-az-ln px-5 py-3 font-mono text-[11px] text-az-mu sm:px-7">Scan ID: {scanId}</p>
                </div>
              )}
            </section>

            <section id="history" aria-labelledby="history-heading" className={`mt-6 ${card} overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-az-ln px-5 py-4">
                <div>
                  <h2 id="history-heading" className="flex items-center gap-2 text-base font-semibold"><History size={18} className="text-az-ac-tx" aria-hidden="true" /> Recent scan history</h2>
                  <p className="mt-1 text-xs text-az-mu">Most recent 50 URL scans in your workspace. Counts are not all-time totals.</p>
                </div>
                <button type="button" onClick={() => setHistoryKey((value) => value + 1)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-az-ln px-3 text-xs font-semibold hover:bg-az-rs ${focus}`}>
                  <RefreshCw size={14} aria-hidden="true" /> Refresh
                </button>
              </div>
              <div className="flex flex-col gap-3 border-b border-az-ln px-5 py-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[180px] flex-1">
                    <label htmlFor="history-search" className="mb-1 block text-xs font-semibold">Search recent scans</label>
                    <div className="relative">
                      <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 text-az-mu" />
                      <input id="history-search" type="search" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)}
                        placeholder="URL or scan ID" className={`min-h-9 w-full rounded-lg border border-az-ln bg-az-sf py-2 pl-9 pr-3 text-sm placeholder:text-az-mu ${focus}`} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="history-range" className="mb-1 block text-xs font-semibold">Date</label>
                    <select id="history-range" value={historyRange} onChange={(event) => setHistoryRange(event.target.value as HistoryRange)}
                      className={`min-h-9 rounded-lg border border-az-ln bg-az-sf px-3 py-2 text-sm ${focus}`}>
                      <option value="any">Any time</option><option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option>
                    </select>
                  </div>
                  <div className="lg:hidden">
                    <label htmlFor="history-sort" className="mb-1 block text-xs font-semibold">Sort by</label>
                    <select id="history-sort" value={historySort} onChange={(event) => setHistorySort(event.target.value as "newest" | "oldest" | "severity")}
                      className={`min-h-9 rounded-lg border border-az-ln bg-az-sf px-3 py-2 text-sm ${focus}`}>
                      <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="severity">Severity</option>
                    </select>
                  </div>
                </div>
                <div role="group" aria-label="Status / risk" className="flex flex-wrap gap-1.5">
                  {FILTER_CHIPS.map((chip) => (
                    <button key={chip.value} type="button" aria-pressed={historyFilter === chip.value} onClick={() => setHistoryFilter(chip.value)}
                      className={`min-h-8 rounded-full border px-3 text-xs font-semibold ${focus} ${historyFilter === chip.value ? "border-az-ac-tx bg-az-ac-soft text-az-tx" : "border-az-ln text-az-mu hover:text-az-tx"}`}>
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
              {historyError && <p role="alert" className={`mx-5 mt-4 ${notice}`}>{historyError}</p>}
              {historyBusy ? <div role="status" className="space-y-3 p-5"><span className="sr-only">Loading recent scans…</span>{[0, 1, 2].map(i => <div key={i} aria-hidden="true" className="cbc-skeleton h-12 w-full" />)}</div>
                : history && recentScans.length === 0 ? <p className="p-5 text-sm text-az-mu">No scans yet. Analyze your first URL above.</p>
                : history && filteredHistory.length === 0 ? <p className="p-5 text-sm text-az-mu">No recent scans match your filters.</p>
                : history && <div className="lg:overflow-x-auto">
                  <table className="block w-full text-left text-sm lg:table lg:min-w-[650px] lg:border-collapse">
                    <thead className="hidden text-[11px] uppercase tracking-[0.08em] text-az-mu lg:table-header-group">
                      <tr><th scope="col" className="px-5 py-3 font-semibold">URL</th>
                        <th scope="col" className="px-3 py-3 font-semibold">Risk</th>
                        <th scope="col" className="px-3 py-3 font-semibold">
                          <button type="button" onClick={() => setHistorySort((value) => value === "newest" ? "oldest" : value === "oldest" ? "severity" : "newest")}
                            aria-label={historySort === "newest" ? "Sort oldest first" : historySort === "oldest" ? "Sort by severity" : "Sort newest first"}
                            className={`rounded uppercase underline-offset-2 hover:underline ${focus}`}>{historySort === "severity" ? "Severity ↓" : "Submitted " + (historySort === "newest" ? "↓" : "↑")}</button>
                        </th><th scope="col" className="px-5 py-3 font-semibold">Details</th></tr>
                    </thead>
                    <tbody className="block lg:table-row-group">
                      {filteredHistory.map((item) => (
                        <tr key={item.id} className={"block border-t border-az-ln px-5 py-3 lg:table-row lg:p-0 " + (scanId === item.id ? "bg-az-ac-soft" : "")}>
                          <td className="block break-all px-0 py-1 font-mono text-[13px] lg:table-cell lg:max-w-[420px] lg:truncate lg:break-normal lg:px-5 lg:py-3.5" title={item.raw_input}><LinkText raw={item.raw_input} breakdown={linkBreakdown(item.raw_input)} /></td>
                          <td className="block px-0 py-1 lg:table-cell lg:px-3 lg:py-3.5"><span className="sr-only">Risk: </span><VerdictChip kind={verdictKind(item.status, item.verdict)} label={historyRiskLabel(item)} /></td>
                          <td className="block px-0 py-1 text-xs text-az-mu lg:table-cell lg:whitespace-nowrap lg:px-3 lg:py-3.5"><span className="sr-only">Submitted: </span>{new Date(item.created_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                          <td className="block px-0 py-1 lg:table-cell lg:px-5 lg:py-3.5"><button type="button" onClick={() => { submittedAt.current[item.id] ??= Date.parse(item.created_at); setInvestigationTarget({ id: item.id, rawInput: item.raw_input }); setScan(null); setError(null); setRefreshKey((value) => value + 1); document.getElementById("investigation")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); }}
                            aria-label={"Inspect scan " + item.id}
                            className={`-mx-2 min-h-9 rounded-lg px-2 font-semibold text-az-ac-tx hover:bg-az-ac-soft ${focus}`}>Inspect</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>}
              {history?.has_more && <p className="border-t border-az-ln px-5 py-3 text-xs text-az-mu">Showing the latest 50 scans. Older scans are not included in this view.</p>}
            </section>
          </main>
        </div>
        <AzureFooter />
      </div>
    </div>
  );
}
