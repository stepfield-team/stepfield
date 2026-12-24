export const EMAIL_PALETTE = {
  bg: "#0a0a09",
  card: "#151514",
  inset: "#111110",
  border: "#272725",
  text: "#f6f5f2",
  body: "#b8b6b0",
  muted: "#918f88",
  accent: "#ff7d42",
  accentInk: "#111110",
  alertBg: "#241610",
  alertBorder: "#4e2918",
  alertText: "#ffa273",
} as const;

export const EMAIL_FONT_SANS =
  "'Schibsted Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
export const EMAIL_FONT_MONO =
  "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

export const EMAIL_ADDRESSES = {
  auth: "Stepfield <auth@stepfield.dev>",
  welcome: "Stepfield <hello@stepfield.dev>",
  alerts: "Stepfield <alerts@stepfield.dev>",
  billing: "Stepfield <billing@stepfield.dev>",
  security: "Stepfield <security@stepfield.dev>",
  support: "support@stepfield.dev",
} as const;

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Pure HTML table rendering of the Stepfield negative-space staircase mark (24x24).
 * Uses solid table cells instead of inline SVG or external PNGs so it renders
 * crisply in Gmail, Apple Mail, and Outlook without image blocking.
 */
export function renderStepfieldMarkTable(): string {
  const w = EMAIL_PALETTE.text;
  return `<table role="presentation" width="20" height="20" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;">
    <tr><td colspan="3" height="6" bgcolor="${w}" style="font-size:0;line-height:0;background:${w};">&nbsp;</td></tr>
    <tr><td colspan="2" width="12" height="3" bgcolor="${w}" style="font-size:0;line-height:0;background:${w};">&nbsp;</td><td width="8" height="3" style="font-size:0;line-height:0;">&nbsp;</td></tr>
    <tr><td width="6" height="2" bgcolor="${w}" style="font-size:0;line-height:0;background:${w};">&nbsp;</td><td width="6" height="2" style="font-size:0;line-height:0;">&nbsp;</td><td width="8" height="2" bgcolor="${w}" style="font-size:0;line-height:0;background:${w};">&nbsp;</td></tr>
    <tr><td width="6" height="3" style="font-size:0;line-height:0;">&nbsp;</td><td colspan="2" width="14" height="3" bgcolor="${w}" style="font-size:0;line-height:0;background:${w};">&nbsp;</td></tr>
    <tr><td colspan="3" height="6" bgcolor="${w}" style="font-size:0;line-height:0;background:${w};">&nbsp;</td></tr>
  </table>`;
}

export function renderBrandHeader(): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;margin:0 0 28px;">
    <tr>
      <td valign="middle" style="padding:0 10px 0 0;">${renderStepfieldMarkTable()}</td>
      <td valign="middle" style="font-family:${EMAIL_FONT_SANS};font-size:17px;line-height:1;font-weight:700;letter-spacing:-0.03em;color:${EMAIL_PALETTE.text};">Stepfield</td>
    </tr>
  </table>`;
}

export interface EmailShellOptions {
  title: string;
  preheader: string;
  bodyHtml: string;
  footerReason?: string;
}

export function renderEmailShell(options: EmailShellOptions): string {
  const {
    title,
    preheader,
    bodyHtml,
    footerReason = "If you did not request this email, you can safely ignore it.",
  } = options;

  // Pad preheader so inbox previews don't pull footer text after the preview snippet.
  const preheaderPadding = "&zwnj;&nbsp;".repeat(24);

  return `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <meta name="supported-color-schemes" content="dark" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:${EMAIL_PALETTE.bg};color:${EMAIL_PALETTE.text};font-family:${EMAIL_FONT_SANS};-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preheader)}${preheaderPadding}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:${EMAIL_PALETTE.bg};padding:40px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:540px;margin:0 auto;background-color:${EMAIL_PALETTE.card};border:1px solid ${EMAIL_PALETTE.border};border-radius:16px;border-collapse:separate;">
            <tr>
              <td style="padding:36px 32px 28px;">
                ${renderBrandHeader()}
                <h1 style="margin:0 0 12px;font-family:${EMAIL_FONT_SANS};font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-0.025em;color:${EMAIL_PALETTE.text};">${escapeHtml(title)}</h1>
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px 28px;border-top:1px solid ${EMAIL_PALETTE.border};">
                <p style="margin:0 0 8px;font-family:${EMAIL_FONT_SANS};font-size:12px;line-height:1.55;color:${EMAIL_PALETTE.muted};">${escapeHtml(footerReason)}</p>
                <p style="margin:0;font-family:${EMAIL_FONT_SANS};font-size:12px;line-height:1.55;color:${EMAIL_PALETTE.muted};">
                  Questions? Reply to <a href="mailto:${EMAIL_ADDRESSES.support}" style="color:${EMAIL_PALETTE.body};text-decoration:underline;">${EMAIL_ADDRESSES.support}</a>
                  &nbsp;&middot;&nbsp;
                  <a href="https://stepfield.dev" style="color:${EMAIL_PALETTE.body};text-decoration:none;">stepfield.dev</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function renderParagraph(html: string, marginTop = 0): string {
  return `<p style="margin:${marginTop}px 0 0;font-family:${EMAIL_FONT_SANS};font-size:14px;line-height:1.65;color:${EMAIL_PALETTE.body};">${html}</p>`;
}

