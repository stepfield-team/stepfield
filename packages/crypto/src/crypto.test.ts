import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildVaultAad,
  decryptSecret,
  encryptSecret,
  generateKekBase64,
  parseKekRing,
} from "./envelope";
import { redactObject, redactSecrets } from "./redact";

describe("envelope encryption", () => {
  it("round-trips secrets and supports key rotation", () => {
    const kekV1 = generateKekBase64();
    const kekV2 = generateKekBase64();
    const ringV1 = parseKekRing({ currentVersion: 1, currentKekBase64: kekV1 });
    const aad = buildVaultAad({
      organizationId: "org_1",
      provider: "vercel",
      externalAccountId: "team_abc",
    });

    const encrypted = encryptSecret("vcp_super_secret_token", aad, ringV1, 1);
    assert.ok(!encrypted.encryptedPayload.includes("vcp_super_secret_token"));
    assert.equal(encrypted.kmsKeyVersion, 1);

    const ringRotated = parseKekRing({
      currentVersion: 2,
      currentKekBase64: kekV2,
      previousKeysJson: JSON.stringify({ "1": kekV1 }),
    });
    assert.equal(decryptSecret(encrypted, aad, ringRotated), "vcp_super_secret_token");

    const encryptedV2 = encryptSecret("ghp_new_token", aad, ringRotated, 2);
    assert.equal(encryptedV2.kmsKeyVersion, 2);
    assert.equal(decryptSecret(encryptedV2, aad, ringRotated), "ghp_new_token");
  });

  it("rejects cross-tenant AAD swaps and tampered ciphertext", () => {
    const kek = generateKekBase64();
    const ring = parseKekRing({ currentVersion: 1, currentKekBase64: kek });
    const aadA = buildVaultAad({
      organizationId: "org_a",
      provider: "github",
      externalAccountId: "inst_1",
    });
    const aadB = buildVaultAad({
      organizationId: "org_b",
      provider: "github",
      externalAccountId: "inst_1",
    });

    const encrypted = encryptSecret("secret-payload", aadA, ring, 1);
    assert.throws(() => decryptSecret(encrypted, aadB, ring));

    const parsed = JSON.parse(encrypted.encryptedPayload) as { ct: string };
    parsed.ct = Buffer.from("tampered-data").toString("base64");
    assert.throws(() =>
      decryptSecret(
        { ...encrypted, encryptedPayload: JSON.stringify(parsed) },
        aadA,
        ring,
      ),
    );
  });
});

describe("secret redaction", () => {
  it("redacts tokens, DSNs, and bearer headers from logs", () => {
    const raw =
      "Authorization: Bearer eyJhbGciOiJFZERTQSI.abc.def db=postgresql://app:s3cr3t@127.0.0.1:5432/prod token=ghp_12345678901234567890123456";
    const safe = redactSecrets(raw);
    assert.ok(!safe.includes("s3cr3t"));
    assert.ok(!safe.includes("eyJhbGciOiJFZERTQSI"));
    assert.ok(!safe.includes("ghp_1234567890"));
    assert.match(safe, /Bearer \[REDACTED\]/);
  });

  it("redacts sensitive keys deeply in objects", () => {
    const out = redactObject({
      service: "api",
      headers: { Authorization: "Bearer abcdefgh12345", "x-ok": "yes" },
      wrappedDek: "ciphertext",
    });
    assert.equal(out.service, "api");
    assert.equal(out.headers.Authorization, "[REDACTED]");
    assert.equal(out.headers["x-ok"], "yes");
    assert.equal(out.wrappedDek, "[REDACTED]");
  });

  it("preserves valid JSON and query-param boundaries when redacting secrets", () => {
    const jsonLog = JSON.stringify({
      level: 30,
      req: {
        method: "GET",
        url: "/proxy?token=secret123&page=2",
        host: "api.example.com",
      },
      api_key: "sk_live_1234567890abcdef12",
      password: 'abc"def',
    });
    const safeJson = redactSecrets(jsonLog);
    const parsed = JSON.parse(safeJson) as {
      req: { url: string; host: string };
      api_key: string;
      password: string;
    };
    assert.equal(parsed.req.url, "/proxy?token=[REDACTED]&page=2");
    assert.equal(parsed.req.host, "api.example.com");
    assert.equal(parsed.api_key, "[REDACTED]");
    assert.equal(parsed.password, "[REDACTED]");

    const plainUrl = "https://api.example.com/proxy?access_token=abc123&sort=asc";
    assert.equal(
      redactSecrets(plainUrl),
      "https://api.example.com/proxy?access_token=[REDACTED]&sort=asc",
    );
  });
});
