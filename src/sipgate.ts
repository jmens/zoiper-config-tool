import type { Env, RegisterDevice, SipgateUser } from "./types.js";

export interface AuthInput {
  bearer?: string;
  apiKey?: string;
}

/** Builds the Authorization header value from either a bearer token or an api-key (tokenId:token). */
export function authHeader(auth: AuthInput): string {
  if (auth.bearer) return `Bearer ${auth.bearer}`;
  if (auth.apiKey) return `Basic ${Buffer.from(auth.apiKey, "utf8").toString("base64")}`;
  throw new Error("No credentials: provide --bearer or --api-key");
}

export function baseUrl(env: Env): string {
  return env === "dev" ? "https://api.dev.sipgate.com/v2" : "https://api.sipgate.com/v2";
}

/**
 * SIP server/proxy per environment. The API's own outboundProxy field is unreliable
 * for dev (returns sipgate.de while proxy.dev.sipgate.de is required), so it is derived here.
 */
export function sipServers(env: Env): { domain: string; proxy: string } {
  return env === "dev"
    ? { domain: "sipgate.de", proxy: "proxy.dev.sipgate.de" }
    : { domain: "sipgate.de", proxy: "sipgate.de" };
}

async function getJson<T>(url: string, header: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json", authorization: header } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GET ${url} failed: ${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 300)}` : ""}`);
  }
  return (await res.json()) as T;
}

export async function fetchUsers(base: string, header: string): Promise<SipgateUser[]> {
  const data = await getJson<{ items: SipgateUser[] }>(`${base}/users`, header);
  return data.items;
}

export async function fetchRegisterDevices(
  base: string,
  header: string,
  user: SipgateUser,
): Promise<RegisterDevice[]> {
  type DeviceItem = {
    alias?: string;
    credentials?: { username?: string; password?: string };
  };
  const data = await getJson<{ items: DeviceItem[] }>(
    `${base}/${user.id}/devices?type=register`,
    header,
  );
  const ownerName = `${user.firstname ?? ""} ${user.lastname ?? ""}`.trim();
  const devices: RegisterDevice[] = [];
  for (const item of data.items) {
    const username = item.credentials?.username;
    const password = item.credentials?.password;
    if (!username || !password) continue;
    devices.push({ username, password, alias: item.alias ?? "", ownerName });
  }
  return devices;
}

/** Fetches every REGISTER device across all users of the account. */
export async function fetchAllRegisterDevices(base: string, header: string): Promise<RegisterDevice[]> {
  const users = await fetchUsers(base, header);
  const all: RegisterDevice[] = [];
  for (const user of users) {
    all.push(...(await fetchRegisterDevices(base, header, user)));
  }
  // Dedupe by SIP username (a device belongs to exactly one user, but be defensive).
  const seen = new Set<string>();
  return all.filter((d) => (seen.has(d.username) ? false : (seen.add(d.username), true)));
}
