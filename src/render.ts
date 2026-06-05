import { ACCOUNT_TEMPLATE } from "./account-template.js";

export interface RenderParams {
  ident: string;
  username: string;
  /** Plaintext password — written single-line so no trailing newline leaks into the value. */
  password: string;
  name: string;
  domain: string;
  proxy: string;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Renders a single <account>...</account> block from the known-good template. */
export function renderAccount(p: RenderParams): string {
  return ACCOUNT_TEMPLATE.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    switch (key) {
      case "IDENT":
        return escapeXml(p.ident);
      case "NAME":
        return escapeXml(p.name);
      case "USERNAME":
        return escapeXml(p.username);
      case "PASSWORD":
        return escapeXml(p.password);
      case "DOMAIN":
        return escapeXml(p.domain);
      case "PROXY":
        return escapeXml(p.proxy);
      default:
        throw new Error(`Unknown template placeholder: {{${key}}}`);
    }
  });
}
