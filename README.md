# SealedCheck

**A privacy-preserving eligibility agent built on the [Terminal 3 Network (T3N)](https://terminal3.io/products/agent-developer-kit).**

Landlords, lenders, marketplaces and HR teams constantly ask people for payslips, bank
statements and passports just to answer simple questions: *Is this person 18+? Do they earn
3× the rent? Is their ID valid?* Every copy of those documents is a liability.

SealedCheck flips it around. The applicant seals their record **once** inside a T3N
hardware enclave (TEE). A verifier types a requirement in plain English. SealedCheck's
agent turns it into yes/no rules and asks the enclave — and gets back **only booleans**.
The agent (and any LLM behind it) never sees a name, date of birth, balance or income.

```
verifier: "The flat is £1,100/month. We need income of 3x the rent, a UK resident, 18+, valid ID."
planner → {min_age:18, residency_in:[GB], id_not_expired:true, min_monthly_income_cents:330000}
enclave → {min_age:true, residency_in:true, id_not_expired:true, min_monthly_income_cents:true}
agent   → ELIGIBLE — meets all 4 requirement(s)
```

## Demo

* **Video (1:40):** [`docs/sealedcheck-demo.mp4`](docs/sealedcheck-demo.mp4) — a real run on T3N testnet.
* **Latest live transcript:** [`docs/demo-output.txt`](docs/demo-output.txt) — written by the
  `sync-and-demo` GitHub Actions workflow on every run (4 questions: 2 eligible, 2 not; the agent's
  write attempt refused with HTTP 403; activity-log entries; agent deleted).

## How it works

```
 Verifier (plain English)
        │
        ▼
 ┌──────────────┐   rules only (no data)   ┌──────────────────────────────┐
 │ SealedCheck  │ ───────────────────────► │ T3 Network – TEE enclave     │
 │ agent        │   invoke(check) signed   │  sealed vault contract       │
 │  • planner   │   with the agent's OWN   │  reads applicant's record    │
 │  • guardrail │   DID / API key          │  returns true/false only     │
 │  • verdict   │ ◄─────────────────────── │  writes tamper-evident log   │
 └──────────────┘        booleans          └──────────────────────────────┘
                                                   ▲
                       applicant seals record once │ grants agent ONLY `check`
```

* **Owner-controlled delegation.** The applicant grants the agent exactly one function
  (`check`) on one contract via `updateMemberDelegation`. `store`/`forget` stay off-limits —
  the demo proves the node refuses an agent write with HTTP 403.
* **Least-privilege, short-lived agents.** Each run mints an org-owned agent DID, funds it with
  a few credits, uses it, and deletes it (`deleteAgent`), so its key stops working immediately.
* **Guardrail on the planner.** Whether rules come from the offline deterministic planner or an
  LLM, `sanitizeRules()` only lets known, well-formed yes/no rules through — an LLM cannot ask
  the vault for a value, only for a comparison.
* **Audit trail.** Every agent call lands in T3N's tamper-evident activity log
  (`getActivityLog`), with `actor` = agent and `on_behalf_of` = applicant.
* **Bring any model.** Set `SEALEDCHECK_LLM_BASE_URL / _API_KEY / _MODEL` for any
  OpenAI-compatible endpoint; with none set, the deterministic planner runs fully offline.

Supported rules (answered inside the enclave): `min_age`, `residency_in`, `nationality_in`,
`kyc_verified`, `id_not_expired`, `employed`, `min_balance_cents`, `min_monthly_income_cents`,
`account_open_min_months`.

## Quick start

```bash
npm install
npm test                                   # planner, guardrail and verdict tests
npx tsx src/cli.ts plan "Customer must be over 21 and living in the UK or Ireland"
```

End-to-end on T3N testnet (needs a free developer key from the
[T3 claim page](https://terminal3.io/products/agent-developer-kit) and Rust):

```bash
rustup target add wasm32-wasip2
npm run build:contract
export T3N_API_KEY=...        # never commit it
npm run demo
```

The demo registers the vault contract, seals a **fictional** applicant
(`examples/applicant.json`), mints and funds an agent, grants it `check`, runs the four
requirements in `examples/requirements.json`, proves the write boundary, prints the activity
log and deletes the agent.

It also runs in GitHub Actions: **Actions → sealedcheck → Run workflow** (uses the
`T3N_API_KEY` repository secret; the output is written to the job summary).

## Repository layout

| path | what |
|---|---|
| `src/planner.ts` | plain-English requirement → vault rules (deterministic, optional LLM) |
| `src/rules.ts` | rule schema + `sanitizeRules()` guardrail |
| `src/verdict.ts` | booleans → human verdict (never invents values) |
| `src/t3n.ts` | Terminal 3 ADK calls: auth, register, store, org/agent, delegation, invoke, activity log |
| `src/demo.ts` | the end-to-end run |
| `src/cli.ts` | `sealedcheck plan "<requirement>"` |
| `contract/` | the sealed vault TEE contract (vendored from Terminal 3's `agent-vault-starter`, Apache-2.0) |
| `policies/` | ready-made requirement presets |

## Roadmap

* Applicant-side web page: sign in with email OTP (`authenticateEmailOtp`), seal your record, and
  share a one-time verifier link that grants `check` for 24 hours.
* Document intake via T3's Private Doc Scanner (passport / payslip → sealed record).
* Verifier API (`createService`) so property portals and HR tools can call SealedCheck directly.

## License

MIT (see `LICENSE`). `contract/` is Apache-2.0 from Terminal 3's agent-vault-starter.
Built for the DoraHacks *Terminal 3 Build+Scale Agent Micro Grant*.
