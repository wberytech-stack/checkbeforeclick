// Gate 021F: offline tests for link-text signals and how they combine with the threat-list result.
// No DNS, HTTP, Azure, DB, API keys or paid provider calls.
import assert from "node:assert/strict";
import { analyzeLinkSignals, skeleton, SUSPICIOUS_AT, BRANDS } from "../../src/server/workers/azureLinkSignals.ts";
import { canonicalPublicUrl, combineVerdict, createUrlReputationProcessor } from "../../src/server/workers/azureUrlProcessor.ts";
import type { ScanJob } from "../../src/server/workers/azureScanWorker.ts";

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log("PASS " + name); },
    (e) => { console.error("FAIL " + name, e); process.exitCode = 1; });
}
const analyze = (raw: string) => {
  const url = canonicalPublicUrl(raw);
  assert.ok(url, "not a scannable URL: " + raw);
  return analyzeLinkSignals(url);
};
const types = (raw: string) => analyze(raw).signals.map(s => s.type);
const job = (rawInput: string): ScanJob =>
  ({ scanId: "11111111-1111-4111-8111-111111111111", rawInput, inputType: "url", signal: new AbortController().signal });
const noMatch = async () => ({ threatTypes: [] as string[] });
const match = async () => ({ threatTypes: ["SOCIAL_ENGINEERING"] });

// --- Phishing-shaped links (should be suspicious on their own) ---
const SUSPICIOUS: [string, string][] = [
  ["https://microsоft-login.vercel.app/", "brand_lookalike_host"],               // Cyrillic o
  ["https://paypal.com.secure-check.pages.dev/", "brand_domain_inside_host"],
  ["https://аррӏе.com/", "brand_lookalike_host"],                                  // all-Cyrillic "apple"
  ["https://paypa1.com/signin", "brand_lookalike_host"],                           // 1 for l
  ["https://rnicrosoft.com/", "brand_lookalike_host"],                             // rn for m
  ["https://go0gle-account.com/", "brand_lookalike_host"],                         // 0 for o
  ["https://microsoft-support-help.com/", "brand_name_in_host"],
  ["https://my-site.netlify.app/office365/login", "brand_name_in_path"],
  ["https://docusign-review.lovable.app/", "brand_on_free_hosting"],
  ["https://login.microsoftonline.com-session.info/", "brand_domain_inside_host"],
  ["https://paypal-com.account-update.net/", "brand_domain_inside_host"],
  ["https://interac-etransfer-deposit.web.app/", "brand_on_free_hosting"],
  ["https://canadapost-redelivery.com/track", "brand_name_in_host"],
];
for (const [raw, expected] of SUSPICIOUS) {
  await check(`L01 suspicious: ${raw}`, () => {
    const r = analyze(raw);
    assert.ok(r.score >= SUSPICIOUS_AT, `score ${r.score} for ${raw}: ${r.signals.map(s => s.type)}`);
    assert.ok(r.signals.some(s => s.type === expected), `${expected} missing for ${raw}: ${r.signals.map(s => s.type)}`);
  });
}

// --- Real sites and ordinary names (no signal, or below the suspicious line) ---
const CLEAN = [
  "https://www.microsoft.com/en-us/", "https://login.microsoftonline.com/common/oauth2/authorize",
  "https://contoso.sharepoint.com/sites/team", "https://outlook.office.com/mail/", "https://accounts.google.com/signin",
  "https://www.google.com.au/", "https://www.amazon.com.br/", "https://www.paypal.com/signin", "https://appleid.apple.com/",
  "https://www.canadapost-postescanada.ca/", "https://www.canada.ca/en/revenue-agency.html", "https://www.irs.gov/",
  "https://panama.co.uk/", "https://www.applebees.com/", "https://www.pineapple-recipes.org/", "https://groups.io/",
  "https://www.cupsandmugs.com/", "https://firstbank.com/", "https://www.dhlexpress-careers.org/", "https://www.wikipedia.org/",
  "https://www.bücher.de/", "https://例え.jp/", "https://www.github.com/", "https://news.ycombinator.com/",
  "https://www.chasemusic.net/",
];
for (const raw of CLEAN) {
  await check(`L02 not suspicious: ${raw}`, () => {
    const r = analyze(raw);
    assert.ok(r.score < SUSPICIOUS_AT, `score ${r.score} for ${raw}: ${r.signals.map(s => s.type)}`);
    assert.ok(!r.signals.some(s => s.type.startsWith("brand_")), `brand signal on ${raw}: ${r.signals.map(s => s.type)}`);
  });
}
await check("L03 official domains never get a brand signal", () => {
  for (const brand of BRANDS) for (const d of brand.official) {
    if (!d.includes(".")) continue;
    const t = types("https://" + (d.split(".").length === 2 ? "www." + d : d) + "/login");
    assert.ok(!t.some(x => x.startsWith("brand_")), `${d}: ${t}`);
  }
});

