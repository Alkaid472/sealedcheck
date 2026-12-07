import { Rules, RuleName, RULE_LABELS } from "./rules.js";

export interface Verdict {
  eligible: boolean;
  passed: string[];
  failed: string[];
  text: string;
}

/** Explain the enclave's booleans in plain language. Only rule names and the
 *  verifier's own thresholds appear here — never the applicant's values. */
export function verdict(rules: Rules, answers: Record<string, boolean>): Verdict {
  const passed: string[] = [];
  const failed: string[] = [];
  for (const k of Object.keys(rules) as RuleName[]) {
    const label = RULE_LABELS[k](rules);
    if (answers[k] === true) passed.push(label);
    else failed.push(label);
  }
  const eligible = failed.length === 0 && passed.length > 0;
  const text = eligible
    ? `ELIGIBLE — meets all ${passed.length} requirement(s): ${passed.join("; ")}.`
    : `NOT ELIGIBLE — does not meet: ${failed.join("; ")}` +
      (passed.length ? `. (Meets: ${passed.join("; ")}.)` : ".");
  return { eligible, passed, failed, text };
}
