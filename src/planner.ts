// Turns a verifier's plain-English requirement ("can this applicant rent a
// £1,200/month flat? we need 3x rent income and a UK address") into the
// vault's yes/no rules. The planner only ever sees the REQUIREMENT, never the
// applicant's data — the data stays sealed in the T3 enclave.

import { Rules, sanitizeRules } from "./rules.js";

const COUNTRIES: Array<[RegExp, string]> = [
  [/\b(uk|u\.k\.|united kingdom|britain|great britain|british|england|scotland|wales|gb)\b/i, "GB"],
  [/\b(ireland|irish|ie)\b/i, "IE"],
  [/\b(US|U\.S\.|USA)\b/, "US"],
  [/\b(united states|american|usa)\b/i, "US"],
  [/\b(taiwan|taiwanese)\b/i, "TW"],
  [/\b(hong kong)\b/i, "HK"],
  [/\b(singapore|singaporean)\b/i, "SG"],
  [/\b(japan|japanese)\b/i, "JP"],
  [/\b(germany|german)\b/i, "DE"],
  [/\b(france|french)\b/i, "FR"],
  [/\b(canada|canadian)\b/i, "CA"],
  [/\b(australia|australian)\b/i, "AU"],
  [/\b(eu|european union)\b/, "EU*"],
];
const EU = ["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE"];

function countriesIn(text: string): string[] {
  const out = new Set<string>();
  for (const [re, code] of COUNTRIES) {
    if (re.test(text)) {
      if (code === "EU*") EU.forEach((c) => out.add(c));
      else out.add(code);
    }
  }
  return [...out];
}

/** Parse "£3,000", "3k", "1.2k", "$4,500.50" → cents */
function amountToCents(raw: string): number | undefined {
  const m = raw.replace(/[,\s]/g, "").match(/(\d+(?:\.\d+)?)(k|m)?/i);
  if (!m) return undefined;
  let v = parseFloat(m[1]);
  if (m[2]?.toLowerCase() === "k") v *= 1_000;
  if (m[2]?.toLowerCase() === "m") v *= 1_000_000;
  return Math.round(v * 100);
}

const AMT = String.raw`[£$€]?\s?(\d[\d,]*(?:\.\d+)?\s?[km]?)`;
const PER_YEAR = /(per|a|\/)\s?(year|yr|annum)|annual|yearly|p\.?a\.?/i;

