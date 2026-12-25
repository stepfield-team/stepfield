import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  derivePersonalOrgName,
  derivePersonalOrgSlug,
} from "./hooks";
import { buildMcpCustomClaims, hasAllScopes, parseScopeClaim } from "./mcp";
import { roles } from "./permissions";
import { checkMcpTokenRevocation } from "./verify";

describe("buildMcpCustomClaims", () => {
  it("projects referenceId onto org_id", () => {
    assert.deepEqual(buildMcpCustomClaims("org_123"), { org_id: "org_123" });
    assert.deepEqual(buildMcpCustomClaims("  org_456  "), { org_id: "org_456" });
  });

  it("omits org_id when referenceId is empty or missing", () => {
    assert.deepEqual(buildMcpCustomClaims(undefined), {});
    assert.deepEqual(buildMcpCustomClaims(null), {});
    assert.deepEqual(buildMcpCustomClaims("   "), {});
  });
});

describe("checkMcpTokenRevocation", () => {
  it("accepts token when no epoch applies or issued strictly after epoch", () => {
    assert.deepEqual(
      checkMcpTokenRevocation({
        issuedAt: 1000,
        userEpoch: 0,
        orgEpoch: 0,
        memberEpoch: 0,
      }),
      { revoked: false },
    );

    assert.deepEqual(
      checkMcpTokenRevocation({
        issuedAt: 1001,
        userEpoch: 1000,
        orgEpoch: 1000,
        memberEpoch: 1000,
      }),
      { revoked: false },
    );
  });

  it("fails closed on same-second revocation (iat === epoch)", () => {
    assert.equal(
      checkMcpTokenRevocation({
        issuedAt: 1000,
        userEpoch: 1000,
        orgEpoch: 0,
        memberEpoch: 0,
      }).revoked,
      true,
    );

    const orgRevoked = checkMcpTokenRevocation({
      issuedAt: 1000,
      userEpoch: 0,
      orgEpoch: 1000,
      memberEpoch: 0,
    });
    assert.equal(orgRevoked.revoked, true);
    if (orgRevoked.revoked) assert.equal(orgRevoked.reason, "org");

    const memberRevoked = checkMcpTokenRevocation({
      issuedAt: 1000,
      userEpoch: 0,
      orgEpoch: 0,
      memberEpoch: 1000,
    });
    assert.equal(memberRevoked.revoked, true);
    if (memberRevoked.revoked) assert.equal(memberRevoked.reason, "member");
  });

  it("isolates member revocation without revoking teammates or other orgs", () => {
    // Removed member in org A sees memberEpoch = 1500
    assert.equal(
      checkMcpTokenRevocation({
        issuedAt: 1400,
        userEpoch: 0,
        orgEpoch: 0,
        memberEpoch: 1500,
      }).revoked,
      true,
    );

    // Teammate in org A and same user in org B both resolve memberEpoch = 0
    assert.deepEqual(
      checkMcpTokenRevocation({
        issuedAt: 1400,
        userEpoch: 0,
        orgEpoch: 0,
        memberEpoch: 0,
      }),
      { revoked: false },
    );
  });
});

describe("scope helpers", () => {
  it("parses space-delimited strings and arrays", () => {
    assert.deepEqual(
      Array.from(parseScopeClaim("releases:read logs:read")),
      ["releases:read", "logs:read"],
    );
    assert.deepEqual(
      Array.from(parseScopeClaim(["releases:read", "spend:read"])),
      ["releases:read", "spend:read"],
    );
    assert.equal(hasAllScopes("releases:read logs:read", ["logs:read"]), true);
    assert.equal(hasAllScopes("releases:read", ["spend:read"]), false);
  });
});

describe("personal org helpers", () => {
  it("derives deterministic sanitized slugs and readable workspace names", () => {
    assert.equal(derivePersonalOrgSlug("USR_abc-1234567890"), "ws-usrabc123456");
    assert.equal(
      derivePersonalOrgName({ id: "u1", name: "Ada Lovelace", email: "ada@stepfield.dev" }),
      "Ada Lovelace's Workspace",
    );
    assert.equal(
      derivePersonalOrgName({ id: "u2", name: "   ", email: "ops@stepfield.dev" }),
      "ops's Workspace",
    );
  });
});

describe("workspace RBAC permissions", () => {
  it("allows owner and admin to manage connections while keeping deployments strictly read-only", () => {
    const manageConns = { connection: ["create", "delete"] } as never;
    assert.equal(roles.owner.authorize(manageConns).success, true);
    assert.equal(roles.admin.authorize(manageConns).success, true);
    assert.equal(roles.operator.authorize(manageConns).success, false);
    assert.equal(roles.viewer.authorize(manageConns).success, false);

    const readDeps = { deployment: ["read"] } as never;
    assert.equal(roles.viewer.authorize(readDeps).success, true);
  });
});
