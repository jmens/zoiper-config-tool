import { describe, expect, it } from "vitest";
import { authHeader, baseUrl, sipServers } from "./sipgate.js";

describe("authHeader", () => {
  it("should_build_bearer_header", () => {
    expect(authHeader({ bearer: "abc" })).toBe("Bearer abc");
  });

  it("should_base64_encode_api_key_for_basic_auth", () => {
    const expected = `Basic ${Buffer.from("tok-id:secret", "utf8").toString("base64")}`;
    expect(authHeader({ apiKey: "tok-id:secret" })).toBe(expected);
  });

  it("should_throw_without_credentials", () => {
    expect(() => authHeader({})).toThrow();
  });
});

describe("baseUrl", () => {
  it("should_use_dev_host_for_dev", () => {
    expect(baseUrl("dev")).toBe("https://api.dev.sipgate.com/v2");
  });

  it("should_use_prod_host_for_live", () => {
    expect(baseUrl("live")).toBe("https://api.sipgate.com/v2");
  });
});

describe("sipServers", () => {
  it("should_use_dev_proxy_for_dev", () => {
    expect(sipServers("dev")).toEqual({ domain: "sipgate.de", proxy: "proxy.dev.sipgate.de" });
  });

  it("should_use_sipgate_de_proxy_for_live", () => {
    expect(sipServers("live")).toEqual({ domain: "sipgate.de", proxy: "sipgate.de" });
  });
});
