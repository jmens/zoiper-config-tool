import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import { mergeDevices } from "./config-xml.js";
import { authHeader, baseUrl, fetchAllRegisterDevices, sipServers } from "./sipgate.js";
import type { Env } from "./types.js";

const USAGE = `zoiper-device-import — import all sipgate REGISTER devices of an account into Zoiper5

Usage:
  import --env <dev|live> (--bearer <token> | --api-key <tokenId:token>) [options]

Auth (exactly one required):
  --bearer <token>        OAuth bearer token
  --api-key <id:token>    Personal access token "tokenId:token" (sent as HTTP Basic)

Options:
  --env <dev|live>        Environment (required). Derives API base URL and SIP proxy.
  --config <path>         Path to Config.xml (default: ~/.Zoiper5/Config.xml)
  --domain <host>         Override SIP domain
  --proxy <host>          Override SIP outbound proxy
  --dry-run               Show planned add/update/delete, write nothing
  --force                 Proceed even if Zoiper is running (NOT recommended)
  -h, --help              Show this help

Behavior:
  Fetches all users and their REGISTER devices. Devices are matched into Config.xml by
  SIP username. Accounts of the same numeric account prefix that are no longer returned
  by the API are deleted. Accounts of other sipgate accounts are left untouched.
  Zoiper must be closed (it overwrites Config.xml on exit). A timestamped backup is made.`;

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

function main(): void {
  const { values } = parseArgs({
    options: {
      env: { type: "string" },
      bearer: { type: "string" },
      "api-key": { type: "string" },
      config: { type: "string" },
      domain: { type: "string" },
      proxy: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);
    return;
  }

  const env = values.env as Env | undefined;
  if (env !== "dev" && env !== "live") fail("--env must be 'dev' or 'live'");
  if (!!values.bearer === !!values["api-key"]) fail("provide exactly one of --bearer or --api-key");

  const header = authHeader({ bearer: values.bearer, apiKey: values["api-key"] });
  const base = baseUrl(env);
  const servers = sipServers(env);
  const domain = values.domain ?? servers.domain;
  const proxy = values.proxy ?? servers.proxy;
  const configPath = values.config ?? join(homedir(), ".Zoiper5", "Config.xml");
  const dryRun = values["dry-run"]!;

  if (!dryRun && !values.force && zoiperRunning()) {
    fail("Zoiper is running — close it first (it overwrites Config.xml on exit), or pass --force");
  }

  void run({ base, header, configPath, domain, proxy, dryRun });
}

async function run(o: {
  base: string;
  header: string;
  configPath: string;
  domain: string;
  proxy: string;
  dryRun: boolean;
}): Promise<void> {
  console.log(`Fetching users and REGISTER devices from ${o.base} ...`);
  const devices = await fetchAllRegisterDevices(o.base, o.header);
  console.log(`Found ${devices.length} REGISTER device(s): ${devices.map((d) => d.username).join(", ") || "—"}`);

  const xml = readFileSync(o.configPath, "utf8");
  const { xml: newXml, summary } = mergeDevices(xml, devices, {
    domain: o.domain,
    proxy: o.proxy,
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

  if (o.dryRun) {
    console.log("\n--dry-run: no changes written.");
    return;
  }

  if (!summary.added.length && !summary.updated.length && !summary.deleted.length) {
    console.log("\nNothing to change.");
    return;
  }

  const backup = `${o.configPath}.bak-import-${timestamp()}`;
  copyFileSync(o.configPath, backup);
  writeFileSync(o.configPath, newXml);
  console.log(`\nWritten ${o.configPath} (backup: ${backup}).`);
  console.log("Start Zoiper to register the devices; it will re-encrypt the passwords on save.");
}

main();
