// End-to-end SealedCheck run on the Terminal 3 Network (testnet):
//  1. register the sealed-vault TEE contract   (developer)
//  2. applicant seals their record              (data owner)
//  3. mint + fund a short-lived agent, grant it ONLY `check`
//  4. the agent answers plain-English eligibility questions with yes/no from the enclave
//  5. prove the boundary (agent cannot write) and show the tamper-evident activity log
//  6. delete the agent
import { readFile } from "node:fs/promises";
import { plan } from "./planner.js";
import { describeRules } from "./rules.js";
import { verdict } from "./verdict.js";
import * as T from "./t3n.js";

const WASM = process.env.SEALEDCHECK_WASM || "contract/target/wasm32-wasip2/release/agent_vault_starter.wasm";
const short = (d: string) => d.replace(/^(did:t3n:.{6}).*(.{4})$/, "$1…$2");
const step = (s: string) => console.log(`\n━━ ${s}`);

const o = await T.connectOwner();
step("1. Owner signed in to T3N " + T.ENV);
console.log("tenant DID:", short(o.tenantDid), "| balance:", await T.balance(o), "credits");

step("2. Sealed vault contract");
console.log(await T.ensureContract(o, WASM));
const version = await T.contractVersion(o);

step("3. Applicant seals their record inside the enclave");
const record = JSON.parse(await readFile("examples/applicant.json", "utf8"));
console.log("store →", JSON.stringify(await T.storeRecord(o, record)));
console.log("(the record never leaves the TEE; nothing below can read it)");

step("4. Mint a least-privilege agent and grant it ONLY `check`");
const orgDid = await T.ensureOrg(o);
const swept = await T.sweepStaleAgents(o, orgDid);
if (swept) console.log(`(removed ${swept} stale agent(s) from interrupted runs)`);
const CREDITS = Number(process.env.SEALEDCHECK_AGENT_CREDITS || 40);
const agent = await T.createAgent(o, orgDid, CREDITS);
await T.grantCheck(o, agent.agentDid);
console.log("org:", short(orgDid), "| agent:", short(agent.agentDid), `| funded ${CREDITS} credits | grant: check only`);

let exitCode = 0;
try {

const reqs: string[] = JSON.parse(await readFile(process.env.SEALEDCHECK_REQUIREMENTS || "examples/requirements.json", "utf8"));
for (const [i, req] of reqs.entries()) {
  step(`5.${i + 1} Verifier asks: "${req}"`);
  const { rules, planner } = await plan(req);
  console.log(`planner (${planner}) → rules:`, JSON.stringify(rules));
  console.log("   asking the enclave:", describeRules(rules).join(" · "));
  let res;
  try {
    res = await T.agentCheck(o, agent.apiKey, rules, version);
  } catch (err: any) {
    if (err?.reason !== "insufficient_credit") throw err;
    console.log(`   (agent out of credit — owner tops it up with ${CREDITS} more and retries)`);
    await T.topUp(o, agent.agentDid, CREDITS);
    res = await T.agentCheck(o, agent.apiKey, rules, version);
  }
  console.log("enclave answered:", JSON.stringify(res.answers));
  console.log("⇒", verdict(rules, res.answers).text);
}

step("6. Boundary test: the agent tries to overwrite the record");
console.log(await T.agentTryStore(o, agent.apiKey, version));

step("7. Tamper-evident activity log (latest entries)");
for (const e of await T.activity(o, 8)) {
  console.log(`#${e.seq_no} ${e.caller_type} ${short(e.actor)} for ${short(e.on_behalf_of)} ${e.function} ${e.outcome} ${e.custom ? JSON.stringify(e.custom) : ""} hash=${e.hash.slice(0, 12)}…`);
}

} catch (err: any) {
  exitCode = 1;
  console.log("ERROR:", err?.message, err?.reason ?? "");
} finally {
  step("8. Cleanup: delete the short-lived agent (its key stops working immediately)");
  console.log(JSON.stringify(await T.deleteAgent(o, orgDid, agent.agentDid)));
  console.log("owner balance now:", await T.balance(o), "credits");
}
process.exit(exitCode);
