import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isDisallowedBaseUrlHost, normalizeBaseUrl } from "@stepfield/connectors";
import {
  assertSafePublicUrl,
  isPublicUnicastIp,
  isSafePublicHostname,
} from "./lib/safe-url";

describe("SSRF & safe public URL protections", () => {
  it("rejects private, loopback, metadata, CGNAT, ULA, and IPv4-mapped IPv6 addresses", () => {
    const blocked = [
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "172.16.0.5",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:10.0.0.5",
      "[::ffff:192.168.0.1]",
    ];
    for (const ip of blocked) {
      assert.equal(isPublicUnicastIp(ip), false, `expected ${ip} to be blocked`);
    }

    for (const ip of ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"]) {
      assert.equal(isPublicUnicastIp(ip), true, `expected ${ip} to be allowed`);
    }
  });

  it("rejects localhost, internal suffixes, and single-label Docker service hostnames", () => {
    const blockedHosts = [
      "localhost",
      "api.localhost",
      "printer.local",
      "metadata.google.internal",
      "service.internal",
      "router.home.arpa",
      "stepfield-vm",
      "stepfield-clickhouse",
      "pgbouncer",
      "coolify",
      "redis",
      "127.0.0.1",
      "[::1]",
      "",
    ];
    for (const host of blockedHosts) {
      assert.equal(isSafePublicHostname(host), false, `expected ${host} to be rejected`);
    }

    for (const host of ["api.stepfield.dev", "coolify.acme.io", "eu.posthog.com"]) {
      assert.equal(isSafePublicHostname(host), true, `expected ${host} to be allowed`);
    }
  });

  it("assertSafePublicUrl blocks internal/private URLs, credentials, and disallowed protocols", async () => {
    const blockedUrls = [
      "http://127.0.0.1:8123",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::ffff:127.0.0.1]/admin",
      "http://stepfield-clickhouse:8123/?query=SELECT+1",
      "http://coolify:8000/api/v1/applications",
      "https://user:pass@example.com/hook",
      "file:///etc/passwd",
      "ftp://example.com/file",
      "https://1.1.1.1/test", // direct IP disallowed by default
    ];
    for (const raw of blockedUrls) {
      await assert.rejects(
        () => assertSafePublicUrl(raw),
        `expected assertSafePublicUrl to reject ${raw}`,
      );
    }

    await assert.rejects(
      () => assertSafePublicUrl("http://1.1.1.1", { allowIpLiterals: true, requireHttps: true }),
      /https/i,
    );

    const okIp = await assertSafePublicUrl("https://1.1.1.1/health", {
      allowIpLiterals: true,
      requireHttps: true,
    });
    assert.equal(okIp.resolvedAddress, "1.1.1.1");
    assert.equal(okIp.family, 4);
  });

  it("hardens connector normalizeBaseUrl against SSRF & IP obfuscation", () => {
    const fallback = "https://sentry.io";
    const malicious = [
      "http://127.0.0.1:8428",
      "http://169.254.169.254",
      "http://0x7f000001",
      "http://2130706433",
      "http://[::ffff:127.0.0.1]",
      "http://coolify:8000",
      "http://stepfield-vm:8428",
      "https://user:secret@sentry.example.com",
      "javascript:alert(1)",
    ];
    for (const candidate of malicious) {
      assert.equal(
        normalizeBaseUrl(candidate, fallback),
        fallback,
        `expected ${candidate} to fall back safely`,
      );
    }

    assert.equal(isDisallowedBaseUrlHost("pgbouncer"), true);
    assert.equal(isDisallowedBaseUrlHost("10.1.2.3"), true);
    assert.equal(isDisallowedBaseUrlHost("eu.sentry.io"), false);
    assert.equal(
      normalizeBaseUrl("https://eu.sentry.io/", fallback),
      "https://eu.sentry.io",
    );
  });
});