// --- Individual signals ---
await check("L10 shortener hides the destination (medium, below the line)", () => {
  const r = analyze("https://bit.ly/3abcXYZ");
  assert.deepEqual(r.signals.map(s => s.type), ["link_shortener"]);
  assert.ok(r.score < SUSPICIOUS_AT);
});
await check("L11 a forwarded address inside the link is named", () => {
  const r = analyze("https://www.google.com/url?q=https://evil-login.example.net/x");
  const s = r.signals.find(x => x.type === "embedded_destination");
  assert.ok(s); assert.match(s.detail, /evil-login\.example\.net/);
});
await check("L12 intermediary services: Apps Script, SendGrid, Oracle object storage", () => {
  assert.ok(types("https://script.google.com/macros/s/AKfy/exec").includes("intermediary_service"));
  assert.ok(types("https://u123.ct.sendgrid.net/ls/click?upn=abc").includes("intermediary_service"));
  assert.ok(types("https://objectstorage.ca-toronto-1.oraclecloud.com/n/x/b/y/o/index.html").includes("intermediary_service"));
  assert.ok(!types("https://script.google.com/home").includes("intermediary_service"));
});
await check("L13 mixed alphabets in one label is high, Japanese mixing is not", () => {
  const r = analyze("https://secure-bаnk.com/");   // Cyrillic a
  assert.ok(r.signals.some(s => s.type === "mixed_script_host" && s.severity === "high"));
  assert.ok(!types("https://ひらがなカタカナ漢字.jp/").includes("mixed_script_host"));
  assert.ok(!types("https://例え.jp/").includes("mixed_script_host"));
});
await check("L14 international name alone is low and explained", () => {
  const r = analyze("https://www.bücher.de/");
  assert.deepEqual(r.signals.map(s => [s.type, s.severity]), [["international_host", "low"]]);
  assert.match(r.signals[0].detail, /bücher\.de/);
});
await check("L15 free hosting alone is low", () => {
  const r = analyze("https://someone.github.io/project/");
  assert.deepEqual(r.signals.map(s => [s.type, s.severity]), [["free_hosting_platform", "low"]]);
});
await check("L16 .zip / .mov and long hyphenated names", () => {
  assert.ok(types("https://invoice.zip/").includes("file_like_domain"));
  assert.ok(types("https://secure-login-account-verify-now.com/").includes("long_hyphenated_name"));
  assert.ok(types("https://a.b.c.d.e.example.org/").includes("deep_subdomains"));
});
await check("L17 short brand words need a whole word: ups, irs, cra, dhl", () => {
  assert.ok(types("https://ups-parcel-redelivery.com/").includes("brand_name_in_host"));
  assert.ok(!types("https://groups.example.org/").some(t => t.startsWith("brand_")));
  assert.ok(!types("https://firstaid.org/").some(t => t.startsWith("brand_")));
  assert.ok(!types("https://cradle-shop.com/").some(t => t.startsWith("brand_")));
});
await check("L18 skeleton folds look-alike letters", () => {
  assert.equal(skeleton("micrоsоft"), "microsoft");
  assert.equal(skeleton("аррӏе"), "apple");
  assert.equal(skeleton("paypa1"), "paypal");
  assert.equal(skeleton("rnicrosoft"), "microsoft");
  assert.equal(skeleton("gооgle"), "google");
  assert.equal(skeleton("café"), "cafe");
});
await check("L19 score is capped and every signal is DB-valid", () => {
  for (const [raw] of SUSPICIOUS) {
    const r = analyze(raw);
    assert.ok(r.score <= 85);
    for (const s of r.signals) {
      assert.ok(s.type.length >= 1 && s.type.length <= 128);
      assert.ok(s.title.trim().length >= 1 && s.title.length <= 300, s.title);
      assert.ok(s.detail.length <= 4000);
      assert.ok(["high", "medium", "low"].includes(s.severity));
      assert.ok(Number.isInteger(s.impact) && s.impact >= 0 && s.impact <= 100);
    }
  }
});
await check("L20 analysis never fetches: global fetch is not called", async () => {
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = (async () => { called = true; throw new Error("no"); }) as typeof fetch;
  try { for (const [raw] of SUSPICIOUS) analyze(raw); } finally { globalThis.fetch = original; }
  assert.equal(called, false);
});

