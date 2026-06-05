import { describe, expect, it } from "vitest";
import { renderAccount } from "./render.js";

const base = {
  ident: "ZABC",
  username: "1126461e7",
  password: "pw7",
  name: "1126461e7 - Foo Bar",
  domain: "sipgate.de",
  proxy: "proxy.dev.sipgate.de",
};

describe("renderAccount", () => {
  it("should_leave_no_unresolved_placeholders", () => {
    expect(renderAccount(base)).not.toMatch(/\{\{/);
  });

  it("should_write_password_on_a_single_line", () => {
    expect(renderAccount(base)).toContain("<password>pw7</password>");
  });

  it("should_set_username_and_auth_username", () => {
    const xml = renderAccount(base);
    expect(xml).toContain("<username>1126461e7</username>");
    expect(xml).toContain("<SIP_auth_username>1126461e7</SIP_auth_username>");
  });

  it("should_set_domain_and_proxy", () => {
    const xml = renderAccount(base);
    expect(xml).toContain("<SIP_domain>sipgate.de</SIP_domain>");
    expect(xml).toContain("<SIP_outbound_proxy>proxy.dev.sipgate.de</SIP_outbound_proxy>");
  });

  it("should_xml_escape_the_name", () => {
    const xml = renderAccount({ ...base, name: "A & B <x>" });
    expect(xml).toContain("<name>A &amp; B &lt;x&gt;</name>");
  });
});
