import { describe, expect, it } from "vitest";
import { accountPrefix, deleteAccountDevices, mergeDevices, type MergeOptions } from "./config-xml.js";
import type { RegisterDevice } from "./types.js";

function fixture(activeIdent: string): string {
  return `<?xml version="1.0"?>
<options>
  <general>
    <account>${activeIdent}</account>
  </general>
  <accounts>
    <account>
      <ident>IDENT_E7</ident>
      <name>old e7</name>
      <username>1126461e7</username>
      <password>OLDENC==</password>
      <SIP_auth_username>1126461e7</SIP_auth_username>
    </account>
    <account>
      <ident>IDENT_E2</ident>
      <name>old e2</name>
      <username>1126461e2</username>
      <password>OLDE2==</password>
      <SIP_auth_username>1126461e2</SIP_auth_username>
    </account>
    <account>
      <ident>IDENT_FOREIGN</ident>
      <name>foreign</name>
      <username>3924186e5</username>
      <password>FOREIGN==</password>
      <SIP_auth_username>3924186e5</SIP_auth_username>
    </account>
  </accounts>
  <sip_options><port>5060</port></sip_options>
</options>`;
}

function makeOpts(): MergeOptions {
  let n = 0;
  return {
    domain: "sipgate.de",
    proxy: "proxy.dev.sipgate.de",
    makeName: (d) => `${d.username} - ${d.ownerName}`,
    genIdent: () => `ZNEW${++n}`,
  };
}

const device = (username: string, password: string, ownerName: string): RegisterDevice => ({
  username,
  password,
  ownerName,
  alias: "alias",
});

describe("accountPrefix", () => {
  it("should_extract_numeric_prefix_for_sip_username", () => {
    expect(accountPrefix("1126461e7")).toBe("1126461");
  });

  it("should_return_null_for_non_matching_username", () => {
    expect(accountPrefix("ContactServiceLocal")).toBeNull();
  });
});

describe("mergeDevices add/update/delete", () => {
  const devices = [device("1126461e7", "pw7", "Foo Bar"), device("1126461e8", "pw8", "Baz Qux")];
  const result = mergeDevices(fixture("IDENT_E7"), devices, makeOpts());

  it("should_update_existing_matching_device", () => {
    expect(result.summary.updated).toEqual(["1126461e7"]);
  });

  it("should_add_new_device_from_api", () => {
    expect(result.summary.added).toEqual(["1126461e8"]);
  });

  it("should_delete_managed_account_not_in_api", () => {
    expect(result.summary.deleted).toEqual(["1126461e2"]);
  });

  it("should_leave_foreign_account_untouched", () => {
    expect(result.summary.untouched).toBe(1);
    expect(result.xml).toContain("<username>3924186e5</username>");
  });

  it("should_remove_deleted_account_from_xml", () => {
    expect(result.xml).not.toContain("1126461e2");
    expect(result.xml).not.toContain("IDENT_E2");
  });

  it("should_preserve_ident_of_updated_account", () => {
    expect(result.xml).toContain("<ident>IDENT_E7</ident>");
  });

  it("should_assign_generated_ident_to_added_account", () => {
    expect(result.xml).toContain("<ident>ZNEW1</ident>");
  });

  it("should_write_password_single_line", () => {
    expect(result.xml).toContain("<password>pw7</password>");
    expect(result.xml).toContain("<password>pw8</password>");
  });

  it("should_build_name_from_username_and_owner", () => {
    expect(result.xml).toContain("<name>1126461e7 - Foo Bar</name>");
  });

  it("should_not_repoint_active_when_active_survives", () => {
    expect(result.summary.repointedActiveTo).toBeUndefined();
  });
});

describe("mergeDevices active-pointer repoint", () => {
  it("should_repoint_active_account_when_it_is_deleted", () => {
    const devices = [device("1126461e7", "pw7", "Foo Bar")];
    const result = mergeDevices(fixture("IDENT_E2"), devices, makeOpts());
    expect(result.summary.deleted).toEqual(["1126461e2"]);
    expect(result.summary.repointedActiveTo).toBe("IDENT_E7");
    expect(result.xml).toContain("<account>IDENT_E7</account>");
  });
});

describe("mergeDevices safety with empty device list", () => {
  it("should_change_nothing_when_no_devices_returned", () => {
    const result = mergeDevices(fixture("IDENT_E7"), [], makeOpts());
    expect(result.summary).toMatchObject({ added: [], updated: [], deleted: [], untouched: 3 });
    expect(result.xml).toContain("1126461e7");
    expect(result.xml).toContain("1126461e2");
    expect(result.xml).toContain("3924186e5");
  });
});

describe("deleteAccountDevices", () => {
  it("should_delete_all_accounts_of_the_given_prefix", () => {
    const result = deleteAccountDevices(fixture("IDENT_FOREIGN"), "1126461");
    expect(result.summary.deleted.sort()).toEqual(["1126461e2", "1126461e7"]);
  });

  it("should_keep_accounts_of_other_prefixes", () => {
    const result = deleteAccountDevices(fixture("IDENT_FOREIGN"), "1126461");
    expect(result.summary.untouched).toBe(1);
    expect(result.xml).toContain("<username>3924186e5</username>");
    expect(result.xml).not.toContain("1126461e7");
    expect(result.xml).not.toContain("1126461e2");
  });

  it("should_repoint_active_when_it_belonged_to_a_deleted_account", () => {
    const result = deleteAccountDevices(fixture("IDENT_E7"), "1126461");
    expect(result.summary.repointedActiveTo).toBe("IDENT_FOREIGN");
    expect(result.xml).toContain("<account>IDENT_FOREIGN</account>");
  });

  it("should_change_nothing_for_an_unknown_prefix", () => {
    const result = deleteAccountDevices(fixture("IDENT_E7"), "9999999");
    expect(result.summary.deleted).toEqual([]);
    expect(result.summary.untouched).toBe(3);
  });
});
