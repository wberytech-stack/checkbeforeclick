// Gate 021F: link-text signals. Pure, offline analysis of the submitted link's OWN TEXT.
// It never connects to the link, resolves DNS, follows redirects or fetches page content,
// and it never calls another service. Every finding is true of the address string itself.
//
// A signal can raise risk; nothing here can ever make a link "safe". Known-threat lists
// (Google Web Risk) keep the final say on a confirmed threat.
import { domainToUnicode } from "node:url";

export type LinkSignal = {
  type: string;
  severity: "high" | "medium" | "low";
  title: string;
  detail: string;
  impact: number;
};
export type LinkSignalReport = { signals: LinkSignal[]; score: number };

type Brand = { name: string; tokens: string[]; official: string[] };

/** Frequently impersonated brands and the domains they actually use. A host on (or under) an
 * official domain never gets a brand signal. Short tokens (5 letters or fewer) must be a whole
 * hyphen-separated word, so "groups" never matches "ups" and "applebees" never matches "apple". */
export const BRANDS: readonly Brand[] = [
  { name: "Microsoft", tokens: ["microsoft", "office365", "microsoft365", "outlook", "onedrive", "sharepoint", "hotmail"],
    official: ["microsoft.com", "microsoftonline.com", "live.com", "office.com", "office365.com", "outlook.com", "sharepoint.com",
      "onedrive.com", "1drv.ms", "msn.com", "azure.com", "windows.net", "microsoft365.com", "bing.com", "skype.com", "xbox.com", "hotmail.com", "office.net", "msauth.net", "msftauth.net"] },
  { name: "Google", tokens: ["google", "gmail", "youtube"],
    official: ["google.com", "google.ca", "google.co.uk", "gmail.com", "youtube.com", "youtu.be", "googleusercontent.com", "googleapis.com", "gstatic.com", "goo.gl", "g.co"] },
  { name: "Apple", tokens: ["apple", "icloud", "appleid"], official: ["apple.com", "icloud.com", "me.com", "apple.co"] },
  { name: "PayPal", tokens: ["paypal"], official: ["paypal.com", "paypal.me", "paypalobjects.com"] },
  { name: "Amazon", tokens: ["amazon"],
    official: ["amazon.com", "amazon.ca", "amazon.co.uk", "amazon.de", "amazon.fr", "amazon.in", "amazon.co.jp", "amazon.com.au", "a.co", "amazonaws.com", "amazon.jobs"] },
  { name: "Netflix", tokens: ["netflix"], official: ["netflix.com", "nflxext.com"] },
  { name: "Facebook", tokens: ["facebook"], official: ["facebook.com", "fb.com", "fb.me", "meta.com", "messenger.com"] },
  { name: "Instagram", tokens: ["instagram"], official: ["instagram.com"] },
  { name: "WhatsApp", tokens: ["whatsapp"], official: ["whatsapp.com", "whatsapp.net", "wa.me"] },
  { name: "LinkedIn", tokens: ["linkedin"], official: ["linkedin.com", "lnkd.in"] },
  { name: "DocuSign", tokens: ["docusign"], official: ["docusign.com", "docusign.net"] },
  { name: "Dropbox", tokens: ["dropbox"], official: ["dropbox.com", "db.tt", "dropboxusercontent.com"] },
  { name: "Adobe", tokens: ["adobe"], official: ["adobe.com", "adobesign.com", "acrobat.com"] },
  { name: "Okta", tokens: ["okta"], official: ["okta.com", "oktacdn.com", "okta-emea.com", "oktapreview.com"] },
  { name: "Coinbase", tokens: ["coinbase"], official: ["coinbase.com"] },
  { name: "Binance", tokens: ["binance"], official: ["binance.com"] },
  { name: "MetaMask", tokens: ["metamask"], official: ["metamask.io"] },
  { name: "Chase", tokens: ["chase"], official: ["chase.com", "jpmorganchase.com"] },
  { name: "Wells Fargo", tokens: ["wellsfargo"], official: ["wellsfargo.com"] },
  { name: "Bank of America", tokens: ["bankofamerica"], official: ["bankofamerica.com", "bofa.com"] },
  { name: "HSBC", tokens: ["hsbc"], official: ["hsbc.com", "hsbc.co.uk", "hsbc.ca"] },
  { name: "Barclays", tokens: ["barclays"], official: ["barclays.co.uk", "barclays.com"] },
  { name: "RBC", tokens: ["royalbank"], official: ["rbc.com", "royalbank.com", "rbcroyalbank.com"] },
  { name: "Scotiabank", tokens: ["scotiabank"], official: ["scotiabank.com"] },
  { name: "CIBC", tokens: ["cibc"], official: ["cibc.com"] },
  { name: "Interac", tokens: ["interac"], official: ["interac.ca"] },
  { name: "DHL", tokens: ["dhl"], official: ["dhl.com", "dhl.de", "dhl.ca"] },
  { name: "FedEx", tokens: ["fedex"], official: ["fedex.com"] },
  { name: "UPS", tokens: ["ups"], official: ["ups.com"] },
  { name: "USPS", tokens: ["usps"], official: ["usps.com"] },
  { name: "Canada Post", tokens: ["canadapost", "postescanada"], official: ["canadapost.ca", "canadapost-postescanada.ca", "postescanada.ca"] },
  { name: "Royal Mail", tokens: ["royalmail"], official: ["royalmail.com", "royalmail.co.uk"] },
  { name: "the IRS", tokens: ["irs"], official: ["irs.gov"] },
  { name: "the CRA", tokens: ["cra", "craarc"], official: ["canada.ca", "cra-arc.gc.ca", "gc.ca"] },
  { name: "Steam", tokens: ["steampowered", "steamcommunity"], official: ["steampowered.com", "steamcommunity.com"] },
  { name: "Roblox", tokens: ["roblox"], official: ["roblox.com"] },
  { name: "WeTransfer", tokens: ["wetransfer"], official: ["wetransfer.com", "we.tl"] },
];

