# Gate 021F: link-text signals v1

- **Status:** draft PR into `master`.
- **Base:** `master` at `732c9dc`.
- **Approval:** On 2026-12-19 the founder, in their own words: "so the implement all of it … you are authorize all the changes recommended by Crok and you ageed to it."
  - What Claude Code had agreed to was the **no-visit** column of its reply: the signals that can be read from the address itself.
  - The signals that need fetching the page or following redirects were explicitly left out of version 1 (see "Out of scope").
- **Nothing deployed.** No migration, no dependency change, no Azure action. The live worker is unchanged until a founder-approved worker deploy.

## Problem

The live verdict comes from one source, Google Web Risk.

- A link that isn't on that list yet always shows "Safety not confirmed", however obviously it imitates a bank or Microsoft.
- New phishing sites are usually not listed during their first hours, which is when they do most of their damage.

## Change

A new pure module, `src/server/workers/azureLinkSignals.ts`, reads the **canonical address text** and reports explainable signals.

- It never connects to the link, resolves DNS, follows redirects or calls another service. Test L20 proves `fetch` is never called.
- It uses only Node built-ins (`node:url` `domainToUnicode`, Unicode property escapes). No package was added.

| Signal | Severity | Impact | Example |
|---|---|---|---|
| `brand_lookalike_host`: look-alike characters spell a brand (Cyrillic/Greek letters, accents, `0`→o, `1`→l, `rn`→m, `vv`→w) | high | 60 | `micrоsoft-login…`, `аррӏе.com`, `paypa1.com` |
| `brand_domain_inside_host`: the brand's own domain written inside someone else's host | high | 50 | `paypal.com.secure-check.pages.dev`, `login.microsoftonline.com-session.info` |
| `mixed_script_host`: one label mixes alphabets (Latin plus Cyrillic, etc.; normal Japanese mixing allowed) | high | 45 | `secure-bаnk.com` |
| `brand_name_in_host`: brand name on a host that isn't one of its domains | medium | 35 | `microsoft-support-help.com` |
| `brand_on_free_hosting`: a brand signal **and** a free hosting platform | high | +15 | `docusign-review.lovable.app` |
| `brand_with_account_words`: a brand signal **and** account, sign-in or delivery wording | medium | +10 | `…/office365/login` |
| `link_shortener`: the destination is not visible | medium | 20 | `bit.ly/…` |
| `embedded_destination`: another address inside the link (names that host) | medium | 15 | `google.com/url?q=https://…` |
| `intermediary_service`: Apps Script, SendGrid click tracking, Smartsheet or Microsoft Forms, Google Docs forms, Oracle object storage | medium | 15 | `script.google.com/macros/…` |
| `file_like_domain`: `.zip`, `.mov` | medium | 15 | `invoice.zip` |
| `brand_name_in_path`: a brand in the path, on free hosting or with account wording | low | 10 | `my-site.netlify.app/office365/login` |
| `free_hosting_platform`: Vercel, Netlify, Pages, Lovable, Firebase, GitHub Pages, Azure web apps, storage buckets and others | low | 10 | `someone.github.io` |
| `international_host`: `xn--` names (shown decoded) | low | 10 | `bücher.de` |
| `long_hyphenated_name`, `deep_subdomains` | low | 5 | `secure-login-account-verify-now.com` |

**Brands.** 37 frequently impersonated brands, each with the domains it actually uses: Microsoft, Google, Apple, PayPal, Amazon, Meta apps, banks (including Canadian ones and Interac), couriers (including Canada Post), the IRS and CRA, crypto exchanges and others.

- A host on, or under, an official domain never gets a brand signal. Country sites such as `google.com.au` and `amazon.com.br` also count as official.
- Brand words of 5 letters or fewer must be a whole hyphen-separated word, so `groups`, `applebees` and `cradle-shop` don't match.

**Verdict (`combineVerdict` in `azureUrlProcessor.ts`):**

