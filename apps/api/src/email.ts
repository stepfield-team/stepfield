import type { StepfieldEmailSender } from "@stepfield/auth/server";
import {
  EMAIL_ADDRESSES,
  escapeHtml,
  renderInvitationEmail,
  renderResetPasswordEmail,
  renderTwoFactorOtpEmail,
  renderVerificationEmail,
  renderWelcomeEmail,
  type RenderedEmail,
} from "./emails";

export { escapeHtml, EMAIL_ADDRESSES };
export * from "./emails";

export interface ResendEmailSenderOptions {
  apiKey: string;
  from: string;
  consoleUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface StepfieldMailer extends StepfieldEmailSender {
  sendRendered(params: {
    to: string;
    email: RenderedEmail;
    fromOverride?: string;
  }): Promise<void>;
}

/**
 * Zero-dependency Resend REST email adapter implementing Stepfield's Better Auth
 * email hooks (invites, verification, welcome, password resets, and 2FA email OTP)
 * plus a generic `sendRendered` helper for operational alerts, approvals, and billing.
 */
export function createResendEmailSender(
  options: ResendEmailSenderOptions,
): StepfieldMailer {
  const fetchFn = options.fetchImpl ?? fetch;
  const consoleUrl = options.consoleUrl ?? "https://console.stepfield.dev";

  async function sendEmail(payload: {
    to: string;
    subject: string;
    html: string;
    text: string;
    from?: string;
  }): Promise<void> {
    const response = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: payload.from ?? options.from,
        to: [payload.to],
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `[stepfield/api] Resend email delivery failed (${response.status}): ${errorText.slice(0, 300)}`,
      );
    }
  }

  return {
    async sendRendered({ to, email, fromOverride }) {
      await sendEmail({
        to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        from: fromOverride,
      });
    },

    async sendInvitationEmail({
      email,
      inviterName,
      inviterEmail,
      organizationName,
      acceptUrl,
    }) {
      const rendered = renderInvitationEmail({
        inviterName,
        inviterEmail,
        organizationName,
        acceptUrl,
      });
      await sendEmail({ to: email, ...rendered });
    },

    async sendVerificationEmail({ email, name, url }) {
      const rendered = renderVerificationEmail({ name, url });
      await sendEmail({ to: email, ...rendered });
    },

    async sendWelcomeEmail({ email, name }) {
      const rendered = renderWelcomeEmail({ name, consoleUrl });
      await sendEmail({ to: email, ...rendered });
    },

    async sendResetPasswordEmail({ email, name, url }) {
      const rendered = renderResetPasswordEmail({ name, url });
      await sendEmail({ to: email, ...rendered });
    },

    async sendTwoFactorOtpEmail({ email, otp }) {
      const rendered = renderTwoFactorOtpEmail({ otp });
      await sendEmail({ to: email, ...rendered });
    },
  };
}