/** Hosting platforms where anyone can publish a site in minutes under the platform's name. */
export const FREE_HOSTING: readonly string[] = [
  "vercel.app", "netlify.app", "pages.dev", "workers.dev", "lovable.app", "glitch.me", "github.io", "gitlab.io",
  "web.app", "firebaseapp.com", "herokuapp.com", "onrender.com", "fly.dev", "replit.app", "repl.co", "wixsite.com",
  "weebly.com", "webflow.io", "framer.website", "framer.app", "godaddysites.com", "square.site", "carrd.co", "notion.site",
  "blogspot.com", "wordpress.com", "000webhostapp.com", "azurewebsites.net", "azurestaticapps.net", "amplifyapp.com",
  "surge.sh", "ngrok-free.app", "ngrok.io", "trycloudflare.com", "r2.dev", "blob.core.windows.net", "web.core.windows.net",
  "firebasestorage.googleapis.com", "storage.googleapis.com", "s3.amazonaws.com", "translate.goog", "ipfs.io", "dweb.link",
];

/** Link shorteners: the real destination is not visible in the address. */
export const SHORTENERS: readonly string[] = [
  "bit.ly", "tinyurl.com", "t.co", "ow.ly", "is.gd", "buff.ly", "rebrand.ly", "cutt.ly", "shorturl.at", "tiny.cc",
  "rb.gy", "s.id", "t.ly", "goo.gl", "qrco.de", "shorturl.gg", "v.gd", "bl.ink", "short.io", "tr.ee",
];