| Web Risk | Link signals | Verdict | Risk | Confidence |
|---|---|---|---|---|
| match | any | **dangerous** (unchanged) | 95 | 90 |
| no match | score ≥ 40 | **suspicious** ("Use caution") | the score, capped at 85 | 70 with a high signal, else 55 |
| no match | score < 40 | **unknown** (unchanged; signals shown as evidence) | none | none |
| lookup failed | any | scan fails closed (unchanged) | none | none |

- **Never "safe".** Signals never replace the list check: if Web Risk fails, the scan still fails.
- **Same output as before when there are no signals.** For a plain address the result is identical (test L32).
- **Plain-English explanation.** For a suspicious verdict: "Warning signs were found in the link itself: …", followed by an action: "Don't sign in, pay or download anything from this link. If it claims to be from a company, go to that company's site by typing its address yourself …".
- **Evidence.** Each signal is stored as an evidence item (`signal_type`, `severity`, `title`, `detail`, `score_impact`), within the existing database limits of migration 009. A `cbc-link-text` vendor row records the signal types and score.

**UI.** The "Use caution" description now says what to do: "Warning signs were found in the link itself. Do not sign in, pay or download anything from it." Evidence items already render with their title and detail.

## Changed files

- `src/server/workers/azureLinkSignals.ts` (new)
- `src/server/workers/azureUrlProcessor.ts`: calls the analyzer; new `combineVerdict`
- `src/client/azureScanUi.ts`: the caution wording
- `scripts/azure-data/test-azure-link-signals.ts` (new, 56 tests)
- `.github/workflows/data-plane-validate.yml`:
  - a new step for the new tests;
  - the URL processor step now uses the existing `resolve-ts.mjs` test resolver, because the processor now imports a value from a sibling module. The worker image compiles to CommonJS with `tsc`, where this import resolves normally.
- `docs/gates/gate-021f-link-text-signals.md` (this file)

## Validation (offline)

| Command | Result |
|---|---|
| `test-azure-link-signals.ts` | **56 passed** |
| `test-azure-url-processor.ts` (existing, unchanged) | 14 passed |
| `test-azure-scan-worker.ts`, `-worker-runtime`, `-worker-controls`, `-web-risk` | 14, 9, 11, 8 passed |
| The 34 `scripts/azure-auth` suites run by `azure-oidc-validate.yml` | 32 passed; the 2 Docker image tests **not exercised locally** (no Docker daemon); CI runs them |
| `tsc --noEmit -p tsconfig.json` | passed |
| `tsc -p tsconfig.azure-worker.json`, then the compiled worker run on `paypal.com.secure-check.pages.dev` | compiled; verdict `suspicious`, risk 85, 5 evidence items |
| `next build` | passed |
| `git diff --check` | clean |

The new tests cover:

- **L01:** 13 phishing-shaped addresses are suspicious, each with its expected signal.
- **L02 and L03:** 25 real or ordinary addresses, and every official domain of every brand, stay below the line with no brand signal.
- **L10–L20:** each signal on its own; the skeleton folding; the database limits; and no network access.
- **L30–L35:** the verdict combination through the real processor, including fail-closed behaviour and the completion's database shape.

**Not exercised:**

- The disposable-database completion test (`run-disposable-db.sh`, Docker), which CI runs.
- Real-world false-positive rates. The thresholds are a starting point and should be tuned from real scans after deployment.

## Deploy

This changes the **worker image** only. The web image is unchanged apart from the caution wording.

- It ships with the next worker deploy. The Gate 021C apply already builds the worker image from `master`, so if this PR is merged first, one worker deploy brings both the faster schedule and these signals.
- The wording change ships with the next web image.
- Both are founder actions (AGENTS.md sections 8 and 20).

## Out of scope (left for later gates, by decision)

- **Anything that visits the link:** page title and login text, builder badges, credential forms, redirect chains through SendGrid, Apps Script or OneDrive, CAPTCHA or Turnstile pages, and the final page imitating a Microsoft login. These need a sandboxed, opt-in "deep check" with its own security review, because CBC promises that the site is never opened.
- **Domain or subdomain age** (RDAP, certificate logs): this would send the domain to another third party, so it's a privacy decision.
- **An AI-written explanation:** no model is in the Azure scan path.
- **A full public suffix list or the full Unicode TR39 confusables table:** each would be a dependency or data decision.
