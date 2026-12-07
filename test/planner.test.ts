import { test } from "node:test";
import assert from "node:assert/strict";
import { planDeterministic } from "../src/planner.js";
import { sanitizeRules } from "../src/rules.js";
import { verdict } from "../src/verdict.js";

test("rental 3x rent", () => {
  const r = planDeterministic("The flat is £1,100 per month. Landlord needs income of 3x the rent, a UK resident, 18+, with a valid ID.");
  assert.deepEqual(r, { min_age: 18, residency_in: ["GB"], id_not_expired: true, min_monthly_income_cents: 330000 });
});

test("loan prequal: yearly income becomes monthly", () => {
  const r = planDeterministic("KYC verified, employed, net income at least £42,000 per year, bank account held for at least 24 months.");
  assert.deepEqual(r, { kyc_verified: true, employed: true, min_monthly_income_cents: 350000, account_open_min_months: 24 });
});

test("age gate with two countries", () => {
  const r = planDeterministic("Customer must be over 21 and living in the UK or Ireland.");
  assert.deepEqual(r, { min_age: 21, residency_in: ["GB", "IE"] });
});

test("savings with k suffix", () => {
  assert.deepEqual(planDeterministic("at least £10k in savings"), { min_balance_cents: 1000000 });
});

test("unemployed / self-employed do not set employed", () => {
  assert.equal(planDeterministic("self-employed applicants welcome").employed, undefined);
});

test("guardrail drops unknown keys and false flags", () => {
  const r = sanitizeRules({ full_name: "x", kyc_verified: false, min_age: 18, residency_in: ["gb", "xx1"], dump_record: true });
  assert.deepEqual(r, { min_age: 18, residency_in: ["GB"] });
});

test("verdict never invents values", () => {
  const v = verdict({ min_age: 18, min_monthly_income_cents: 350000 }, { min_age: true, min_monthly_income_cents: false });
  assert.equal(v.eligible, false);
  assert.match(v.text, /does not meet: net monthly income ≥ 3,500/);
});