/** Services that run other people's scripts, forms or click tracking, often used as a first hop. */
const INTERMEDIARY: readonly { host: string; path?: RegExp; label: string }[] = [
  { host: "script.google.com", path: /^\/macros\//, label: "Google Apps Script" },
  { host: "ct.sendgrid.net", label: "SendGrid click tracking" },
  { host: "app.smartsheet.com", path: /^\/b\/form/, label: "Smartsheet forms" },
  { host: "forms.office.com", label: "Microsoft Forms" },
  { host: "docs.google.com", path: /^\/(forms|presentation|drawings)\//, label: "Google Docs" },
  { host: "objectstorage", label: "Oracle Cloud object storage" },
];

const LURE_WORDS = ["login", "signin", "logon", "verify", "verification", "secure", "security", "account", "update",
  "confirm", "unlock", "suspend", "suspended", "wallet", "password", "invoice", "payment", "billing", "support",
  "auth", "sso", "mfa", "recover", "recovery", "validate", "alert", "delivery", "redelivery", "parcel", "package",
  "track", "tracking", "customs", "refund", "claim", "reward"];

/** Common single-character lookalikes (Cyrillic, Greek, Armenian, Latin variants) folded to the Latin letter
 * they imitate, after accents are stripped. A focused subset of Unicode TR39 confusables for domain labels. */
const CONFUSABLE: Record<string, string> = {
  "а": "a", "е": "e", "ё": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "к": "k", "і": "i", "ї": "i",
  "ј": "j", "ѕ": "s", "ԁ": "d", "ӏ": "l", "ԛ": "q", "ԝ": "w", "һ": "h", "ү": "y", "ь": "b", "в": "b", "м": "m",
  "т": "t", "н": "h", "ո": "n", "ս": "u", "օ": "o", "ց": "g", "զ": "q", "ա": "w", "α": "a", "ο": "o", "ρ": "p",
  "ν": "v", "ι": "i", "κ": "k", "τ": "t", "υ": "u", "ε": "e", "β": "b", "ω": "w", "χ": "x", "γ": "y", "ı": "i",
  "ɡ": "g", "ł": "l", "ø": "o", "đ": "d", "ħ": "h",
};

const IMPACT = {
  lookalike: 60, mixedScript: 45, containsOfficial: 50, brandInHost: 35, brandInPath: 10, freeHosting: 10,
  brandOnFreeHosting: 15, lureWithBrand: 10, shortener: 20, embeddedUrl: 15, intermediary: 15,
  international: 10, fileLikeTld: 15, manyHyphens: 5, deepSubdomains: 5,
} as const;
const MAX_SCORE = 85;

function onDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith("." + domain);
}

/** A brand's country site, such as google.com.au or amazon.com.br (".com" domains only). */
function onCountryVariant(host: string, domain: string): boolean {
  if (!domain.endsWith(".com")) return false;
  return /^[a-z]{2}$/.test(host.slice(host.lastIndexOf(".") + 1)) &&
    onDomain(host.slice(0, host.lastIndexOf(".")), domain);
}

function isOfficial(host: string, brand: Brand): boolean {
  return brand.official.some(d => onDomain(host, d) || onCountryVariant(host, d));
}

/** The brand's own domain written inside someone else's host: paypal.com.secure-check.example,
 * microsoftonline.com-login.example or paypal-com.example. Label-aligned; short domains are skipped. */
function embeddedOfficial(host: string, brand: Brand): string | undefined {
  const dotted = "." + host;
  return brand.official.find(d => d.length >= 6 &&
    (dotted.includes("." + d + ".") || dotted.includes("." + d + "-") || dotted.includes("." + d.replace(/\./g, "-") + ".")));
}

/** Fold a label to the Latin letters it imitates: strip accents, map lookalike letters, then the
 * classic ASCII tricks (0 for o, 1 for l, rn for m, vv for w). */
export function skeleton(label: string): string {
  const stripped = label.normalize("NFKD").replace(/\p{M}/gu, "");
  let out = "";
  for (const ch of stripped) out += CONFUSABLE[ch] ?? ch;
  return out.replace(/0/g, "o").replace(/1/g, "l").replace(/rn/g, "m").replace(/vv/g, "w");
}

const SCRIPTS = ["Latin", "Cyrillic", "Greek", "Armenian", "Georgian", "Hebrew", "Arabic", "Han", "Hiragana",
  "Katakana", "Hangul", "Thai", "Devanagari"] as const;
const SCRIPT_RE = Object.fromEntries(SCRIPTS.map(s => [s, new RegExp(`\\p{Script=${s}}`, "u")])) as Record<string, RegExp>;

function scriptsIn(label: string): string[] {
  return SCRIPTS.filter(s => SCRIPT_RE[s].test(label));
}

/** Japanese mixes Han, Hiragana and Katakana legitimately; Latin plus one of them is also normal. */
function isSuspiciousMix(scripts: string[]): boolean {
  if (scripts.length < 2) return false;
  const cjk = new Set(["Han", "Hiragana", "Katakana", "Hangul"]);
  const nonCjk = scripts.filter(s => !cjk.has(s) && s !== "Latin");
  if (nonCjk.length === 0) return false;
  return scripts.includes("Latin") || nonCjk.length > 1;
}

function containsToken(text: string, token: string): boolean {
  if (token.length <= 5) return text.split(/[^a-z0-9]+/).includes(token);
  return text.includes(token);
}

function brandsIn(text: string): Brand[] {
  return BRANDS.filter(b => b.tokens.some(t => containsToken(text, t)));
}

function safeDecode(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

function embeddedHost(url: URL): string | null {
  for (const value of url.searchParams.values()) {
    const v = value.trim();
    if (!/^https?:\/\//i.test(v) || v.length > 2048) continue;
    try {
      const inner = new URL(v);
      const host = inner.hostname.toLowerCase().replace(/\.$/, "");
      if (host && host !== url.hostname) return host;
    } catch { /* not a URL */ }
  }
  return null;
}

/** Analyze a canonical public URL (as produced by canonicalPublicUrl). Returns no signals for input
 * it cannot parse; the caller has already refused anything that is not a public web address. */
export function analyzeLinkSignals(canonicalUrl: string): LinkSignalReport {
  let url: URL;
  try { url = new URL(canonicalUrl); } catch { return { signals: [], score: 0 }; }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const labels = host.split(".");
  const unicodeHost = domainToUnicode(host) || host;
  const unicodeLabels = unicodeHost.split(".");
  const path = safeDecode(url.pathname).toLowerCase();
  const signals: LinkSignal[] = [];
  const add = (s: LinkSignal) => { if (!signals.some(x => x.type === s.type)) signals.push(s); };
  const shownHost = unicodeHost === host ? host : `${unicodeHost} (written as ${host})`;

  // 1. International names and mixed scripts.
  const mixed = unicodeLabels.find(l => isSuspiciousMix(scriptsIn(l)));
  if (mixed) {
    add({ type: "mixed_script_host", severity: "high", impact: IMPACT.mixedScript,
      title: "Host name mixes alphabets",
      detail: `The name "${mixed}" combines letters from different alphabets (${scriptsIn(mixed).join(" and ")}). Real company sites almost never do this; it is a common way to imitate a familiar name.` });
  } else if (labels.some(l => l.startsWith("xn--"))) {
    add({ type: "international_host", severity: "low", impact: IMPACT.international,
      title: "International characters in the host name",
      detail: `The host is ${shownHost}. International names are legitimate, but they can also imitate familiar letters.` });
  }

  // 2. Brands: lookalikes, the brand's own domain used as a prefix, and the brand name on someone else's host.
  const hostText = unicodeLabels.join(".");
  const hostSkeleton = unicodeLabels.map(skeleton).join(".");
  const freeHost = FREE_HOSTING.find(s => onDomain(host, s) || (s === "s3.amazonaws.com" && /(^|\.)s3[.-][a-z0-9-]*\.amazonaws\.com$/.test(host)));
  const lureWord = LURE_WORDS.find(w => containsToken(hostText, w) || containsToken(path, w));
  let brandFound: Brand | null = null;
  for (const brand of BRANDS) {
    if (isOfficial(host, brand)) continue;
    const official = embeddedOfficial(host, brand);
    if (official) {
      brandFound = brand;
      add({ type: "brand_domain_inside_host", severity: "high", impact: IMPACT.containsOfficial,
        title: `Contains ${brand.name}'s address, but isn't ${brand.name}`,
        detail: `The host ${shownHost} starts with or contains "${official}", but the site actually belongs to whoever owns the end of the name. This is a common trick to look like ${brand.name}.` });
      break;
    }
    const inRaw = brand.tokens.some(t => containsToken(hostText, t));
    const inSkeleton = brand.tokens.some(t => containsToken(hostSkeleton, t));
    if (inSkeleton && !inRaw) {
      brandFound = brand;
      add({ type: "brand_lookalike_host", severity: "high", impact: IMPACT.lookalike,
        title: `Look-alike of ${brand.name} in the host name`,
        detail: `The host ${shownHost} uses look-alike characters (such as a Cyrillic letter, 0 for o or rn for m) to read as "${brand.name}". It is not on a ${brand.name} domain.` });
      break;
    }
    if (inRaw) {
      brandFound = brand;
      add({ type: "brand_name_in_host", severity: "medium", impact: IMPACT.brandInHost,
        title: `Uses the name ${brand.name}, but isn't a ${brand.name} domain`,
        detail: `The host ${shownHost} contains "${brand.name}", but none of ${brand.name}'s own domains. Anyone can put a company's name in a web address.` });
      break;
    }
  }
  if (!brandFound) {
    const inPath = brandsIn(path).find(b => !isOfficial(host, b));
    if (inPath && (freeHost || lureWord)) {
      brandFound = inPath;
      add({ type: "brand_name_in_path", severity: "low", impact: IMPACT.brandInPath,
        title: `Mentions ${inPath.name} in the page address`,
        detail: `The part after the host mentions ${inPath.name}, but the site is ${shownHost}, not a ${inPath.name} domain.` });
    }
  }

  // 3. Free and AI website-builder hosting.
  if (freeHost) {
    add({ type: "free_hosting_platform", severity: "low", impact: IMPACT.freeHosting,
      title: "Hosted on a free website platform",
      detail: `The site is a page on ${freeHost}, where anyone can publish a site in minutes. Many legitimate projects live there, but these platforms are often abused for phishing.` });
    if (brandFound && signals.some(s => s.type.startsWith("brand_"))) {
      add({ type: "brand_on_free_hosting", severity: "high", impact: IMPACT.brandOnFreeHosting,
        title: `${brandFound.name} name on a free hosting platform`,
        detail: `${brandFound.name} does not run its sign-in or account pages on ${freeHost}. A page there that uses ${brandFound.name}'s name is a common phishing pattern.` });
    }
  }
  if (brandFound && lureWord && signals.some(s => s.type.startsWith("brand_"))) {
    add({ type: "brand_with_account_words", severity: "medium", impact: IMPACT.lureWithBrand,
      title: "Account or sign-in wording next to a brand name",
      detail: `The address combines ${brandFound.name}'s name with "${lureWord}", wording typical of fake sign-in and account pages.` });
  }

  // 4. Hidden destinations: shorteners, forwarded addresses and intermediary services.
  const shortener = SHORTENERS.find(s => onDomain(host, s));
  if (shortener) {
    add({ type: "link_shortener", severity: "medium", impact: IMPACT.shortener,
      title: "Short link hides the destination",
      detail: `This is a ${shortener} short link. Its real destination isn't visible in the address, and we don't open links to find out. Ask the sender for the full address.` });
  }
  const inner = embeddedHost(url);
  if (inner) {
    const innerShown = (domainToUnicode(inner) || inner);
    add({ type: "embedded_destination", severity: "medium", impact: IMPACT.embeddedUrl,
      title: "Carries another web address inside it",
      detail: `The link includes the address of another site (${innerShown}) and may forward you there. The reputation check covered the outer address, not ${innerShown}.` });
  }
  const via = INTERMEDIARY.find(i => (i.host === "objectstorage"
    ? /^objectstorage\.[a-z0-9-]+\.oraclecloud\.com$/.test(host)
    : onDomain(host, i.host)) && (!i.path || i.path.test(url.pathname)));
  if (via) {
    add({ type: "intermediary_service", severity: "medium", impact: IMPACT.intermediary,
      title: `Runs through ${via.label}`,
      detail: `${via.label} is a trusted service that anyone can use to host a form, script or redirect. Attackers use it as a first step so the link looks safe.` });
  }

  // 5. Structural oddities.
  const tld = labels[labels.length - 1];
  if (tld === "zip" || tld === "mov") {
    add({ type: "file_like_domain", severity: "medium", impact: IMPACT.fileLikeTld,
      title: `Ends in .${tld}, which looks like a file name`,
      detail: `Addresses ending in .${tld} can be mistaken for a file name in a message.` });
  }
  if (labels.some(l => (l.match(/-/g) ?? []).length >= 4)) {
    add({ type: "long_hyphenated_name", severity: "low", impact: IMPACT.manyHyphens,
      title: "Long hyphenated host name",
      detail: "Names built from many hyphenated words (for example secure-login-account-verify) are typical of throwaway phishing sites." });
  }
  if (labels.length >= 6) {
    add({ type: "deep_subdomains", severity: "low", impact: IMPACT.deepSubdomains,
      title: "Unusually many parts in the host name",
      detail: `The host has ${labels.length} parts. Long chains of names can push the real owner out of view.` });
  }

  const score = Math.min(MAX_SCORE, signals.reduce((sum, s) => sum + s.impact, 0));
  return { signals, score };
}

/** Risk at or above this, with no threat-list match, is reported as "suspicious". */
export const SUSPICIOUS_AT = 40;
