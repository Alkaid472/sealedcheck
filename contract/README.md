# contract/ — the sealed vault TEE contract

This folder is a vendored copy of Terminal 3's open-source
[`agent-vault-starter`](https://github.com/Terminal-3/agent-vault-starter)
(Apache-2.0, see `LICENSE` and `NOTICE` in this folder). SealedCheck registers it on
the T3 Network under the tail `sealedcheck`.

It exposes three functions:

| function | who may call | what it does |
|---|---|---|
| `store`  | the applicant, for themselves | validates and seals their record in `z:<tid>:vault` |
| `check`  | the applicant, or an agent they granted | answers eligibility rules with `true` / `false` only |
| `forget` | the applicant, for themselves | deletes their record |

Build: `rustup target add wasm32-wasip2 && cargo build --target wasm32-wasip2 --release`
→ `target/wasm32-wasip2/release/agent_vault_starter.wasm`.
