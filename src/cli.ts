import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import { deleteAccountDevices, mergeDevices } from "./config-xml.js";
import { authHeader, baseUrl, fetchAllRegisterDevices, sipServers } from "./sipgate.js";
import type { Env } from "./types.js";

const USAGE = `zoiper-device-import — manage a sipgate account's REGISTER devices in Zoiper5

Usage:
  import --env <dev|live> (--bearer <token> | --api-key <tokenId:token>) [options]
  delete --account <prefix> [options]

Commands:
  import   Sync all REGISTER devices of the account from the sipgate API into Config.xml
           (add new, update existing, delete prefix accounts no longer returned by the API).
  delete   Remove every Zoiper account of a numeric account prefix from Config.xml.

Auth (import only, exactly one required):
  --bearer <token>        OAuth bearer token
  --api-key <id:token>    Personal access token "tokenId:token" (sent as HTTP Basic)

Options:
  --env <dev|live>        Environment (import). Derives API base URL and SIP proxy.
  --account <prefix>      Numeric account id (delete), e.g. 1126461
  --config <path>         Path to Config.xml (default: ~/.Zoiper5/Config.xml)
  --domain <host>         Override SIP domain (import)
  --proxy <host>          Override SIP outbound proxy (import)
  --dry-run               Show the plan, write nothing
  --force                 Proceed even if Zoiper is running (NOT recommended)
  -h, --help              Show this help

Zoiper must be closed (it overwrites Config.xml on exit). A timestamped backup is made.`;

type Values = ReturnType<typeof parseCli>["values"];

function fail(msg: string): never {
  console.error(`error: ${msg}\n`);
  console.error(USAGE);
  process.exit(1);
}

function zoiperRunning(): boolean {
  try {
    execFileSync("pgrep", ["-i", "zoiper"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function timestamp(): string {
  return new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

function defaultConfigPath(): string {
  return join(homedir(), ".Zoiper5", "Config.xml");
}

function guardZoiper(dryRun: boolean, force: boolean): void {
  if (!dryRun && !force && zoiperRunning()) {
    fail("Zoiper is running — close it first (it overwrites Config.xml on exit), or pass --force");
  }
}

function writeConfig(configPath: string, newXml: string, tag: string): string {
  const backup = `${configPath}.bak-${tag}-${timestamp()}`;
  copyFileSync(configPath, backup);
  writeFileSync(configPath, newXml);
  return backup;
}

function parseCli() {
  return parseArgs({
    allowPositionals: true,
    options: {
      env: { type: "string" },
      bearer: { type: "string" },
      "api-key": { type: "string" },
      account: { type: "string" },
      config: { type: "string" },
      domain: { type: "string" },
      proxy: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
}

function main(): void {
  const { values, positionals } = parseCli();
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const command = positionals[0] ?? "import";
  switch (command) {
    case "import":
      void importCommand(values);
      return;
    case "delete":
      deleteCommand(values);
      return;
    default:
      fail(`unknown command '${command}' (expected 'import' or 'delete')`);
  }
}

async function importCommand(values: Values): Promise<void> {
  const env = values.env as Env | undefined;
  if (env !== "dev" && env !== "live") fail("import: --env must be 'dev' or 'live'");
  if (!!values.bearer === !!values["api-key"]) fail("import: provide exactly one of --bearer or --api-key");

  const header = authHeader({ bearer: values.bearer, apiKey: values["api-key"] });
  const base = baseUrl(env);
  const servers = sipServers(env);
  const domain = values.domain ?? servers.domain;
  const proxy = values.proxy ?? servers.proxy;
  const configPath = values.config ?? defaultConfigPath();
  const dryRun = values["dry-run"]!;

  guardZoiper(dryRun, values.force!);

  console.log(`Fetching users and REGISTER devices from ${base} ...`);
  const devices = await fetchAllRegisterDevices(base, header);
  console.log(`Found ${devices.length} REGISTER device(s): ${devices.map((d) => d.username).join(", ") || "—"}`);

  const xml = readFileSync(configPath, "utf8");
  const { xml: newXml, summary } = mergeDevices(xml, devices, {
    domain,
    proxy,
    makeName: (d) => (d.ownerName ? `${d.username} - ${d.ownerName}` : d.username),
    genIdent: () => `Z${randomBytes(12).toString("hex")}`,
  });

  console.log("\nPlan:");
  console.log(`  add:       ${summary.added.join(", ") || "—"}`);
  console.log(`  update:    ${summary.updated.join(", ") || "—"}`);
  console.log(`  delete:    ${summary.deleted.join(", ") || "—"}`);
  console.log(`  untouched: ${summary.untouched} (other accounts)`);
  if (summary.repointedActiveTo !== undefined) {
    console.log(`  active account repointed to: ${summary.repointedActiveTo || "(none left)"}`);
  }

  if (dryRun) {
    console.log("\n--dry-run: no changes written.");
    return;
  }
  if (!summary.added.length && !summary.updated.length && !summary.deleted.length) {
    console.log("\nNothing to change.");
    return;
  }

  const backup = writeConfig(configPath, newXml, "import");
  console.log(`\nWritten ${configPath} (backup: ${backup}).`);
  console.log("Start Zoiper to register the devices; it will re-encrypt the passwords on save.");
}

function deleteCommand(values: Values): void {
  const account = values.account;
  if (!account) fail("delete: --account <prefix> is required");
  if (!/^\d+$/.test(account)) fail("delete: --account must be a numeric account id (e.g. 1126461)");

  const configPath = values.config ?? defaultConfigPath();
  const dryRun = values["dry-run"]!;

  guardZoiper(dryRun, values.force!);

  const xml = readFileSync(configPath, "utf8");
  const { xml: newXml, summary } = deleteAccountDevices(xml, account);

  console.log(`Account ${account}:`);
  console.log(`  delete:    ${summary.deleted.join(", ") || "—"}`);
  console.log(`  untouched: ${summary.untouched} (other accounts)`);
  if (summary.repointedActiveTo !== undefined) {
    console.log(`  active account repointed to: ${summary.repointedActiveTo || "(none left)"}`);
  }

  if (dryRun) {
    console.log("\n--dry-run: no changes written.");
    return;
  }
  if (!summary.deleted.length) {
    console.log("\nNothing to change.");
    return;
  }

  const backup = writeConfig(configPath, newXml, "delete");
  console.log(`\nWritten ${configPath} (backup: ${backup}).`);
}

main();