/** Deterministic planner — works offline, no LLM needed. */
export function planDeterministic(requirement: string): Rules {
  const t = requirement.replace(/\s+/g, " ");
  const r: Record<string, unknown> = {};

  // Age: "18+", "at least 21", "over 18", "aged 25 or older", "adult"
  const age =
    t.match(/\b(\d{2})\s?\+/) ||
    t.match(/\b(?:at least|over|aged?|minimum age(?: of)?|older than)\s(\d{2})\b(?!\s?(?:months?|mos?|years?(?! old)|yrs?|%|k\b|,\d))/i) ||
    t.match(/\b(\d{2})\s(?:years? old|or older|and over)\b/i);
  if (age) r.min_age = Number(age[1]);
  else if (/\badult\b|\bof legal age\b/i.test(t)) r.min_age = 18;

  // Residency vs nationality
  const resClause = t.match(/(?:resident|residen(?:t|cy)|lives?|living|address|based)\b[^.;?]*/i);
  if (resClause) {
    const c = countriesIn(resClause[0]);
    if (c.length) r.residency_in = c;
  }
  const natClause = t.match(/(?:national(?:ity|s)?|citizen(?:ship|s)?|passport holder)\b[^.;?]*/i);
  if (natClause) {
    const c = countriesIn(natClause[0]);
    if (c.length) r.nationality_in = c;
  }
  if (!r.residency_in && !r.nationality_in) {
    const c = countriesIn(t);
    if (c.length) r.residency_in = c; // "a UK applicant" → treat as residency
  }

  if (/\bkyc\b|identity (?:is |has been )?verified|verified identity|know[- ]your[- ]customer/i.test(t)) r.kyc_verified = true;
  if (/\b(?:valid|unexpired|in[- ]date|current)\s(?:id|passport|identity document|driving licen[cs]e)|\b(?:id|passport)\s(?:is |must be |that is )?(?:valid|not expired|unexpired|in date)/i.test(t)) r.id_not_expired = true;
  if (/\b(?<!un|self[- ])employed\b|\bhas a job\b|\bin (?:full[- ]time )?work\b|\bemployment\b/i.test(t) && !/\bunemployed\b/i.test(t)) r.employed = true;

  // Income: "3x the rent" with a rent amount, or an explicit income threshold
  const mult = t.match(/(\d+(?:\.\d+)?)\s?(?:x|×|times)\s(?:the\s)?(?:monthly\s)?rent/i);
  const rent = t.match(new RegExp(String.raw`(?:rent(?:\s(?:is|of))?|flat|apartment|room)\D{0,25}?` + AMT, "i")) ||
               t.match(new RegExp(AMT + String.raw`\s?(?:\/|per|a)\s?(?:month|mo|pcm)`, "i"));
  if (mult && rent) {
    const c = amountToCents(rent[1]);
    if (c) r.min_monthly_income_cents = Math.round(c * parseFloat(mult[1]));
  } else {
    const inc = t.match(new RegExp(String.raw`(?:income|salary|earn(?:s|ing)?|pay)\D{0,30}?` + AMT + String.raw`([^.;?]{0,20})`, "i"));
    if (inc) {
      let c = amountToCents(inc[1]);
      if (c) {
        if (PER_YEAR.test(inc[2] ?? "")) c = Math.round(c / 12);
        r.min_monthly_income_cents = c;
      }
    }
  }

  const bal = t.match(new RegExp(String.raw`(?:balance|savings|saved|deposit|funds|in the bank)\D{0,30}?` + AMT, "i")) ||
              t.match(new RegExp(AMT + String.raw`\s(?:in savings|in the bank|balance)`, "i"));
  if (bal) {
    const c = amountToCents(bal[1]);
    if (c) r.min_balance_cents = c;
  }

  const acct = t.match(/account\D{0,40}?(\d+)\s?(months?|years?)/i) || t.match(/banked\D{0,20}?(\d+)\s?(months?|years?)/i);
  if (acct) r.account_open_min_months = Number(acct[1]) * (/year/i.test(acct[2]) ? 12 : 1);

  return sanitizeRules(r);
}

const SYSTEM = `You convert a verifier's eligibility requirement into JSON rules for a sealed data vault.
Allowed keys ONLY: min_age (int years), residency_in (ISO-3166 alpha-2 list), nationality_in (list),
kyc_verified (true), id_not_expired (true), employed (true), min_balance_cents (int, account currency minor units),
min_monthly_income_cents (int, NET monthly income, minor units), account_open_min_months (int).
Convert yearly amounts to monthly (divide by 12). "N x rent" means N times the monthly rent.
Omit anything not asked. Reply with ONLY a JSON object, no prose.`;

/** Optional LLM planner (any OpenAI-compatible endpoint). Falls back to the
 *  deterministic planner if no LLM is configured or the call fails. Either way
 *  the output goes through sanitizeRules(). */
export async function plan(requirement: string): Promise<{ rules: Rules; planner: string }> {
  const base = process.env.SEALEDCHECK_LLM_BASE_URL;
  const key = process.env.SEALEDCHECK_LLM_API_KEY;
  const model = process.env.SEALEDCHECK_LLM_MODEL;
  if (base && key && model) {
    try {
      const res = await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: requirement },
          ],
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) {
        const j: any = await res.json();
        const text: string = j.choices?.[0]?.message?.content ?? "";
        const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
        const rules = sanitizeRules(JSON.parse(json));
        if (Object.keys(rules).length) return { rules, planner: `llm:${model}` };
      }
    } catch {
      /* fall through */
    }
  }
  return { rules: planDeterministic(requirement), planner: "deterministic" };
}
