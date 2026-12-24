import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createResendEmailSender,
  escapeHtml,
  renderApprovalRequestedEmail,
  renderBillingNoticeEmail,
  renderIncidentAlertEmail,
  renderInvitationEmail,
  renderProviderConnectedEmail,
  renderResetPasswordEmail,
  renderSecurityAlertEmail,
  renderTwoFactorOtpEmail,
  renderVerificationEmail,
  renderWelcomeEmail,
} from "./email";

describe("escapeHtml", () => {
  it("escapes HTML special characters to prevent injection", () => {
    assert.equal(
      escapeHtml(`<script>alert("x&'y")</script>`),
      "&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;",
    );
  });
});

describe("Stepfield email templates", () => {
  it("renders all 10 templates with dark-safe shell, table mark, escaping, and plain-text parity", () => {
    const rendered = [
      renderWelcomeEmail({ name: "Ada <Admin>", consoleUrl: "https://console.stepfield.dev" }),
      renderVerificationEmail({
        name: "Ada",
        url: "https://auth.stepfield.dev/verify?t=1",
      }),
      renderInvitationEmail({
        inviterName: "Alice <b>Admin</b>",
        inviterEmail: "alice@example.com",
        organizationName: "Acme & Co",
        role: "admin",
        acceptUrl: "https://console.stepfield.dev/invite/1",
      }),
      renderResetPasswordEmail({
        name: "Ada",
        url: "https://console.stepfield.dev/reset?t=1",
      }),
      renderTwoFactorOtpEmail({ otp: "482910" }),
      renderSecurityAlertEmail({
        eventTitle: "Password changed",
        summary: "Your password was updated.",
        occurredAt: "2026-12-24 18:00 UTC",
        ipAddress: "203.0.113.10",
        securityUrl: "https://console.stepfield.dev/settings",
      }),
      renderProviderConnectedEmail({
        organizationName: "Acme",
        providerName: "GitHub",
        profile: "deploy",
        authMethodLabel: "GitHub App",
        actorLabel: "Ada",
        connectionsUrl: "https://console.stepfield.dev/acme/connections",
      }),
      renderApprovalRequestedEmail({
        organizationName: "Acme",
        action: "deployment:rollback",
        providerName: "Vercel",
        target: "storefront-web",
        requestedBy: "Claude Code",
        summary: "Rollback requested after elevated 5xx responses.",
        approvalsUrl: "https://console.stepfield.dev/acme/approvals",
      }),
      renderIncidentAlertEmail({
        organizationName: "Acme",
        serviceName: "api-prod",
        environment: "production",
        severity: "critical",
        commitSha: "abcdef1234567890",
        summary: "Production deployment failed health checks.",
        incidentUrl: "https://console.stepfield.dev/acme/incidents",
      }),
      renderBillingNoticeEmail({
        organizationName: "Acme",
        headline: "Plan updated",
        summary: "Your workspace moved to the Pro plan.",
        planName: "Pro",
        amountLabel: "$19.00",
        periodLabel: "Monthly",
        billingUrl: "https://console.stepfield.dev/acme/billing",
      }),
    ];

    for (const email of rendered) {
      assert.ok(email.subject.length > 4);
      assert.ok(email.text.length > 10);
      assert.match(email.html, /name="color-scheme" content="dark"/);
      assert.match(email.html, /Stepfield/);
      assert.match(email.html, /support@stepfield\.dev/);
      assert.doesNotMatch(email.html, /<script|<b>Admin<\/b>|<Admin>/);
      assert.doesNotMatch(email.html, /undefined/);
    }
  });
});

describe("createResendEmailSender", () => {
  it("sends escaped HTML and plain text payloads to Resend API", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const sender = createResendEmailSender({
      apiKey: "re_test_123",
      from: "Stepfield <auth@stepfield.dev>",
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
      },
    });

    await sender.sendInvitationEmail({
      email: "bob@example.com",
      inviterName: "Alice <b>Admin</b>",
      inviterEmail: "alice@example.com",
      organizationName: "Acme & Co",
      invitationId: "inv_1",
      acceptUrl: "https://console.stepfield.dev/invite/inv_1?x=1&y=2",
    });

    assert.equal(capturedUrl, "https://api.resend.com/emails");
    assert.equal(
      (capturedInit?.headers as Record<string, string>)?.Authorization,
      "Bearer re_test_123",
    );

    const body = JSON.parse(String(capturedInit?.body)) as {
      from: string;
      to: string[];
      subject: string;
      html: string;
      text: string;
    };
    assert.equal(body.from, "Stepfield <auth@stepfield.dev>");
    assert.deepEqual(body.to, ["bob@example.com"]);
    assert.equal(body.subject, "Join Acme & Co on Stepfield");
    assert.match(body.html, /Alice &lt;b&gt;Admin&lt;\/b&gt;/);
    assert.match(body.html, /Acme &amp; Co/);
    assert.doesNotMatch(body.html, /<b>Admin<\/b>/);
  });

  it("throws when Resend returns a non-2xx response", async () => {
    const sender = createResendEmailSender({
      apiKey: "re_bad",
      from: "Stepfield <auth@stepfield.dev>",
      fetchImpl: async () => new Response("invalid api key", { status: 401 }),
    });

    assert.ok(sender.sendTwoFactorOtpEmail);
    await assert.rejects(
      () => sender.sendTwoFactorOtpEmail!({ email: "a@b.com", otp: "123456" }),
      /Resend email delivery failed \(401\)/,
    );
  });
});
