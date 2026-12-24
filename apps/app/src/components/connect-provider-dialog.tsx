import { getConnectManifest, type PermissionProfile } from "@stepfield/connectors/manifests";
import type { ConnectionSummary, ProviderId } from "@stepfield/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import ArrowRight from "reicon-react/icons/ArrowRight";
import ChevronDown from "reicon-react/icons/ChevronDown";
import InfoCircle from "reicon-react/icons/InfoCircle";
import Key from "reicon-react/icons/Key";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { api } from "~/lib/api";
import { buildWorkspacePath } from "~/lib/workspace-routes";

type ModalStep = "entry" | "token";

function AnimatedCollapse({
  open,
  children,
  id,
}: {
  open: boolean;
  children: ReactNode;
  id?: string;
}) {
  return (
    <div
      id={id}
      inert={!open || undefined}
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-250 ease-sf motion-reduce:transition-none ${
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      }`}
    >
      <div className="overflow-hidden">
        <div
          className={`transition-transform duration-250 ease-sf motion-reduce:transition-none ${
            open ? "translate-y-0" : "-translate-y-1"
          }`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

export function ConnectProviderDialog({
  open,
  onOpenChange,
  providerId,
  orgId,
  orgSlug,
  gateTitle,
  gateDescription,
  returnTo = "connections",
  startOnToken = false,
  onConnected,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  providerId: ProviderId | null;
  orgId?: string;
  orgSlug?: string;
  gateTitle?: string;
  gateDescription?: string;
  returnTo?: "connections" | "projects";
  startOnToken?: boolean;
  onConnected?: (connection: ConnectionSummary) => void;
}) {
  const queryClient = useQueryClient();
  const manifest = providerId ? getConnectManifest(providerId) : null;
  const hasEntryView = Boolean(manifest?.oauthSupported) && !startOnToken;

  const [step, setStep] = useState<ModalStep>(hasEntryView ? "entry" : "token");
  const [profile, setProfile] = useState<PermissionProfile>("monitor");
  const [guideOpen, setGuideOpen] = useState(false);
  const [dataInfoOpen, setDataInfoOpen] = useState(false);
  const [startingOAuth, setStartingOAuth] = useState(false);

  const [displayName, setDisplayName] = useState("");
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [projectRef, setProjectRef] = useState("");
  const [orgSlugField, setOrgSlugField] = useState("");
  const [regionUrl, setRegionUrl] = useState("");
  const [teamId, setTeamId] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [error, setError] = useState<string | null>(null);

  const billingQuery = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: open && Boolean(orgId),
  });

  const oauthStatusQuery = useQuery({
    queryKey: ["oauth-status", orgId],
    queryFn: () => api.getOAuthStatus(orgId),
    enabled: open && Boolean(orgId),
  });

  useEffect(() => {
    if (!open || !manifest) return;
    setStep(manifest.oauthSupported && !startOnToken ? "entry" : "token");
    setProfile("monitor");
    setGuideOpen(false);
    setDataInfoOpen(false);
    setStartingOAuth(false);
    setDisplayName("");
    setToken("");
    setEmail("");
    setProjectRef("");
    setOrgSlugField("");
    setRegionUrl("");
    setTeamId("");
    setWebhookSecret("");
    setError(null);
  }, [open, manifest, startOnToken]);

  const usedCount = billingQuery.data?.usage.connections.used ?? 0;
  const limitCount = billingQuery.data?.usage.connections.limit ?? null;
  const atLimit = limitCount !== null && usedCount >= limitCount;
  const planName = billingQuery.data?.planName ?? "Starter";
  const oauthConfigured = Boolean(
    manifest && oauthStatusQuery.data?.configured[manifest.id],
  );

  const activePermissions = manifest
    ? profile === "deploy" && manifest.tokenForm.permissionsByProfile.deploy
      ? manifest.tokenForm.permissionsByProfile.deploy
      : manifest.tokenForm.permissionsByProfile.monitor
    : [];

  async function handleStartOAuth() {
    if (!manifest || !oauthConfigured || startingOAuth) return;
    setError(null);
    setStartingOAuth(true);
    try {
      const { authorizeUrl } = await api.startOAuthConnection(
        manifest.id,
        {
          profile,
          returnTo,
          regionUrl: regionUrl.trim() || undefined,
        },
        orgId,
      );
      window.location.assign(authorizeUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start OAuth connection.");
      setStartingOAuth(false);
    }
  }

  const createMutation = useMutation({
    mutationFn: () => {
      if (!manifest) throw new Error("No provider selected.");
      const scopes = [`profile:${profile}`, ...activePermissions];
      return api.createConnection(
        {
          provider: manifest.id,
          displayName: displayName.trim() || `${manifest.name} (${profile})`,
          scopes,
          credentials: {
            token: token.trim(),
            ...(teamId.trim() ? { teamId: teamId.trim() } : {}),
            ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
            ...(email.trim() ? { email: email.trim() } : {}),
            ...(projectRef.trim() ? { projectRef: projectRef.trim() } : {}),
            ...(orgSlugField.trim() ? { orgSlug: orgSlugField.trim() } : {}),
            ...(regionUrl.trim() ? { regionUrl: regionUrl.trim() } : {}),
          },
        },
        orgId,
      );
    },
    onSuccess: (created) => {
      setToken("");
      setWebhookSecret("");
      setTeamId("");
      setEmail("");
      setProjectRef("");
      setOrgSlugField("");
      setRegionUrl("");
      setDisplayName("");
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      void queryClient.invalidateQueries({ queryKey: ["billing"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      onConnected?.(created);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Could not verify credentials.");
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (atLimit || !manifest || manifest.tokenForm.oauthOnly) return;
    if (manifest.tokenForm.supportsEmail && !email.trim().includes("@")) {
      setError("Enter your Upstash account email.");
      return;
    }
    if (token.trim().length < 8) {
      setError("Enter a valid token of at least 8 characters.");
      return;
    }
    createMutation.mutate();
  }

  return (
    <Dialog open={open && Boolean(manifest)} onOpenChange={onOpenChange}>
      {/* Strictly adheres to @stepfield/ui modal scale: p-5, rounded-2xl, max-w-96 / max-w-md */}
      <DialogContent className={step === "entry" ? "max-w-96" : "max-w-md"}>
        {manifest ? (
          atLimit ? (
            <>
              <DialogHeader>
                <div className="mb-2 flex size-9 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
                  <BrandMark id={manifest.id as BrandMarkId} className="size-4" />
                </div>
                <DialogTitle>{manifest.name}</DialogTitle>
                <DialogDescription>
                  {planName} plan limit reached ({usedCount} / {limitCount}). Remove an
                  unused connection or upgrade your plan to add another provider.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="secondary" size="md" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
                <Button asChild variant="primary" size="md">
                  <a
                    href={orgSlug ? buildWorkspacePath(orgSlug, "billing") : "/billing"}
                    onClick={() => onOpenChange(false)}
                  >
                    View plans
                    <ArrowRight size={14} aria-hidden />
                  </a>
                </Button>
              </DialogFooter>
            </>
          ) : step === "entry" ? (
            /* View A — Exact workspace-setup density: centered size-9 icon box, text-[17px]/6 title, h-9 Buttons */
            <div className="flex flex-col items-center text-center">
              <div className="mx-auto mb-3.5 flex size-9 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
                <BrandMark id={manifest.id as BrandMarkId} className="size-4.5" />
              </div>

              <DialogTitle>
                {gateTitle ?? `Connect ${manifest.name}`}
              </DialogTitle>
              <DialogDescription className="mt-1">
                {gateDescription ?? manifest.note}
              </DialogDescription>

              {manifest.supportsDeployProfile &&
              manifest.tokenForm.permissionsByProfile.deploy ? (
                <div
                  role="tablist"
                  aria-label="Permission profile"
                  className="mt-3.5 inline-flex items-center rounded-lg border border-sf-line bg-sf-inset p-0.5"
                >
                  {(
                    [
                      { id: "monitor" as const, label: "Monitor" },
                      { id: "deploy" as const, label: "Deploy" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={profile === opt.id}
                      onClick={() => setProfile(opt.id)}
                      className={`h-6 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors ${
                        profile === opt.id
                          ? "bg-foreground text-background"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : null}

              {error ? (
                <p
                  role="alert"
                  className="mt-3 w-full rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-left text-xs/relaxed text-accent-ink"
                >
                  {error}
                </p>
              ) : null}

              <div className="mt-4 flex w-full flex-col gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={!oauthConfigured || startingOAuth}
                  onClick={() => void handleStartOAuth()}
                  title={
                    oauthConfigured
                      ? `Continue with ${manifest.name}`
                      : `OAuth credentials (${manifest.oauthEnvHint ?? "client ID/secret"}) not configured yet`
                  }
                  className="w-full"
                >
                  <BrandMark id={manifest.id as BrandMarkId} className="size-3.5" />
                  <span>
                    {startingOAuth
                      ? `Redirecting to ${manifest.name}…`
                      : oauthConfigured
                        ? `Connect ${manifest.name}`
                        : `Connect ${manifest.name} (OAuth pending)`}
                  </span>
                </Button>

                {!manifest.tokenForm.oauthOnly ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => setStep("token")}
                    className="w-full"
                  >
                    <Key size={14} aria-hidden />
                    <span>{manifest.tokenForm.title}</span>
                  </Button>
                ) : null}
              </div>

              {!oauthConfigured ? (
                <p className="mt-3 text-xs/relaxed text-muted-foreground">
                  OAuth activates once{" "}
                  <span className="font-mono text-foreground/85">
                    {manifest.oauthEnvHint ?? "client credentials"}
                  </span>{" "}
                  are added.
                </p>
              ) : manifest.oauthNote ? (
                <p className="mt-3 text-xs/relaxed text-muted-foreground">
                  {manifest.oauthNote}
                </p>
              ) : null}
            </div>
          ) : (
            /* View B — Scoped Token / API Key Form strictly using @stepfield/ui p-5, space-y-3.5, h-9 controls */
            <form onSubmit={handleSubmit} noValidate>
              <DialogHeader>
                <DialogTitle>{manifest.tokenForm.title}</DialogTitle>
                <DialogDescription>{manifest.tokenForm.description}</DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-3.5">
                {manifest.supportsDeployProfile &&
                manifest.tokenForm.permissionsByProfile.deploy &&
                !manifest.tokenForm.oauthOnly ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-3 py-2">
                    <span className="text-xs font-medium text-foreground">
                      Permission profile
                    </span>
                    <div
                      role="tablist"
                      aria-label="Permission profile"
                      className="inline-flex items-center rounded-md border border-sf-line bg-sf-panel p-0.5"
                    >
                      {(
                        [
                          { id: "monitor" as const, label: "Monitor" },
                          { id: "deploy" as const, label: "Deploy" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={profile === opt.id}
                          onClick={() => setProfile(opt.id)}
                          className={`h-6 cursor-pointer rounded px-2 text-xs font-medium transition-colors ${
                            profile === opt.id
                              ? "bg-foreground text-background"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {error ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs/relaxed text-accent-ink"
                  >
                    {error}
                  </p>
                ) : null}

                {manifest.tokenForm.oauthOnly ? (
                  <div className="rounded-lg border border-sf-line bg-sf-inset px-3.5 py-3 text-xs/relaxed text-muted-foreground">
                    <p className="font-medium text-foreground">
                      OAuth configuration required
                    </p>
                    <p className="mt-1">
                      Add{" "}
                      <span className="font-mono text-foreground/90">
                        {manifest.oauthEnvHint}
                      </span>{" "}
                      in <span className="font-mono text-foreground/90">.env.local</span> to
                      enable {manifest.name}.
                    </p>
                  </div>
                ) : (
                  <>
                    {manifest.tokenForm.supportsEmail ? (
                      <div>
                        <Label htmlFor="cp-email" className="mb-1.5">
                          Account email{" "}
                          <span className="text-accent" aria-hidden="true">
                            *
                          </span>
                        </Label>
                        <Input
                          id="cp-email"
                          type="email"
                          size="md"
                          required
                          autoFocus
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder="you@company.com"
                        />
                      </div>
                    ) : null}

                    <div>
                      <Label htmlFor="cp-token" className="mb-1.5">
                        {manifest.tokenForm.tokenLabel}{" "}
                        <span className="text-accent" aria-hidden="true">
                          *
                        </span>
                      </Label>
                      <Input
                        id="cp-token"
                        type="password"
                        size="md"
                        autoFocus={!manifest.tokenForm.supportsEmail}
                        required
                        minLength={8}
                        value={token}
                        onChange={(e) => {
                          setToken(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder={manifest.tokenForm.tokenPlaceholder}
                        className="font-mono text-xs"
                      />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="cp-label" className="mb-1.5">
                          Display name{" "}
                          <span className="font-normal text-muted-foreground">(optional)</span>
                        </Label>
                        <Input
                          id="cp-label"
                          size="md"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder={`Production ${manifest.name}`}
                        />
                      </div>

                      {manifest.tokenForm.supportsTeamId ? (
                        <div>
                          <Label htmlFor="cp-team-id" className="mb-1.5">
                            Team ID{" "}
                            <span className="font-normal text-muted-foreground">(optional)</span>
                          </Label>
                          <Input
                            id="cp-team-id"
                            size="md"
                            value={teamId}
                            onChange={(e) => setTeamId(e.target.value)}
                            placeholder="team_..."
                            className="font-mono text-xs"
                          />
                        </div>
                      ) : manifest.tokenForm.supportsProjectRef ? (
                        <div>
                          <Label htmlFor="cp-proj-ref" className="mb-1.5">
                            Project ref{" "}
                            <span className="font-normal text-muted-foreground">(PAT)</span>
                          </Label>
                          <Input
                            id="cp-proj-ref"
                            size="md"
                            value={projectRef}
                            onChange={(e) => setProjectRef(e.target.value)}
                            placeholder="proj_..."
                            className="font-mono text-xs"
                          />
                        </div>
                      ) : manifest.tokenForm.supportsOrgSlug ? (
                        <div>
                          <Label htmlFor="cp-org-slug" className="mb-1.5">
                            {manifest.id === "neon" ? "Org ID" : "Org slug"}{" "}
                            <span className="font-normal text-muted-foreground">(optional)</span>
                          </Label>
                          <Input
                            id="cp-org-slug"
                            size="md"
                            value={orgSlugField}
                            onChange={(e) => setOrgSlugField(e.target.value)}
                            placeholder={manifest.id === "fly" ? "personal" : "my-org"}
                            className="font-mono text-xs"
                          />
                        </div>
                      ) : manifest.tokenForm.supportsWebhookSecret ? (
                        <div>
                          <Label htmlFor="cp-wh" className="mb-1.5">
                            Webhook secret{" "}
                            <span className="font-normal text-muted-foreground">(optional)</span>
                          </Label>
                          <Input
                            id="cp-wh"
                            type="password"
                            size="md"
                            value={webhookSecret}
                            onChange={(e) => setWebhookSecret(e.target.value)}
                            placeholder="HMAC secret"
                            className="font-mono text-xs"
                          />
                        </div>
                      ) : null}
                    </div>

                    {manifest.tokenForm.supportsRegionUrl ? (
                      <div>
                        <Label htmlFor="cp-region" className="mb-1.5">
                          Region host{" "}
                          <span className="font-normal text-muted-foreground">(optional)</span>
                        </Label>
                        <Input
                          id="cp-region"
                          type="url"
                          size="md"
                          value={regionUrl}
                          onChange={(e) => setRegionUrl(e.target.value)}
                          placeholder={
                            manifest.id === "posthog"
                              ? "https://us.posthog.com or https://eu.posthog.com"
                              : "https://sentry.io or https://de.sentry.io"
                          }
                          className="font-mono text-xs"
                        />
                      </div>
                    ) : null}

                    {manifest.tokenForm.supportsTeamId &&
                    manifest.tokenForm.supportsWebhookSecret ? (
                      <div>
                        <Label htmlFor="cp-wh-extra" className="mb-1.5">
                          Webhook secret{" "}
                          <span className="font-normal text-muted-foreground">(optional)</span>
                        </Label>
                        <Input
                          id="cp-wh-extra"
                          type="password"
                          size="md"
                          value={webhookSecret}
                          onChange={(e) => setWebhookSecret(e.target.value)}
                          placeholder="HMAC verification secret"
                          className="font-mono text-xs"
                        />
                      </div>
                    ) : null}
                  </>
                )}

                {/* Collapsible instructions — starts closed by default and animates smoothly */}
                <div className="rounded-lg border border-sf-line bg-sf-inset px-3 py-2.5">
                  <button
                    type="button"
                    aria-expanded={guideOpen}
                    aria-controls="cp-token-guide"
                    onClick={() => setGuideOpen((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-xs font-medium text-foreground"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <InfoCircle
                        size={14}
                        className="shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <span>{manifest.tokenForm.guideTitle}</span>
                    </span>
                    <ChevronDown
                      size={14}
                      aria-hidden
                      className={`shrink-0 text-muted-foreground transition-transform duration-200 ease-sf motion-reduce:transition-none ${
                        guideOpen ? "rotate-180" : "rotate-0"
                      }`}
                    />
                  </button>

                  <AnimatedCollapse open={guideOpen} id="cp-token-guide">
                    <ol className="list-decimal space-y-1 pt-2.5 pl-4 text-xs/relaxed text-muted-foreground">
                      <li>
                        Go to{" "}
                        <a
                          href={manifest.tokenForm.portalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          tabIndex={guideOpen ? 0 : -1}
                          className="font-medium text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground"
                        >
                          {manifest.tokenForm.portalLabel}
                        </a>
                      </li>
                      <li>
                        {manifest.tokenForm.steps[0]}
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-foreground/85">
                          {activePermissions.map((perm) => (
                            <li key={perm}>{perm}</li>
                          ))}
                        </ul>
                      </li>
                      {manifest.tokenForm.steps.slice(1).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ol>
                  </AnimatedCollapse>
                </div>

                {/* Expandable data usage notice with smooth animation & explicit close button */}
                <AnimatedCollapse open={dataInfoOpen} id="cp-data-notice">
                  <div className="rounded-lg border border-sf-line bg-sf-inset px-3 py-2.5 text-xs/relaxed text-muted-foreground">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <p className="font-medium text-foreground">
                        How Stepfield uses your data
                      </p>
                      <button
                        type="button"
                        onClick={() => setDataInfoOpen(false)}
                        aria-label="Close data usage notice"
                        tabIndex={dataInfoOpen ? 0 : -1}
                        className="flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <X className="size-3.5" strokeWidth={1.8} aria-hidden />
                      </button>
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {manifest.tokenForm.dataUsageSummary.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                </AnimatedCollapse>
              </div>

              <DialogFooter className="justify-between border-t border-sf-line pt-3.5">
                <button
                  type="button"
                  aria-expanded={dataInfoOpen}
                  aria-controls="cp-data-notice"
                  onClick={() => setDataInfoOpen((v) => !v)}
                  className="cursor-pointer text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  How we use data
                </button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      if (hasEntryView) setStep("entry");
                      else onOpenChange(false);
                    }}
                  >
                    {hasEntryView ? "Go back" : "Cancel"}
                  </Button>
                  {!manifest.tokenForm.oauthOnly ? (
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={createMutation.isPending}
                    >
                      {createMutation.isPending ? "Verifying…" : "Proceed"}
                    </Button>
                  ) : null}
                </div>
              </DialogFooter>
            </form>
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
