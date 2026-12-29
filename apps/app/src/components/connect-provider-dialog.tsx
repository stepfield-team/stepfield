import { getConnectManifest } from "@stepfield/connectors/manifests";
import type { ConnectionUpsertResult, ProviderId } from "@stepfield/contracts";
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
import { ArrowUpRight, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import ArrowRight from "reicon-react/icons/ArrowRight";
import ChevronDown from "reicon-react/icons/ChevronDown";
import InfoCircle from "reicon-react/icons/InfoCircle";
import Key from "reicon-react/icons/Key";
import { ConnectionBridgeGraphic } from "~/components/connection-bridge-graphic";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { WorkspaceLink } from "~/components/workspace-link";
import { ApiClientError, api } from "~/lib/api";
import {
  openOAuthPopup,
  paintPopupPlaceholder,
  subscribeOAuthPopupResult,
  type OAuthPopupResult,
} from "~/lib/oauth-popup";
import { buildWorkspacePath } from "~/lib/workspace-routes";

type ModalStep = "entry" | "token" | "waiting" | "success" | "error";

interface HandshakeOutcome {
  action?: "created" | "updated";
  displayName?: string;
  errorCode?: string;
  errorMessage?: string;
}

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
  replaceConnectionId,
  showSuccessScreen = true,
  onConnected,
  onOAuthComplete,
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
  /** Optional existing connection ID in this workspace to update/rotate in place. */
  replaceConnectionId?: string;
  /** When true (default), shows the bridge success view after connect/update. */
  showSuccessScreen?: boolean;
  onConnected?: (connection: ConnectionUpsertResult) => void;
  onOAuthComplete?: (info: { action?: "created" | "updated"; displayName?: string; connectionId?: string }) => void;
}) {
  const queryClient = useQueryClient();
  const manifest = providerId ? getConnectManifest(providerId) : null;
  const hasEntryView = Boolean(manifest?.oauthSupported) && !startOnToken;

  const [step, setStep] = useState<ModalStep>(hasEntryView ? "entry" : "token");
  const [guideOpen, setGuideOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [dataInfoOpen, setDataInfoOpen] = useState(false);

  // Popup handshake state
  const [startingOAuth, setStartingOAuth] = useState(false);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [popupClosedEarly, setPopupClosedEarly] = useState(false);
  const [outcome, setOutcome] = useState<HandshakeOutcome | null>(null);

  // Token form state
  const [displayName, setDisplayName] = useState("");
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [projectRef, setProjectRef] = useState("");
  const [orgSlugField, setOrgSlugField] = useState("");
  const [regionUrl, setRegionUrl] = useState("");
  const [cfAccessClientId, setCfAccessClientId] = useState("");
  const [cfAccessClientSecret, setCfAccessClientSecret] = useState("");
  const [teamId, setTeamId] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [error, setError] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const handledAttemptRef = useRef<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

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

  const teardownHandshake = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  const closePopupIfOpen = useCallback(() => {
    try {
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
    } catch {
      // Ignore cross-origin close errors.
    }
    popupRef.current = null;
  }, []);

  const invalidateWorkspaceData = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["connections"] });
    void queryClient.invalidateQueries({ queryKey: ["billing"] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
    void queryClient.invalidateQueries({ queryKey: ["services"] });
    void queryClient.invalidateQueries({ queryKey: ["deployments"] });
    void queryClient.invalidateQueries({ queryKey: ["topology"] });
    void queryClient.invalidateQueries({ queryKey: ["project-board"] });
    void queryClient.invalidateQueries({ queryKey: ["linkable-resources"] });
    void queryClient.invalidateQueries({ queryKey: ["analytics"] });
    void queryClient.invalidateQueries({ queryKey: ["projects"] });
    if (providerId === "github") {
      void queryClient.invalidateQueries({ queryKey: ["github-repos"] });
    }
  }, [queryClient, providerId]);

  const finishOAuthAttempt = useCallback(
    (id: string, result: OAuthPopupResult) => {
      if (handledAttemptRef.current === id) return;
      handledAttemptRef.current = id;
      teardownHandshake();
      setStartingOAuth(false);
      setPopupBlocked(false);
      setPopupClosedEarly(false);

      if (result.status === "success") {
        invalidateWorkspaceData();
        onOAuthComplete?.({
          action: result.action,
          displayName: result.name,
          connectionId: result.connectionId,
        });
        setOutcome({
          action: result.action,
          displayName: result.name,
        });
        if (!showSuccessScreen) {
          onOpenChange(false);
          return;
        }
        setStep("success");
        return;
      }

      setOutcome({
        errorCode: result.code ?? "oauth_failed",
        errorMessage: result.message,
      });
      setStep("error");
    },
    [teardownHandshake, invalidateWorkspaceData, onOAuthComplete, showSuccessScreen, onOpenChange],
  );

  // Reset modal state whenever opened or provider changes
  useEffect(() => {
    if (!open || !manifest) {
      teardownHandshake();
      return;
    }
    teardownHandshake();
    handledAttemptRef.current = null;
    setStep(manifest.oauthSupported && !startOnToken ? "entry" : "token");
    setGuideOpen(false);
    setDataInfoOpen(false);
    setStartingOAuth(false);
    setAttemptId(null);
    setAuthorizeUrl(null);
    setPopupBlocked(false);
    setPopupClosedEarly(false);
    setOutcome(null);
    setDisplayName("");
    setToken("");
    setEmail("");
    setProjectRef("");
    setOrgSlugField("");
    setRegionUrl("");
    setTeamId("");
    setWebhookSecret("");
    setError(null);
  }, [open, manifest, startOnToken, teardownHandshake]);

  // Attach popup listeners + server polling fallback while waiting on an OAuth attempt
  useEffect(() => {
    if (!open || step !== "waiting" || !attemptId) return;

    const unsubscribe = subscribeOAuthPopupResult(attemptId, (res) => {
      finishOAuthAttempt(attemptId, res);
    });

    let active = true;
    const pollAttempt = async () => {
      if (!active || handledAttemptRef.current === attemptId) return;
      try {
        const record = await api.getOAuthAttempt(attemptId, orgId);
        if (!active || record.status === "pending") return;
        finishOAuthAttempt(attemptId, {
          source: "stepfield-provider-oauth",
          attemptId,
          provider: record.provider,
          status: record.status,
          action: record.action,
          connectionId: record.connectionId,
          name: record.displayName,
          code: record.errorCode,
          message: record.errorMessage,
        });
      } catch {
        // Transient poll error; next tick will retry.
      }
    };

    const pollTimer = window.setInterval(() => {
      void pollAttempt();
    }, 1500);

    const closedTimer = window.setInterval(() => {
      const popup = popupRef.current;
      if (!popup) return;
      let isClosed = false;
      try {
        isClosed = popup.closed;
      } catch {
        isClosed = false;
      }
      if (isClosed && handledAttemptRef.current !== attemptId) {
        popupRef.current = null;
        // Run one authoritative check in case callback finished right before close.
        void pollAttempt().finally(() => {
          if (active && handledAttemptRef.current !== attemptId) {
            setPopupClosedEarly(true);
          }
        });
      }
    }, 600);

    const cleanup = () => {
      active = false;
      unsubscribe();
      window.clearInterval(pollTimer);
      window.clearInterval(closedTimer);
    };
    cleanupRef.current = cleanup;
    return cleanup;
  }, [open, step, attemptId, orgId, finishOAuthAttempt]);

  const usedCount = billingQuery.data?.usage.connections.used ?? 0;
  const limitCount = billingQuery.data?.usage.connections.limit ?? null;
  const atLimit = limitCount !== null && usedCount >= limitCount;
  const planName = billingQuery.data?.planName ?? "Starter";
  const oauthConfigured = Boolean(
    manifest && oauthStatusQuery.data?.configured[manifest.id],
  );

  const activePermissions = manifest ? manifest.tokenForm.permissions : [];

  async function handleStartOAuth(intent: "default" | "install" = "default") {
    if (!manifest || !oauthConfigured || startingOAuth) return;
    setError(null);
    setOutcome(null);
    setPopupBlocked(false);
    setPopupClosedEarly(false);
    setStartingOAuth(true);

    // Reserve the popup synchronously inside the user gesture so Chrome/Safari/Firefox
    // never block the authorization window after awaiting `/oauth/.../start`.
    const reservedPopup = openOAuthPopup("about:blank", `stepfield_oauth_${manifest.id}`);
    if (reservedPopup) {
      paintPopupPlaceholder(reservedPopup, manifest.name);
      popupRef.current = reservedPopup;
    } else {
      popupRef.current = null;
    }

    try {
      const started = await api.startOAuthConnection(
        manifest.id,
        {
          returnTo,
          mode: "popup",
          intent,
          regionUrl: regionUrl.trim() || undefined,
          replaceConnectionId,
        },
        orgId,
      );
      handledAttemptRef.current = null;
      setAttemptId(started.attemptId);
      setAuthorizeUrl(started.authorizeUrl);

      if (reservedPopup && !reservedPopup.closed) {
        try {
          reservedPopup.location.replace(started.authorizeUrl);
          reservedPopup.focus();
        } catch {
          setPopupBlocked(true);
        }
      } else {
        setPopupBlocked(true);
      }

      setStartingOAuth(false);
      setStep("waiting");
    } catch (err) {
      if (reservedPopup && !reservedPopup.closed) {
        try {
          reservedPopup.close();
        } catch {
          // Ignore close error.
        }
      }
      popupRef.current = null;
      setStartingOAuth(false);
      setError(err instanceof Error ? err.message : "Could not start OAuth connection.");
    }
  }

  function handleReopenPopup() {
    if (!authorizeUrl || !manifest) {
      void handleStartOAuth();
      return;
    }
    setPopupClosedEarly(false);
    const popup = openOAuthPopup(authorizeUrl, `stepfield_oauth_${manifest.id}`);
    if (popup) {
      popupRef.current = popup;
      setPopupBlocked(false);
    } else {
      setPopupBlocked(true);
    }
  }

  function handleCancelWaiting() {
    teardownHandshake();
    closePopupIfOpen();
    handledAttemptRef.current = attemptId;
    setAttemptId(null);
    setAuthorizeUrl(null);
    setPopupBlocked(false);
    setPopupClosedEarly(false);
    setStep(hasEntryView ? "entry" : "token");
  }

  const createMutation = useMutation({
    mutationFn: () => {
      if (!manifest) throw new Error("No provider selected.");
      const scopes = [...activePermissions];
      return api.createConnection(
        {
          provider: manifest.id,
          displayName: displayName.trim() || `${manifest.name} (read-only)`,
          replaceConnectionId,
          scopes,
          credentials: {
            token: token.trim(),
            ...(teamId.trim() ? { teamId: teamId.trim() } : {}),
            ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
            ...(email.trim() ? { email: email.trim() } : {}),
            ...(projectRef.trim() ? { projectRef: projectRef.trim() } : {}),
            ...(orgSlugField.trim() ? { orgSlug: orgSlugField.trim() } : {}),
            ...(regionUrl.trim() ? { regionUrl: regionUrl.trim() } : {}),
            ...(cfAccessClientId.trim() && cfAccessClientSecret.trim()
              ? {
                  cfAccessClientId: cfAccessClientId.trim(),
                  cfAccessClientSecret: cfAccessClientSecret.trim(),
                }
              : {}),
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
      setCfAccessClientId("");
      setCfAccessClientSecret("");
      setAdvancedOpen(false);
      setDisplayName("");
      setError(null);
      invalidateWorkspaceData();
      onConnected?.(created);

      if (!showSuccessScreen) {
        onOpenChange(false);
        return;
      }

      setOutcome({
        action: created.action ?? "created",
        displayName: created.displayName,
      });
      setStep("success");
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === "account_already_connected") {
        setError(null);
        setOutcome({
          errorCode: "account_already_connected",
          errorMessage: err.message,
        });
        setStep("error");
        return;
      }
      if (err instanceof ApiClientError && err.code === "plan_limit_reached") {
        setError(null);
        setOutcome({
          errorCode: "plan_limit_reached",
          errorMessage: err.message,
        });
        setStep("error");
        return;
      }
      setError(err instanceof Error ? err.message : "Could not verify credentials.");
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!manifest || manifest.tokenForm.oauthOnly) return;
    if (manifest.tokenForm.supportsEmail && !email.trim().includes("@")) {
      setError("Enter your Upstash account email.");
      return;
    }
    if (manifest.id === "coolify" && !/^https?:\/\/.+/i.test(regionUrl.trim())) {
      setError("Enter your Coolify instance URL (e.g. https://coolify.yourdomain.com).");
      return;
    }
    if (token.trim().length < 8) {
      setError("Enter a valid token of at least 8 characters.");
      return;
    }
    createMutation.mutate();
  }

  function handleDialogOpenChange(next: boolean) {
    if (!next) {
      teardownHandshake();
      if (step === "waiting") {
        closePopupIfOpen();
      }
    }
    onOpenChange(next);
  }

  const isBridgeView = step === "waiting" || step === "success" || step === "error";
  const isLinkedElsewhere = outcome?.errorCode === "account_already_connected";
  const isPlanLimitError = outcome?.errorCode === "plan_limit_reached";
  const isUpdated = outcome?.action === "updated";

  return (
    <Dialog open={open && Boolean(manifest)} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        className={
          isBridgeView
            ? "max-w-md overflow-hidden p-0"
            : step === "entry"
              ? "max-w-96"
              : "max-w-md"
        }
      >
        {manifest ? (
          step === "waiting" ? (
            /* Bridge View 1 — Waiting for popup authorization (matches Image 2) */
            <div>
              <ConnectionBridgeGraphic
                providerId={manifest.id as BrandMarkId}
                status="waiting"
                className="border-b border-sf-line"
              />

              <div className="px-6 py-5">
                <DialogTitle className="text-[20px]/7 font-semibold tracking-[-0.025em]">
                  Finish connecting {manifest.name}
                </DialogTitle>
                <DialogDescription className="mt-1.5 text-[13.5px]/relaxed">
                  {popupBlocked
                    ? `Your browser blocked the ${manifest.name} popup window. Open it below to approve access.`
                    : popupClosedEarly
                      ? `The ${manifest.name} window closed before confirmation. Reopen it to finish connecting.`
                      : `Approve access in the ${manifest.name} window that opened. This updates when ${manifest.name} confirms.`}
                </DialogDescription>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sf-line px-6 py-4">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <span
                    className={`size-1.5 rounded-full ${
                      popupBlocked || popupClosedEarly
                        ? "bg-status-warn"
                        : "animate-pulse bg-[#4f8cff]"
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    {popupBlocked
                      ? "Popup blocked"
                      : popupClosedEarly
                        ? "Window closed"
                        : `Waiting for ${manifest.name}`}
                  </span>
                </span>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleCancelWaiting}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleReopenPopup}
                  >
                    <span>
                      {popupBlocked ? `Open ${manifest.name}` : `Reopen ${manifest.name}`}
                    </span>
                    <ArrowUpRight className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </div>
          ) : step === "success" ? (
            /* Bridge View 2 — Connected / Updated confirmation */
            <div>
              <ConnectionBridgeGraphic
                providerId={manifest.id as BrandMarkId}
                status="success"
                className="border-b border-sf-line"
              />

              <div className="px-6 py-5">
                <DialogTitle className="text-[20px]/7 font-semibold tracking-[-0.025em]">
                  {isUpdated
                    ? `${manifest.name} connection updated`
                    : `${manifest.name} connected`}
                </DialogTitle>
                <DialogDescription className="mt-1.5 text-[13.5px]/relaxed">
                  {outcome?.displayName ? (
                    <>
                      Credentials for{" "}
                      <span className="font-medium text-foreground">
                        {outcome.displayName}
                      </span>{" "}
                      are verified and encrypted in your vault. Sync is running now.
                    </>
                  ) : (
                    `Verified credentials are encrypted in your organization vault. Sync is running now.`
                  )}
                </DialogDescription>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-sf-line px-6 py-4">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-status-ok">
                  <span className="size-1.5 rounded-full bg-status-ok" aria-hidden="true" />
                  <span>{isUpdated ? "Updated" : "Connected"}</span>
                </span>

                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => handleDialogOpenChange(false)}
                >
                  Done
                </Button>
              </div>
            </div>
          ) : step === "error" ? (
            /* Bridge View 3 — Already connected elsewhere (matches Image 1) & error states */
            <div>
              <ConnectionBridgeGraphic
                providerId={manifest.id as BrandMarkId}
                status="error"
                className="border-b border-sf-line"
              />

              <div className="px-6 py-5">
                <DialogTitle className="text-[20px]/7 font-semibold tracking-[-0.025em]">
                  {isLinkedElsewhere
                    ? `${manifest.name} account already connected`
                    : isPlanLimitError
                      ? `${planName} plan limit reached`
                      : outcome?.errorCode === "oauth_cancelled"
                        ? `${manifest.name} authorization cancelled`
                        : `Could not connect ${manifest.name}`}
                </DialogTitle>
                <DialogDescription className="mt-1.5 text-[13.5px]/relaxed">
                  {isLinkedElsewhere
                    ? `This ${manifest.name} account is already linked to another Stepfield workspace. Disconnect it there or use a different account.`
                    : (outcome?.errorMessage ??
                      `We couldn't complete the connection to ${manifest.name}. Try again or use a different account.`)}
                </DialogDescription>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sf-line px-6 py-4">
                <span className="inline-flex items-center gap-2 text-xs font-medium text-status-alert">
                  <span className="size-1.5 rounded-full bg-status-alert" aria-hidden="true" />
                  <span>
                    {isLinkedElsewhere
                      ? "Linked elsewhere"
                      : isPlanLimitError
                        ? "Limit reached"
                        : outcome?.errorCode === "oauth_cancelled"
                          ? "Cancelled"
                          : "Connection failed"}
                  </span>
                </span>

                <div className="flex items-center gap-2">
                  {isPlanLimitError ? (
                    <Button asChild variant="primary" size="sm">
                      <WorkspaceLink
                        href={orgSlug ? buildWorkspacePath(orgSlug, "billing") : "/billing"}
                        onClick={() => handleDialogOpenChange(false)}
                      >
                        View plans
                        <ArrowRight size={13} aria-hidden />
                      </WorkspaceLink>
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          if (isLinkedElsewhere) {
                            handleDialogOpenChange(false);
                            return;
                          }
                          setOutcome(null);
                          setStep(hasEntryView ? "entry" : "token");
                        }}
                      >
                        {isLinkedElsewhere ? "Close" : "Back"}
                      </Button>

                      {manifest.oauthSupported && oauthConfigured ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={startingOAuth}
                          onClick={() =>
                            void handleStartOAuth(
                              isLinkedElsewhere && manifest.id === "github" ? "install" : "default",
                            )
                          }
                        >
                          <span>
                            {isLinkedElsewhere && manifest.id === "github"
                              ? "Install on another account"
                              : `Reconnect ${manifest.name}`}
                          </span>
                          <ArrowUpRight
                            className="size-3.5"
                            strokeWidth={1.9}
                            aria-hidden="true"
                          />
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setOutcome(null);
                            setStep("token");
                          }}
                        >
                          Use different token
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : step === "entry" ? (
            /* View A — OAuth entry + profile selector */
            <div className="flex flex-col items-center text-center">
              <div className="mx-auto mb-3.5 flex size-9 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
                <BrandMark id={manifest.id as BrandMarkId} className="size-4.5" />
              </div>

              <DialogTitle>
                {gateTitle ??
                  (replaceConnectionId
                    ? `Reconnect ${manifest.name}`
                    : `Connect ${manifest.name}`)}
              </DialogTitle>
              <DialogDescription className="mt-1">
                {gateDescription ?? manifest.note}
              </DialogDescription>

              {atLimit && !replaceConnectionId ? (
                <p className="mt-3 w-full rounded-lg border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-left text-xs/relaxed text-status-warn">
                  {planName} limit reached ({usedCount} / {limitCount}). Reconnecting an
                  existing account still works; adding a new account requires an upgrade.
                </p>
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
                      ? `Continue with ${manifest.name} in a new window`
                      : `OAuth credentials (${manifest.oauthEnvHint ?? "client ID/secret"}) not configured yet`
                  }
                  className="w-full"
                >
                  <BrandMark id={manifest.id as BrandMarkId} className="size-3.5" />
                  <span>
                    {startingOAuth
                      ? `Opening ${manifest.name}…`
                      : oauthConfigured
                        ? replaceConnectionId
                          ? `Reconnect ${manifest.name}`
                          : `Connect ${manifest.name}`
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
            /* View B — Scoped Token / API Key Form */
            <form onSubmit={handleSubmit} noValidate>
              <DialogHeader>
                <DialogTitle>
                  {replaceConnectionId ? `Update ${manifest.name} token` : manifest.tokenForm.title}
                </DialogTitle>
                <DialogDescription>{manifest.tokenForm.description}</DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-3.5">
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
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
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
                        className="sf-secret-input font-mono text-xs"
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
                            type="text"
                            autoComplete="off"
                            spellCheck={false}
                            size="md"
                            value={webhookSecret}
                            onChange={(e) => setWebhookSecret(e.target.value)}
                            placeholder="HMAC secret"
                            className="sf-secret-input font-mono text-xs"
                          />
                        </div>
                      ) : null}
                    </div>

                    {manifest.tokenForm.supportsRegionUrl ? (
                      <div>
                        <Label htmlFor="cp-region" className="mb-1.5">
                          {manifest.id === "coolify" ? (
                            "Coolify instance URL"
                          ) : (
                            <>
                              Region host{" "}
                              <span className="font-normal text-muted-foreground">(optional)</span>
                            </>
                          )}
                        </Label>
                        <Input
                          id="cp-region"
                          type="url"
                          size="md"
                          required={manifest.id === "coolify"}
                          value={regionUrl}
                          onChange={(e) => {
                            setRegionUrl(e.target.value);
                            if (error) setError(null);
                          }}
                          placeholder={
                            manifest.id === "coolify"
                              ? "https://coolify.yourdomain.com"
                              : manifest.id === "posthog"
                                ? "https://us.posthog.com or https://eu.posthog.com"
                                : "https://sentry.io or https://de.sentry.io"
                          }
                          className="font-mono text-xs"
                        />
                      </div>
                    ) : null}

                    {manifest.id === "coolify" ? (
                      <div className="rounded-lg border border-sf-line bg-sf-inset/60">
                        <button
                          type="button"
                          aria-expanded={advancedOpen}
                          aria-controls="cp-coolify-advanced"
                          onClick={() => setAdvancedOpen((v) => !v)}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-sf-hover/60 rounded-lg"
                        >
                          <span className="inline-flex items-center gap-2">
                            <span>Advanced</span>
                            {cfAccessClientId.trim() || cfAccessClientSecret.trim() ? (
                              <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-xs font-medium text-accent-ink">
                                Configured
                              </span>
                            ) : (
                              <span className="font-normal text-muted-foreground">
                                Cloudflare Access
                              </span>
                            )}
                          </span>
                          <ChevronDown
                            className={`size-3.5 text-muted-foreground transition-transform duration-150 ${
                              advancedOpen ? "rotate-180" : ""
                            }`}
                            aria-hidden
                          />
                        </button>

                        {advancedOpen ? (
                          <div
                            id="cp-coolify-advanced"
                            className="space-y-2.5 border-t border-sf-line px-3 pt-2.5 pb-3"
                          >
                            <p className="text-xs/relaxed text-muted-foreground">
                              Add a Cloudflare Access Service Token if your Coolify instance sits
                              behind Cloudflare Zero Trust Access.
                            </p>
                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <div>
                                <Label htmlFor="cp-cf-client-id" className="mb-1">
                                  CF-Access-Client-Id
                                </Label>
                                <Input
                                  id="cp-cf-client-id"
                                  type="text"
                                  autoComplete="off"
                                  spellCheck={false}
                                  size="sm"
                                  value={cfAccessClientId}
                                  onChange={(e) => setCfAccessClientId(e.target.value)}
                                  placeholder="xxxx.access"
                                  className="font-mono text-xs"
                                />
                              </div>
                              <div>
                                <Label htmlFor="cp-cf-client-secret" className="mb-1">
                                  CF-Access-Client-Secret
                                </Label>
                                <Input
                                  id="cp-cf-client-secret"
                                  type="text"
                                  autoComplete="off"
                                  spellCheck={false}
                                  size="sm"
                                  value={cfAccessClientSecret}
                                  onChange={(e) => setCfAccessClientSecret(e.target.value)}
                                  placeholder="Service token secret"
                                  className="sf-secret-input font-mono text-xs"
                                />
                              </div>
                            </div>
                          </div>
                        ) : null}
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
                          type="text"
                          autoComplete="off"
                          spellCheck={false}
                          size="md"
                          value={webhookSecret}
                          onChange={(e) => setWebhookSecret(e.target.value)}
                          placeholder="HMAC verification secret"
                          className="sf-secret-input font-mono text-xs"
                        />
                      </div>
                    ) : null}
                  </>
                )}

                {/* Collapsible instructions */}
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

                {/* Expandable data usage notice */}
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
                      else handleDialogOpenChange(false);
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
                      {createMutation.isPending
                        ? "Verifying…"
                        : replaceConnectionId
                          ? "Update"
                          : "Proceed"}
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
