"use client";

import { useState, type FormEvent } from "react";
import { validateSubmittedUrl } from "../../../src/client/azureScanUi";
import { PENDING_CHECK_HASH } from "../../../src/client/azurePendingCheck";

/**
 * Landing-page link box (Gate 020P). It never submits a scan and never sends the link to the server from here:
 * it hands the link to the Security Center in the URL fragment (fragments are not sent in requests), where the
 * person, once signed in, starts the check themselves.
 */
export function HeroCheckForm() {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = validateSubmittedUrl(value);
    if (!normalized) {
      setError("Enter a valid public http:// or https:// link (without credentials).");
      return;
    }
    window.location.assign(`/azure#${PENDING_CHECK_HASH}=${encodeURIComponent(normalized)}`);
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-xl flex-col gap-2">
      <label htmlFor="hero-url" className="text-sm font-semibold text-az-tx">Suspicious link</label>
      <div className="flex flex-wrap gap-2 rounded-2xl border border-az-ln-strong bg-az-sf p-1.5 az-shadow">
        <input id="hero-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} maxLength={2048}
          value={value} onChange={(event) => { setValue(event.target.value); setError(null); }}
          placeholder="https://" aria-describedby="hero-url-note"
          className="min-h-11 min-w-0 flex-[1_1_14rem] rounded-xl bg-transparent px-3 font-mono text-[15px] text-az-tx placeholder:text-az-mu focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-az-ac" />
        <button type="submit" className="min-h-11 flex-none rounded-xl bg-az-ac px-5 text-sm font-semibold text-az-on-ac hover:bg-az-ac-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-az-ac">
          Check link
        </button>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-az-ct">{error}</p>}
      <p id="hero-url-note" className="text-xs text-az-mu">You sign in to run the check. The link is never opened.</p>
    </form>
  );
}
