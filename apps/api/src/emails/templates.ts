import {
  EMAIL_PALETTE,
  escapeHtml,
  renderDetailRows,
  renderEmailShell,
  renderFallbackUrl,
  renderNoticeBox,
  renderOtpBlock,
  renderParagraph,
  renderPrimaryButton,
  renderStepList,
} from "./layout";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function safeGreeting(name?: string | null): string {
  const trimmed = name?.trim();
  return trimmed ? `Hi ${escapeHtml(trimmed)}, ` : "";
}

function plainGreeting(name?: string | null): string {
  const trimmed = name?.trim();
  return trimmed ? `Hi ${trimmed},\n\n` : "";
}

export function renderWelcomeEmail(params: {
  name?: string | null;
  consoleUrl?: string;
}): RenderedEmail {
  const consoleUrl = params.consoleUrl ?? "https://console.stepfield.dev";
  const body = [
    renderParagraph(
      `${safeGreeting(params.name)}your Stepfield workspace is ready. Connect the providers you already run—no migrations required—and manage health, deploys, and AI agent access in one place.`,
    ),
    renderStepList([
      {
        title: "Connect GitHub first",
        detail:
          "Link your repositories via the Stepfield GitHub App or a fine-grained token so every project maps to real commit SHAs.",
      },
      {
        title: "Choose Monitor or Deploy profiles",
        detail:
          "Start read-only for logs, drift, and spend visibility, or opt into Deploy scopes when you want provisioning and rollbacks.",
      },
      {
        title: "Keep changes auditable",
        detail:
          "Mutations from coding agents wait in your Approval Queue and every action writes to your append-only audit log.",
      },
    ]),
    renderPrimaryButton(consoleUrl, "Open console"),
    renderFallbackUrl(consoleUrl),
  ].join("");

  return {
    subject: "Welcome to Stepfield",
    html: renderEmailShell({
      title: "Welcome to Stepfield",
      preheader: "Your workspace is ready. Connect GitHub and follow the release.",
      bodyHtml: body,
      footerReason:
        "You received this email because you created a Stepfield account.",
    }),
    text: [
      `${plainGreeting(params.name)}Your Stepfield workspace is ready.`,
      "",
      "Next steps:",
      "- Connect GitHub first to link repositories and commit SHAs.",
      "- Choose Monitor or Deploy permission profiles per provider.",
      "- Keep agent mutations gated behind your Approval Queue and audit log.",
      "",
      `Open console: ${consoleUrl}`,
    ].join("\n"),
  };
}

export function renderVerificationEmail(params: {
  name?: string | null;
  url: string;
}): RenderedEmail {
  const body = [
    renderParagraph(
      `${safeGreeting(params.name)}confirm your email address to activate your Stepfield account and finish setting up your workspace.`,
    ),
    renderPrimaryButton(params.url, "Verify email address"),
    renderFallbackUrl(params.url),
  ].join("");

  return {
    subject: "Verify your Stepfield email address",
    html: renderEmailShell({
      title: "Verify your email",
      preheader: "Confirm your email address to activate your Stepfield workspace.",
      bodyHtml: body,
      footerReason:
        "This link expires shortly. If you did not sign up for Stepfield, you can ignore this email.",
    }),
    text: `${plainGreeting(params.name)}Confirm your email address to activate your Stepfield workspace:\n\n${params.url}`,
  };
}

export function renderInvitationEmail(params: {
  inviterName?: string | null;
  inviterEmail: string;
  organizationName: string;
  role?: string;
  acceptUrl: string;
}): RenderedEmail {
  const inviterLabel = params.inviterName?.trim() || params.inviterEmail;
  const rows = [
    { label: "Workspace", value: params.organizationName },
    { label: "Invited by", value: inviterLabel },
    ...(params.role ? [{ label: "Role", value: params.role }] : []),
    { label: "Expires", value: "7 days" },
  ];
  const body = [
    renderParagraph(
      `<strong style="color:${EMAIL_PALETTE.text};">${escapeHtml(inviterLabel)}</strong> invited you to collaborate inside <strong style="color:${EMAIL_PALETTE.text};">${escapeHtml(params.organizationName)}</strong> on Stepfield.`,
    ),
    renderDetailRows(rows),
    renderPrimaryButton(params.acceptUrl, "Accept invitation"),
    renderFallbackUrl(params.acceptUrl),
  ].join("");

  return {
    subject: `Join ${params.organizationName} on Stepfield`,
    html: renderEmailShell({
      title: `Join ${params.organizationName}`,
      preheader: `${inviterLabel} invited you to join ${params.organizationName} on Stepfield.`,
      bodyHtml: body,
      footerReason:
        "If you were not expecting this invitation, you can safely ignore this email.",
    }),
    text: [
      `${inviterLabel} invited you to join ${params.organizationName} on Stepfield.`,
      ...(params.role ? [`Role: ${params.role}`] : []),
      "",
      `Accept invitation: ${params.acceptUrl}`,
    ].join("\n"),
  };
}

