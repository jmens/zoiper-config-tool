import { renderAccount } from "./render.js";
import type { RegisterDevice } from "./types.js";

export interface MergeOptions {
  domain: string;
  proxy: string;
  /** Builds the Zoiper <name> for a device. */
  makeName: (device: RegisterDevice) => string;
  /** Generates a fresh unique <ident> for newly added accounts. */
  genIdent: () => string;
}

export interface MergeSummary {
  added: string[];
  updated: string[];
  deleted: string[];
  /** Number of accounts left untouched (other sipgate accounts). */
  untouched: number;
  /** Set if the active-account pointer pointed at a deleted account and was repointed. */
  repointedActiveTo?: string;
}

export interface MergeResult {
  xml: string;
  summary: MergeSummary;
}

interface ParsedAccount {
  raw: string;
  username: string;
  ident: string;
}

const ACCOUNT_RE = /<account>[\s\S]*?<\/account>/g;

function firstGroup(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1]!.trim() : "";
}

/** Returns the numeric account prefix of a SIP username like "1126461e7" → "1126461", or null. */
export function accountPrefix(username: string): string | null {
  const m = username.match(/^(\d+)e\d+$/);
  return m ? m[1]! : null;
}

function parseAccounts(accountsInner: string): ParsedAccount[] {
  const blocks = accountsInner.match(ACCOUNT_RE) ?? [];
  return blocks.map((raw) => ({
    raw,
    username: firstGroup(raw, "username"),
    ident: firstGroup(raw, "ident"),
  }));
}

interface Section {
  head: string;
  tail: string;
  accountsInner: string;
}

function splitConfig(xml: string): Section {
  const open = xml.indexOf("<accounts>");
  const close = xml.indexOf("</accounts>");
  if (open === -1 || close === -1 || close < open) {
    throw new Error("Config.xml: <accounts>...</accounts> section not found");
  }
  const headEnd = open + "<accounts>".length;
  return {
    head: xml.slice(0, headEnd),
    accountsInner: xml.slice(headEnd, close),
    tail: xml.slice(close),
  };
}

/**
 * Merges the API REGISTER devices into the Zoiper Config.xml.
 *
 * Only accounts whose username prefix matches one of the prefixes present in `devices`
 * are managed: matching devices are updated (ident preserved), missing ones are added,
 * and prefix accounts no longer present in the API are deleted. Accounts of other sipgate
 * accounts are left untouched.
 */
export function mergeDevices(xml: string, devices: RegisterDevice[], opts: MergeOptions): MergeResult {
  const { head, tail, accountsInner } = splitConfig(xml);
  const existing = parseAccounts(accountsInner);

  const managedPrefixes = new Set<string>();
  for (const d of devices) {
    const p = accountPrefix(d.username);
    if (p) managedPrefixes.add(p);
  }

  const apiByUsername = new Map<string, RegisterDevice>();
  for (const d of devices) apiByUsername.set(d.username, d);

  const summary: MergeSummary = { added: [], updated: [], deleted: [], untouched: 0 };
  const deletedIdents = new Set<string>();
  const resultBlocks: string[] = [];
  const seen = new Set<string>();

  for (const acc of existing) {
    const prefix = accountPrefix(acc.username);
    const managed = prefix !== null && managedPrefixes.has(prefix);
    if (!managed) {
      resultBlocks.push(acc.raw);
      summary.untouched++;
      continue;
    }
    const device = apiByUsername.get(acc.username);
    if (device) {
      resultBlocks.push(
        renderAccount({
          ident: acc.ident,
          username: device.username,
          password: device.password,
          name: opts.makeName(device),
          domain: opts.domain,
          proxy: opts.proxy,
        }),
      );
      summary.updated.push(device.username);
      seen.add(device.username);
    } else {
      summary.deleted.push(acc.username);
      if (acc.ident) deletedIdents.add(acc.ident);
    }
  }

  for (const device of devices) {
    if (seen.has(device.username)) continue;
    resultBlocks.push(
      renderAccount({
        ident: opts.genIdent(),
        username: device.username,
        password: device.password,
        name: opts.makeName(device),
        domain: opts.domain,
        proxy: opts.proxy,
      }),
    );
    summary.added.push(device.username);
    seen.add(device.username);
  }

  let newHead = head;
  if (deletedIdents.size > 0) {
    // The active-account pointer in <general> is a self-contained <account>IDENT</account>.
    const pointer = newHead.match(/<account>([^<>\s]+)<\/account>/);
    if (pointer && deletedIdents.has(pointer[1]!)) {
      const survivingIdent = resultBlocks
        .map((b) => firstGroup(b, "ident"))
        .find((id) => id.length > 0);
      const replacement = survivingIdent ?? "";
      newHead = newHead.replace(pointer[0], `<account>${replacement}</account>`);
      summary.repointedActiveTo = replacement;
    }
  }

  const newInner = `\n    ${resultBlocks.join("\n    ")}\n  `;
  return { xml: `${newHead}${newInner}${tail}`, summary };
}
