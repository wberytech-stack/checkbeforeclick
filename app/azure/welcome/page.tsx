import type { Metadata } from "next";
import { AzureWelcomeTheme } from "./theme";
import { HeroCheckForm } from "./HeroCheckForm";
import { AppearanceToggle } from "../../../src/client/AppearanceToggle";
import { AzureFooter } from "../AzureFooter";
import { BrandLockup } from "../BrandMark";

export const metadata: Metadata = {
  title: "CheckBeforeClick | Know the risk before the click",
  description: "Investigate suspicious links with clear verdicts and evidence-backed security intelligence.",
};

const steps = [
  { number: "01", title: "Paste the link", detail: "Copy the suspicious link and paste it here or in the Security Center. Don't open it." },
  { number: "02", title: "We check it without opening it", detail: "Its reputation is looked up and the link's own text is read. The site itself is never visited." },
  { number: "03", title: "Decide with the evidence", detail: "Read the verdict, the reasons behind it and what to do next." },
] as const;

/** Small decorative outline icons for the trust row (no icon-library dependency). */
function TrustIcon({ path }: { path: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-az-cy">
      <path d={path} />
    </svg>
  );
}

export default function AzureWelcomePage() {
  return (
    <AzureWelcomeTheme>
      <header className="az-gold-rule relative z-10 border-b border-az-ln bg-az-bg2/90 backdrop-blur">
        <nav aria-label="Main navigation" className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <a href="/azure/welcome" aria-label="CheckBeforeClick home" className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-az-ac">
            <BrandLockup />
          </a>
          <div className="hidden items-center gap-7 text-sm text-az-mu md:flex">
            <a href="#how-it-works" className="rounded hover:text-az-tx focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-az-ac">How it works</a>
            <a href="#limits" className="rounded hover:text-az-tx focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-az-ac">What a check can tell you</a>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <AppearanceToggle />
            <a href="/azure" className="hidden min-h-10 items-center rounded-lg px-3 text-sm font-medium text-az-mu hover:bg-az-rs hover:text-az-tx focus-visible:outline-2 focus-visible:outline-az-ac sm:inline-flex">Open Security Center</a>
            <a href="/auth/azure/start" className="inline-flex min-h-10 items-center rounded-lg border border-az-ln-strong px-4 text-sm font-semibold text-az-tx hover:bg-az-rs focus-visible:outline-2 focus-visible:outline-az-ac">
              Sign in
            </a>
          </div>
        </nav>
      </header>

      <main id="main">
        <section className="az-hero-light relative isolate overflow-hidden">
          <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-5 pb-20 pt-14 sm:px-8 sm:pt-20 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16 lg:pb-28">
            <div className="flex min-w-0 flex-col gap-6">
              <p className="inline-flex items-center gap-2 self-start rounded-full border border-az-ln bg-az-sf px-3.5 py-1.5 text-xs font-medium text-az-mu">
                <span className="h-1.5 w-1.5 rounded-full bg-az-br" aria-hidden="true" />
                Link intelligence for people and teams
              </p>
              <h1 className="max-w-3xl font-display text-[2.75rem] font-semibold leading-[1.02] tracking-[-0.02em] sm:text-6xl lg:text-[4.5rem]">
                Know the risk.<br /><span className="italic text-az-br">Before the click.</span>
              </h1>
              <p className="max-w-xl text-base leading-7 text-az-mu sm:text-lg sm:leading-8">
                Paste a suspicious link. We check its reputation and read the link itself, without ever opening it, then show you the verdict and the evidence behind it.
              </p>
              <HeroCheckForm />
              <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-az-mu">
                <li className="inline-flex items-center gap-2"><TrustIcon path="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM3 3l18 18" />Never opens the link</li>
                <li className="inline-flex items-center gap-2"><TrustIcon path="M14 3H6v18h12V7l-4-4ZM9 12h6M9 16h6" />Shows the evidence</li>
                <li className="inline-flex items-center gap-2"><TrustIcon path="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8v5M12 16h.01" />Never calls a link &ldquo;safe&rdquo;</li>
              </ul>
            </div>

            <figure aria-label="Example only — no scan has been run" className="az-shadow min-w-0 overflow-hidden rounded-2xl border border-dashed border-az-ln-strong bg-az-sf">
              <figcaption className="border-b border-az-ln bg-az-rs px-5 py-4">
                <strong className="block text-base text-az-tx">Example only — no scan has been run</strong>
                <p className="mt-1 text-sm leading-relaxed text-az-mu">Fictional demonstration data. This is not a finding about your link, device or this website.</p>
              </figcaption>
              <div className="flex flex-col gap-4 p-5">
                <p className="break-all font-mono text-[13px] leading-relaxed text-az-mu">
                  https://northbank.account-review.example/session
                </p>
                <div className="rounded-xl border border-dashed border-az-ln-strong bg-az-rs p-4">
                  <div>
                    <p className="text-xl font-bold text-az-tx">Example of a scan result</p>
                    <p className="mt-1 text-sm text-az-mu">After a real scan, any warning and its supporting findings would appear here. No warning has been generated in this example.</p>
                  </div>
                </div>
                <dl className="flex flex-col gap-2 text-sm">
                  <div className="rounded-lg bg-az-rs px-3 py-2.5"><dt className="font-semibold">Example: supporting findings</dt><dd className="mt-1 text-az-mu">A real result explains what the check found and where it came from.</dd></div>
                  <div className="rounded-lg bg-az-rs px-3 py-2.5"><dt className="font-semibold">Example: next step</dt><dd className="mt-1 text-az-mu">The recommended action follows the actual result, including any uncertainty.</dd></div>
                </dl>
                <p className="text-xs text-az-mu">&ldquo;Northbank&rdquo; and the .example address are fictional. Run a check on your own link to see an actual result.</p>
              </div>
            </figure>
          </div>
        </section>

        <section id="limits" aria-labelledby="limits-title" className="border-y border-az-ln bg-az-bg2">
          <h2 id="limits-title" className="sr-only">What a check can and cannot tell you</h2>
          <div className="mx-auto grid max-w-7xl md:grid-cols-2">
            <div className="border-az-ln px-5 py-12 sm:px-8 md:border-r">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-cy">What a check tells you</p>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-[15px] leading-7 text-az-mu">
                <li>Whether a reputation provider has flagged the link.</li>
                <li>The full host name and other parts of the link, read from its own text.</li>
                <li>What to do next, in plain words.</li>
              </ul>
            </div>
            <div className="px-5 py-12 sm:px-8">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-ct">What it can&rsquo;t promise</p>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-[15px] leading-7 text-az-mu">
                <li>A reputation check is one signal. No match is not proof that a link is safe.</li>
                <li>New scam sites may not be listed yet.</li>
                <li>A check that fails is never treated as clear.</li>
              </ul>
            </div>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="how-title" className="px-5 py-16 sm:px-8 sm:py-20">
          <div className="mx-auto max-w-7xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-az-br">How it works</p>
            <h2 id="how-title" className="mt-3 max-w-2xl font-display text-3xl font-semibold tracking-[-0.01em] sm:text-4xl">Three steps, and you never visit the link</h2>
            <ol className="mt-10 grid gap-8 md:grid-cols-3">
              {steps.map((step) => (
                <li key={step.number} className="border-t border-az-ln-strong pt-5">
                  <span className="font-mono text-sm text-az-br">{step.number}</span>
                  <h3 className="mt-3 text-lg font-semibold">{step.title}</h3>
                  <p className="mt-2 text-sm leading-7 text-az-mu">{step.detail}</p>
                </li>
              ))}
            </ol>
            <div className="mt-12 flex flex-wrap gap-3">
              <a href="/azure" className="inline-flex min-h-12 items-center rounded-lg bg-az-ac px-6 text-sm font-semibold text-az-on-ac hover:bg-az-ac-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-az-ac">Open Security Center</a>
              <a href="/auth/azure/start" className="inline-flex min-h-12 items-center rounded-lg border border-az-ln-strong px-6 text-sm font-semibold hover:bg-az-rs focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-az-ac">Create account or sign in</a>
            </div>
          </div>
        </section>
      </main>
      <AzureFooter />
    </AzureWelcomeTheme>
  );
}