export function renderPrimaryButton(url: string, label: string): string {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 0;border-collapse:collapse;">
    <tr>
      <td align="center" bgcolor="${EMAIL_PALETTE.accent}" style="border-radius:8px;background-color:${EMAIL_PALETTE.accent};">
        <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:11px 20px;font-family:${EMAIL_FONT_SANS};font-size:13px;line-height:1;font-weight:600;color:${EMAIL_PALETTE.accentInk};text-decoration:none;border-radius:8px;">${escapeHtml(label)}</a>
      </td>
    </tr>
  </table>`;
}

export function renderFallbackUrl(url: string): string {
  return `<p style="margin:18px 0 0;font-family:${EMAIL_FONT_SANS};font-size:12px;line-height:1.55;color:${EMAIL_PALETTE.muted};">
    If the button does not work, copy and paste this link into your browser:<br />
    <a href="${escapeHtml(url)}" style="font-family:${EMAIL_FONT_MONO};font-size:11.5px;color:${EMAIL_PALETTE.body};word-break:break-all;text-decoration:underline;">${escapeHtml(url)}</a>
  </p>`;
}

export function renderDetailRows(
  rows: ReadonlyArray<{ label: string; value: string; mono?: boolean }>,
): string {
  if (rows.length === 0) return "";
  const items = rows
    .map(
      (row, idx) => `<tr>
        <td valign="top" style="padding:10px 12px 10px 0;${idx > 0 ? `border-top:1px solid ${EMAIL_PALETTE.border};` : ""}font-family:${EMAIL_FONT_SANS};font-size:12px;line-height:1.5;color:${EMAIL_PALETTE.muted};white-space:nowrap;">${escapeHtml(row.label)}</td>
        <td valign="top" align="right" style="padding:10px 0;${idx > 0 ? `border-top:1px solid ${EMAIL_PALETTE.border};` : ""}font-family:${row.mono ? EMAIL_FONT_MONO : EMAIL_FONT_SANS};font-size:${row.mono ? "12px" : "13px"};line-height:1.5;color:${EMAIL_PALETTE.text};word-break:break-word;">${escapeHtml(row.value)}</td>
      </tr>`,
    )
    .join("");

  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0 0;border-top:1px solid ${EMAIL_PALETTE.border};border-bottom:1px solid ${EMAIL_PALETTE.border};border-collapse:collapse;">
    ${items}
  </table>`;
}

export function renderOtpBlock(otp: string, expiresInMinutes = 10): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0 0;border-collapse:separate;background-color:${EMAIL_PALETTE.inset};border:1px solid ${EMAIL_PALETTE.border};border-radius:12px;">
    <tr>
      <td align="center" style="padding:22px 16px;">
        <div style="font-family:${EMAIL_FONT_MONO};font-size:32px;line-height:1.1;font-weight:600;letter-spacing:0.2em;color:${EMAIL_PALETTE.text};font-variant-numeric:tabular-nums;">${escapeHtml(otp)}</div>
        <div style="margin:10px 0 0;font-family:${EMAIL_FONT_SANS};font-size:12px;line-height:1.4;color:${EMAIL_PALETTE.muted};">Expires in ${expiresInMinutes} minutes &middot; Single use</div>
      </td>
    </tr>
  </table>`;
}

export function renderNoticeBox(text: string): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0 0;border-collapse:separate;background-color:${EMAIL_PALETTE.alertBg};border:1px solid ${EMAIL_PALETTE.alertBorder};border-radius:10px;">
    <tr>
      <td style="padding:12px 14px;font-family:${EMAIL_FONT_SANS};font-size:12.5px;line-height:1.55;color:${EMAIL_PALETTE.alertText};">${escapeHtml(text)}</td>
    </tr>
  </table>`;
}

export function renderStepList(
  steps: ReadonlyArray<{ title: string; detail: string }>,
): string {
  const rows = steps
    .map(
      (step, idx) => `<tr>
        <td valign="top" style="padding:${idx === 0 ? "0" : "14px"} 0 0;${idx > 0 ? `border-top:1px solid ${EMAIL_PALETTE.border};` : ""}">
          <p style="margin:0;font-family:${EMAIL_FONT_SANS};font-size:13.5px;line-height:1.45;font-weight:600;color:${EMAIL_PALETTE.text};">${escapeHtml(step.title)}</p>
          <p style="margin:4px 0 ${idx < steps.length - 1 ? "14px" : "0"};font-family:${EMAIL_FONT_SANS};font-size:13px;line-height:1.55;color:${EMAIL_PALETTE.muted};">${escapeHtml(step.detail)}</p>
        </td>
      </tr>`,
    )
    .join("");

  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0 0;border-collapse:collapse;">
    ${rows}
  </table>`;
}
