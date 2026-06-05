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

export interface DeleteSummary {
  deleted: string[];
  /** Number of accounts left untouched (other accounts). */
  untouched: number;
  repointedActiveTo?: string;
}

export interface DeleteResult {
  xml: string;
  summary: DeleteSummary;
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

/** Re-renders the inner content of <accounts> from a list of account blocks. */
function assembleInner(blocks: string[]): string {
  return blocks.length ? `\n    ${blocks.join("\n    ")}\n  ` : "\n  ";
}

/**
 * Repoints the active-account pointer in <general> if it referenced a deleted account.
 * The pointer is a self-contained <account>IDENT</account>; SIP accounts have child elements.
 */
function repointActive(
  head: string,
  deletedIdents: Set<string>,
  survivingBlocks: string[],
): { head: string; repointedTo?: string } {
  if (deletedIdents.size === 0) return { head };
  const pointer = head.match(/<account>([^<>\s]+)<\/account>/);
  if (!pointer || !deletedIdents.has(pointer[1]!)) return { head };
  const survivingIdent = survivingBlocks.map((b) => firstGroup(b, "ident")).find((id) => id.length > 0) ?? "";
  return { head: head.replace(pointer[0], `<account>${survivingIdent}</account>`), repointedTo: survivingIdent };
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
  const section = splitConfig(xml);
  const existing = parseAccounts(section.accountsInner);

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

  const { head, repointedTo } = repointActive(section.head, deletedIdents, resultBlocks);
  if (repointedTo !== undefined) summary.repointedActiveTo = repointedTo;

  return { xml: `${head}${assembleInner(resultBlocks)}${section.tail}`, summary };
}

/**
 * Deletes every Zoiper account belonging to the given numeric account prefix
 * (e.g. "1126461" removes 1126461e2, 1126461e7, ...). Accounts of other prefixes
 * are left untouched. The active-account pointer is repointed if it referenced a
 * deleted account.
 */
export function deleteAccountDevices(xml: string, prefix: string): DeleteResult {
  const section = splitConfig(xml);
  const existing = parseAccounts(section.accountsInner);

  const summary: DeleteSummary = { deleted: [], untouched: 0 };
  const deletedIdents = new Set<string>();
  const resultBlocks: string[] = [];

  for (const acc of existing) {
    if (accountPrefix(acc.username) === prefix) {
      summary.deleted.push(acc.username);
      if (acc.ident) deletedIdents.add(acc.ident);
    } else {
      resultBlocks.push(acc.raw);
      summary.untouched++;
    }
  }

  const { head, repointedTo } = repointActive(section.head, deletedIdents, resultBlocks);
  if (repointedTo !== undefined) summary.repointedActiveTo = repointedTo;

  return { xml: `${head}${assembleInner(resultBlocks)}${section.tail}`, summary };
}
