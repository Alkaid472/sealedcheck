// Thin wrapper over the Terminal 3 ADK (@terminal3/t3n-sdk).
import { readFile } from "node:fs/promises";
import {
  T3nClient,
  TenantClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  getNodeUrl,
  getContractVersion,
  createOrgDataClientFromSession,
  fanOutGrant,
  invoke,
  toBaseUnits,
  formatTokens,
  type BoundGrant,
} from "@terminal3/t3n-sdk";
import type { Rules } from "./rules.js";

export const ENV = (process.env.T3N_ENV as "testnet" | "production") || "testnet";
export const CONTRACT_TAIL = process.env.SEALEDCHECK_CONTRACT_TAIL || "sealedcheck";
export const CONTRACT_VERSION = process.env.SEALEDCHECK_CONTRACT_VERSION || "0.1.0";
const MAP_TAIL = "vault"; // the contract reads/writes z:<tid>:vault

export interface Owner {
  t3n: T3nClient;
  tenant: TenantClient;
  tenantDid: string;
  contractName: string;
}

/** Sign in as the data owner / developer with T3N_API_KEY (never logged). */
export async function connectOwner(): Promise<Owner> {
  const key = process.env.T3N_API_KEY;
  if (!key) throw new Error("T3N_API_KEY is not set");
  setEnvironment(ENV);
  const wasmComponent = await loadWasmComponent();
  const address = eth_get_address(key);
  const t3n = new T3nClient({
    trustAnchor: await resolveTrustAnchor(ENV),
    wasmComponent,
    handlers: { EthSign: metamask_sign(address, undefined, key) },
  });
  await t3n.handshake();
  const tenantDid = (await t3n.authenticate(createEthAuthInput(address))).value;
  const tenant = new TenantClient({ t3n, baseUrl: getNodeUrl(), tenantDid });
  await tenant.tenant.me();
  const contractName = `z:${tenantDid.slice("did:t3n:".length)}:${CONTRACT_TAIL}`;
  return { t3n, tenant, tenantDid, contractName };
}

export async function balance(o: Owner): Promise<string> {
  return formatTokens((await o.t3n.getBalance()).available);
}

/** Register the vault contract (idempotent) and point the private map at it. */
export async function ensureContract(o: Owner, wasmPath: string): Promise<string> {
  try {
    const { contract_id } = await o.tenant.contracts.register({
      tail: CONTRACT_TAIL,
      version: CONTRACT_VERSION,
      wasm: await readFile(wasmPath),
    });
    const acl = { writers: { only: [contract_id] }, readers: { only: [contract_id] } };
    try {
      await o.tenant.maps.create({ tail: MAP_TAIL, visibility: "private", ...acl } as any);
    } catch (err) {
      if (!/already.?exists/i.test(String((err as Error).message))) throw err;
      await o.tenant.maps.update(MAP_TAIL, acl as any);
    }
    return `registered ${o.contractName}@${CONTRACT_VERSION} (contract id ${contract_id}); private map z:…:${MAP_TAIL} readable only by it`;
  } catch (err) {
    if (/not higher than current version|already registered/i.test(String((err as Error).message)))
      return `${o.contractName}@${CONTRACT_VERSION} already registered`;
    throw err;
  }
}

export async function contractVersion(o: Owner): Promise<string> {
  return getContractVersion(getNodeUrl(), o.contractName);
}

/** The applicant seals their own record (a self call — needs no grant). */
export async function storeRecord(o: Owner, record: unknown) {
  return o.t3n.executeAndDecode({
    contract_id: o.contractName,
    contract_version: await contractVersion(o),
    function_name: "store",
    input: record,
  } as any);
}

export async function ensureOrg(o: Owner, name = "SealedCheck"): Promise<string> {
  const orgs = await o.t3n.myOrgs();
  if (orgs.length) return orgs[0].value;
  return (await o.t3n.createOrganisation(name)).value;
}

/** Mint a short-lived, least-privilege agent and fund it from the owner. */
export async function createAgent(o: Owner, orgDid: string, credits: number) {
  const a = await o.t3n.createAgent(orgDid, `SealedCheck agent ${new Date().toISOString().slice(0, 16)}`);
  await o.t3n.fundAgent(a.agentDid.value, toBaseUnits(credits), { note: "sealedcheck run" });
  return { agentDid: a.agentDid.value, apiKey: a.apiKey };
}

/** The applicant grants the agent ONE function: check. */
export async function grantCheck(o: Owner, agentDid: string) {
  await o.t3n.updateMemberDelegation(
    fanOutGrant<BoundGrant>(
      { grantee: agentDid, contract_id: o.contractName, scopes: [], allowed_hosts: [] } as any,
      ["check"],
    ),
  );
}

/** Top up an agent (e.g. after an insufficient_credit refusal). */
export async function topUp(o: Owner, agentDid: string, credits: number) {
  await o.t3n.fundAgent(agentDid, toBaseUnits(credits), { note: "sealedcheck top-up" });
}

/** Delete SealedCheck agents left over from interrupted runs (best effort). */
export async function sweepStaleAgents(o: Owner, orgDid: string): Promise<number> {
  try {
    const od = createOrgDataClientFromSession(o.t3n, getNodeUrl());
    const { agents } = await od.listAgents({ orgDid } as any);
    let n = 0;
    for (const a of agents.filter((a: any) => /^SealedCheck agent/.test(a.name))) {
      await o.t3n.deleteAgent(orgDid, a.did).then(() => n++).catch(() => {});
    }
    return n;
  } catch {
    return 0;
  }
}

/** The agent's only power: ask yes/no questions about the applicant. */
export async function agentCheck(o: Owner, agentKey: string, rules: Rules, version: string) {
  return invoke<{ answers: Record<string, boolean> }>({
    baseUrl: getNodeUrl(),
    apiKey: agentKey,
    request: {
      contract_id: o.contractName,
      contract_version: version,
      function_name: "check",
      pii_did: o.tenantDid,
      input: { rules },
    },
  } as any);
}

/** Try something the agent was NOT granted — must be refused by the node. */
export async function agentTryStore(o: Owner, agentKey: string, version: string): Promise<string> {
  try {
    await invoke({
      baseUrl: getNodeUrl(),
      apiKey: agentKey,
      request: { contract_id: o.contractName, contract_version: version, function_name: "store", pii_did: o.tenantDid, input: {} },
    } as any);
    return "UNEXPECTED: store succeeded";
  } catch (err: any) {
    return `refused by T3N (HTTP ${err?.status ?? "?"}) — agent was never granted 'store'`;
  }
}

export async function activity(o: Owner, limit = 10) {
  const page = await o.t3n.getActivityLog({ limit } as any);
  return page.entries;
}

export async function deleteAgent(o: Owner, orgDid: string, agentDid: string) {
  return o.t3n.deleteAgent(orgDid, agentDid);
}