// --- Verdict combination through the real processor ---
await check("L30 no list match + strong signals = suspicious, never safe", async () => {
  const r = await createUrlReputationProcessor(noMatch)(job("https://paypal.com.secure-check.pages.dev/"));
  assert.equal(r.status, "complete"); assert.equal(r.verdict, "suspicious");
  assert.ok(r.riskScore !== null && r.riskScore >= SUSPICIOUS_AT && r.riskScore <= 85);
  assert.equal(r.confidenceScore, 70);
  assert.match(r.explanation ?? "", /Warning signs were found in the link itself/);
  assert.match(r.explanation ?? "", /not listed yet/);
  assert.match(r.recommendedAction ?? "", /typing its address yourself/);
  assert.ok(r.evidenceItems.some(e => e.signal_type === "brand_domain_inside_host"));
  assert.ok(r.evidenceItems.some(e => e.signal_type === "threat_list_no_match"));
  assert.ok(r.vendorResults.some(v => v.vendor_name === "cbc-link-text" && v.verdict === "suspicious"));
});
await check("L31 list match stays dangerous; signals are added as evidence", async () => {
  const r = await createUrlReputationProcessor(match)(job("https://paypal.com.secure-check.pages.dev/"));
  assert.equal(r.verdict, "dangerous"); assert.equal(r.riskScore, 95);
  assert.equal(r.evidenceItems[0].signal_type, "threat_list_match");
  assert.ok(r.evidenceItems.length > 1);
});
await check("L32 a plain address keeps the old result exactly", async () => {
  const r = await createUrlReputationProcessor(noMatch)(job("https://www.wikipedia.org/"));
  assert.equal(r.verdict, "unknown"); assert.equal(r.riskScore, null); assert.equal(r.confidenceScore, null);
  assert.equal(r.evidenceItems.length, 1); assert.equal(r.vendorResults.length, 1);
  assert.equal(r.explanation, "No known threat-list match was reported. This does not establish that the URL is safe.");
});
await check("L33 weak signals stay unknown but are shown", async () => {
  const r = await createUrlReputationProcessor(noMatch)(job("https://bit.ly/3abcXYZ"));
  assert.equal(r.verdict, "unknown"); assert.equal(r.riskScore, null);
  assert.ok(r.evidenceItems.some(e => e.signal_type === "link_shortener"));
  assert.match(r.explanation ?? "", /Short link hides the destination/);
});
await check("L34 provider failure still fails closed (signals never replace the list check)", async () => {
  const failing = async () => { throw new Error("down"); };
  await assert.rejects(createUrlReputationProcessor(failing)(job("https://paypal.com.secure-check.pages.dev/")));
});
await check("L35 combined completion passes the worker's own validation limits", () => {
  const r = combineVerdict(false, [], 12, analyze("https://microsоft-login.vercel.app/"));
  assert.ok((r.explanation ?? "").length <= 4000);
  assert.ok((r.recommendedAction ?? "").length <= 2000);
  assert.ok(r.evidenceItems.length <= 100);
  for (const e of r.evidenceItems) {
    assert.deepEqual(Object.keys(e).sort(), ["detail", "score_impact", "severity", "signal_type", "title"]);
  }
  for (const v of r.vendorResults) {
    assert.ok(Object.keys(v).every(k => ["vendor_name", "verdict", "raw_response", "error_message", "response_time_ms"].includes(k)));
    assert.ok(String(v.verdict).length <= 32);
  }
});

console.log(`=== Azure link-text signals offline: ${passed} passed ===`);
