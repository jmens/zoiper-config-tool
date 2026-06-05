# zoiper-device-import

CLI that imports all sipgate **REGISTER** devices of an account into Zoiper5's `Config.xml`.

It fetches every user and their register devices from the sipgate API, then reconciles them
into `Config.xml`:

- **add** devices not yet present in Zoiper,
- **update** existing ones (SIP password and display name; the Zoiper `ident` is preserved),
- **delete** accounts of the *same* numeric account prefix that the API no longer returns.

Accounts belonging to other sipgate accounts are left untouched.

## Commands

| Command | Purpose |
| --- | --- |
| `import` | Sync an account's REGISTER devices from the sipgate API into `Config.xml`. |
| `delete` | Remove **all** Zoiper accounts of a numeric account prefix from `Config.xml` (local only, no API call). |

## Requirements

- Node ≥ 18 (uses the global `fetch`).
- **Zoiper must be closed** during the import — it overwrites `Config.xml` from memory on exit
  and re-reads it on start.

## Install

```bash
cd zoiper-device-import
npm install
```

## Quick start

```bash
# 1. Close Zoiper.
# 2. Preview what would change (writes nothing):
npm run import -- --env dev --bearer "<token>" --dry-run

# 3. Run it for real:
npm run import -- --env dev --bearer "<token>"

# 4. Start Zoiper — the devices register and Zoiper re-encrypts the passwords.
```

### Delete all phones of an account

Removes every Zoiper account of the given numeric prefix from `Config.xml` (no API call):

```bash
# Close Zoiper first.
npm run delete -- --account 1126461 --dry-run   # preview
npm run delete -- --account 1126461              # apply
```

```text
Account 1126461:
  delete:    1126461e7, 1126461e2, 1126461e8
  untouched: 8 (other accounts)
  active account repointed to: Z8a5043452d08f642108246e

Written /home/you/.Zoiper5/Config.xml (backup: /home/you/.Zoiper5/Config.xml.bak-delete-20260605153000).
```

## Authentication

Exactly one of the two is required:

| Flag | Header sent | Notes |
| --- | --- | --- |
| `--bearer <token>` | `Authorization: Bearer <token>` | OAuth bearer token. |
| `--api-key <tokenId>:<token>` | `Authorization: Basic <base64>` | sipgate personal access token. Pass it as the single string `tokenId:token`; the tool base64-encodes it. |

```bash
npm run import -- --env live --api-key "abcd1234:my-secret-token"
```

## Options

| Flag | Default | Description |
| --- | --- | --- |
| `--env <dev\|live>` | — (**required for `import`**) | Environment. Derives the API base URL and the SIP proxy. |
| `--bearer <token>` | — | `import`: OAuth bearer token (mutually exclusive with `--api-key`). |
| `--api-key <id:token>` | — | `import`: personal access token, sent as HTTP Basic. |
| `--account <prefix>` | — (**required for `delete`**) | Numeric account id whose accounts to delete, e.g. `1126461`. |
| `--config <path>` | `~/.Zoiper5/Config.xml` | Path to the Zoiper config file. |
| `--domain <host>` | from `--env` | Override the SIP domain. |
| `--proxy <host>` | from `--env` | Override the SIP outbound proxy. |
| `--dry-run` | off | Print the add/update/delete plan and exit without writing. |
| `--force` | off | Proceed even if Zoiper is running (**not recommended** — changes get overwritten). |
| `-h`, `--help` | — | Show usage. |

### Environment mapping

| env | API base | SIP domain | outbound proxy |
| --- | --- | --- | --- |
| `dev` | `https://api.dev.sipgate.com/v2` | `sipgate.de` | `proxy.dev.sipgate.de` |
| `live` | `https://api.sipgate.com/v2` | `sipgate.de` | `sipgate.de` |

The proxy is derived from `--env`, **not** from the API's `outboundProxy` field — that field is
unreliable for dev (it returns `sipgate.de` while `proxy.dev.sipgate.de` is actually required).
Use `--domain` / `--proxy` to override.

## Example output

```text
Fetching users and REGISTER devices from https://api.dev.sipgate.com/v2 ...
Found 3 REGISTER device(s): 1126461e7, 1126461e2, 1126461e8

Plan:
  add:       —
  update:    1126461e7, 1126461e2, 1126461e8
  delete:    —
  untouched: 8 (other accounts)

Written /home/you/.Zoiper5/Config.xml (backup: /home/you/.Zoiper5/Config.xml.bak-import-20260605113243).
Start Zoiper to register the devices; it will re-encrypt the passwords on save.
```

## How it works

1. `GET /users` lists every user of the account; for each, `GET /{userId}/devices?type=register`
   returns its register devices with `credentials.username` (the SIP id, e.g. `1126461e7`) and
   `credentials.password` (plaintext).
2. The **account scope** is the set of numeric prefixes seen in those usernames
   (`1126461e7` → `1126461`). Only accounts with a matching prefix are managed; anything else in
   `Config.xml` is left alone.
3. Each device is matched into `Config.xml` by SIP username: present → updated (ident kept),
   absent → added (new ident). Managed-prefix accounts not returned by the API are deleted.
4. If the active-account pointer points at a deleted account, it is repointed to a surviving one.

## Safety

- A timestamped backup `Config.xml.bak-import-<UTC>` is written before any change.
- `--dry-run` shows the plan without touching the file.
- The tool refuses to run while Zoiper is running (override with `--force`).
- If the API returns **zero** devices (e.g. wrong scope), nothing is deleted — it reports
  "Nothing to change" instead of wiping accounts.

## Notes

- Passwords are written as **single-line plaintext** into `<password>`. Zoiper accepts plaintext
  and re-encrypts on its next save. A trailing newline inside the element would otherwise become
  part of the password and break authentication.
- The encryption Zoiper uses is non-deterministic, so encrypted passwords cannot be precomputed —
  plaintext input is the supported path.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `401 Unauthorized` | Token expired or mistyped (a single altered character breaks the JWT signature). Get a fresh token. |
| Devices don't register after import | Make sure Zoiper was **closed** during the import; otherwise it overwrote the file on exit. Re-run with Zoiper closed. |
| Account deleted unexpectedly | Its prefix matched the account scope but it wasn't returned by the API. Confirm the device still exists in sipgate. |

## Develop

```bash
npm test          # vitest (merge/reconcile + render + auth logic)
npm run typecheck # tsc --noEmit
```

Layout:

- `src/sipgate.ts` — auth header, env mapping, API client.
- `src/config-xml.ts` — `mergeDevices()`, the pure reconcile logic (add/update/delete, scoping, repoint).
- `src/render.ts` + `src/account-template.ts` — renders an `<account>` block from a known-good template.
- `src/cli.ts` — argument parsing, Zoiper guard, backup, orchestration.