export function renderResetPasswordEmail(params: {
  name?: string | null;
  url: string;
}): RenderedEmail {
  const body = [
    renderParagraph(
      `${safeGreeting(params.name)}we received a request to reset the password for your Stepfield account. Use the button below to pick a new password.`,
    ),
    renderPrimaryButton(params.url, "Reset password"),
    renderFallbackUrl(params.url),
  ].join("");

  return {
    subject: "Reset your Stepfield password",
    html: renderEmailShell({
      title: "Reset your password",
      preheader: "Choose a new password for your Stepfield account.",
      bodyHtml: body,
      footerReason:
        "If you did not request a password reset, no action is needed and your current password remains active.",
    }),
    text: `${plainGreeting(params.name)}Reset your Stepfield password using the link below:\n\n${params.url}`,
  };
}

export function renderTwoFactorOtpEmail(params: { otp: string }): RenderedEmail {
  const body = [
    renderParagraph(
      "Enter this one-time verification code to finish signing in to Stepfield.",
    ),
    renderOtpBlock(params.otp, 10),
    renderParagraph(
      "Never share this code with anyone. Stepfield support will never ask for it.",
      18,
    ),
  ].join("");

  return {
    subject: `Your Stepfield verification code: ${params.otp}`,
    html: renderEmailShell({
      title: "Verification code",
      preheader: `Your one-time Stepfield sign-in code is ${params.otp}.`,
      bodyHtml: body,
      footerReason:
        "If you did not try to sign in, consider resetting your password immediately.",
    }),
    text: `Your Stepfield verification code is: ${params.otp}\n\nThis code expires in 10 minutes. Never share it with anyone.`,
  };
}

export function renderSecurityAlertEmail(params: {
  eventTitle: string;
  summary: string;
  occurredAt: string;
  ipAddress?: string | null;
  securityUrl: string;
}): RenderedEmail {
  const rows = [
    { label: "Event", value: params.eventTitle },
    { label: "Time", value: params.occurredAt, mono: true },
    ...(params.ipAddress ? [{ label: "IP address", value: params.ipAddress, mono: true }] : []),
  ];
  const body = [
    renderParagraph(escapeHtml(params.summary)),
    renderDetailRows(rows),
    renderPrimaryButton(params.securityUrl, "Review security settings"),
  ].join("");

  return {
    subject: `Security notice: ${params.eventTitle}`,
    html: renderEmailShell({
      title: params.eventTitle,
      preheader: params.summary,
      bodyHtml: body,
      footerReason:
        "If this was not you, revoke active sessions and update your password immediately.",
    }),
    text: [
      params.eventTitle,
      "",
      params.summary,
      `Time: ${params.occurredAt}`,
      ...(params.ipAddress ? [`IP address: ${params.ipAddress}`] : []),
      "",
      `Review security settings: ${params.securityUrl}`,
    ].join("\n"),
  };
}

export function renderProviderConnectedEmail(params: {
  organizationName: string;
  providerName: string;
  profile: "monitor" | "deploy";
  authMethodLabel: string;
  actorLabel: string;
  connectionsUrl: string;
}): RenderedEmail {
  const profileLabel =
    params.profile === "deploy" ? "Deploy (read & write)" : "Monitor (read-only)";
  const body = [
    renderParagraph(
      `<strong style="color:${EMAIL_PALETTE.text};">${escapeHtml(params.providerName)}</strong> was connected to <strong style="color:${EMAIL_PALETTE.text};">${escapeHtml(params.organizationName)}</strong>. Credentials are encrypted with AES-256-GCM and stay on the API server.`,
    ),
    renderDetailRows([
      { label: "Provider", value: params.providerName },
      { label: "Profile", value: profileLabel },
      { label: "Method", value: params.authMethodLabel },
      { label: "Connected by", value: params.actorLabel },
    ]),
    renderPrimaryButton(params.connectionsUrl, "View connections"),
  ].join("");

  return {
    subject: `${params.providerName} connected to ${params.organizationName}`,
    html: renderEmailShell({
      title: `${params.providerName} connected`,
      preheader: `${params.providerName} linked with the ${profileLabel} profile.`,
      bodyHtml: body,
      footerReason:
        "You received this security audit email because you manage workspace connections.",
    }),
    text: [
      `${params.providerName} was connected to ${params.organizationName}.`,
      `Profile: ${profileLabel}`,
      `Method: ${params.authMethodLabel}`,
      `Connected by: ${params.actorLabel}`,
      "",
      `Manage connections: ${params.connectionsUrl}`,
    ].join("\n"),
  };
}

