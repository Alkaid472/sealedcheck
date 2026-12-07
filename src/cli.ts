#!/usr/bin/env node
// sealedcheck plan "<requirement>"  → show the yes/no rules that would be asked (offline, no data)
import { plan } from "./planner.js";
import { describeRules } from "./rules.js";

const [cmd, ...rest] = process.argv.slice(2);
if (cmd !== "plan" || !rest.length) {
  console.log('usage: sealedcheck plan "<plain-English requirement>"\n       npm run demo   (end-to-end on T3N testnet; needs T3N_API_KEY)');
  process.exit(cmd ? 1 : 0);
}
const { rules, planner } = await plan(rest.join(" "));
console.log(JSON.stringify({ planner, rules }, null, 2));
console.log("questions the enclave will answer:\n - " + describeRules(rules).join("\n - "));
