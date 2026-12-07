// The only questions SealedCheck's agent is allowed to ask the sealed vault.
// Every one of them is answered inside the T3 enclave with true/false — the
// agent never receives a name, date, balance or income.

export interface Rules {
  min_age?: number;
  residency_in?: string[];
  nationality_in?: string[];
  kyc_verified?: true;
  id_not_expired?: true;
  employed?: true;
  min_balance_cents?: number;
  min_monthly_income_cents?: number;
  account_open_min_months?: number;
}

export type RuleName = keyof Rules;

export const RULE_LABELS: Record<RuleName, (r: Rules) => string> = {
  min_age: (r) => `aged ${r.min_age}+`,
  residency_in: (r) => `lives in ${r.residency_in!.join(" / ")}`,
  nationality_in: (r) => `national of ${r.nationality_in!.join(" / ")}`,
  kyc_verified: () => "identity (KYC) verified",
  id_not_expired: () => "ID document not expired",
  employed: () => "currently employed",
  min_balance_cents: (r) => `balance ≥ ${money(r.min_balance_cents!)}`,
  min_monthly_income_cents: (r) => `net monthly income ≥ ${money(r.min_monthly_income_cents!)}`,
  account_open_min_months: (r) => `bank account open ≥ ${r.account_open_min_months} months`,
};

export function money(cents: number): string {
  return (cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

const CC = /^[A-Z]{2}$/;

/**
 * Guardrail: whatever produced the rules (regex planner or an LLM), only
 * well-formed, known rules ever reach the enclave. Unknown keys are dropped,
 * flags may only be `true`, numbers must be non-negative integers.
 */
export function sanitizeRules(input: unknown): Rules {
  const out: Rules = {};
  if (!input || typeof input !== "object") return out;
  const o = input as Record<string, unknown>;
  const int = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined;
  const list = (v: unknown) => {
    if (!Array.isArray(v)) return undefined;
    const l = [...new Set(v.map((x) => String(x).toUpperCase().trim()).filter((x) => CC.test(x)))];
    return l.length ? l : undefined;
  };
  const a = int(o.min_age);
  if (a !== undefined && a > 0 && a < 130) out.min_age = a;
  const res = list(o.residency_in);
  if (res) out.residency_in = res;
  const nat = list(o.nationality_in);
  if (nat) out.nationality_in = nat;
  if (o.kyc_verified === true) out.kyc_verified = true;
  if (o.id_not_expired === true) out.id_not_expired = true;
  if (o.employed === true) out.employed = true;
  const bal = int(o.min_balance_cents);
  if (bal !== undefined) out.min_balance_cents = bal;
  const inc = int(o.min_monthly_income_cents);
  if (inc !== undefined) out.min_monthly_income_cents = inc;
  const m = int(o.account_open_min_months);
  if (m !== undefined) out.account_open_min_months = m;
  return out;
}

export function describeRules(r: Rules): string[] {
  return (Object.keys(r) as RuleName[]).map((k) => RULE_LABELS[k](r));
}