export function renderApprovalRequestedEmail(params: {
  organizationName: string;
  action: string;
  providerName: string;
  target: string;
  requestedBy: string;
  summary: string;
  approvalsUrl: string;
}): RenderedEmail {
  const body = [
    renderParagraph(escapeHtml(params.summary)),
    renderDetailRows([
      { label: "Workspace", value: params.organizationName },
      { label: "Action", value: params.action, mono: true },
      { label: "Provider", value: params.providerName },
      { label: "Target", value: params.target, mono: true },
      { label: "Requested by", value: params.requestedBy },
    ]),
    renderPrimaryButton(params.approvalsUrl, "Review approval"),
  ].join("");

  return {
    subject: `Approval needed: ${params.action} on ${params.providerName}`,
    html: renderEmailShell({
      title: "Approval required",
      preheader: `${params.requestedBy} requested ${params.action} on ${params.target}.`,
      bodyHtml: body,
      footerReason:
        "No production change runs until a workspace admin approves or rejects this request.",
    }),
    text: [
      `Approval required in ${params.organizationName}.`,
      params.summary,
      `Action: ${params.action}`,
      `Provider: ${params.providerName}`,
      `Target: ${params.target}`,
      `Requested by: ${params.requestedBy}`,
      "",
      `Review approval: ${params.approvalsUrl}`,
    ].join("\n"),
  };
}

export function renderIncidentAlertEmail(params: {
  organizationName: string;
  serviceName: string;
  environment: string;
  severity: "critical" | "warning" | "info";
  commitSha?: string | null;
  summary: string;
  incidentUrl: string;
}): RenderedEmail {
  const sevLabel =
    params.severity === "critical"
      ? "Critical"
      : params.severity === "warning"
        ? "Warning"
        : "Info";
  const body = [
    renderNoticeBox(params.summary),
    renderDetailRows([
      { label: "Workspace", value: params.organizationName },
      { label: "Service", value: params.serviceName },
      { label: "Environment", value: params.environment },
      { label: "Severity", value: sevLabel },
      ...(params.commitSha
        ? [{ label: "Commit", value: params.commitSha.slice(0, 12), mono: true }]
        : []),
    ]),
    renderPrimaryButton(params.incidentUrl, "Inspect incident"),
  ].join("");

  return {
    subject: `[${sevLabel}] ${params.serviceName} in ${params.environment}`,
    html: renderEmailShell({
      title: `${params.serviceName} incident`,
      preheader: params.summary,
      bodyHtml: body,
      footerReason:
        "You received this operational alert because sentinel alerts are enabled for your workspace.",
    }),
    text: [
      `[${sevLabel}] ${params.serviceName} (${params.environment})`,
      params.summary,
      ...(params.commitSha ? [`Commit: ${params.commitSha.slice(0, 12)}`] : []),
      "",
      `Inspect incident: ${params.incidentUrl}`,
    ].join("\n"),
  };
}

export function renderBillingNoticeEmail(params: {
  organizationName: string;
  headline: string;
  summary: string;
  planName: string;
  amountLabel?: string;
  periodLabel?: string;
  billingUrl: string;
}): RenderedEmail {
  const rows = [
    { label: "Workspace", value: params.organizationName },
    { label: "Plan", value: params.planName },
    ...(params.amountLabel ? [{ label: "Amount", value: params.amountLabel, mono: true }] : []),
    ...(params.periodLabel ? [{ label: "Period", value: params.periodLabel }] : []),
  ];
  const body = [
    renderParagraph(escapeHtml(params.summary)),
    renderDetailRows(rows),
    renderPrimaryButton(params.billingUrl, "Open billing"),
  ].join("");

  return {
    subject: `${params.headline} — ${params.organizationName}`,
    html: renderEmailShell({
      title: params.headline,
      preheader: params.summary,
      bodyHtml: body,
      footerReason:
        "You received this billing notice as an owner or billing contact for this workspace.",
    }),
    text: [
      `${params.headline} (${params.organizationName})`,
      "",
      params.summary,
      `Plan: ${params.planName}`,
      ...(params.amountLabel ? [`Amount: ${params.amountLabel}`] : []),
      ...(params.periodLabel ? [`Period: ${params.periodLabel}`] : []),
      "",
      `Open billing: ${params.billingUrl}`,
    ].join("\n"),
  };
}
