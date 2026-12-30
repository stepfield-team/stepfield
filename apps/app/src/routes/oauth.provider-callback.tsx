import { PROVIDER_CATALOG } from "@stepfield/connectors/catalog";
import { PROVIDER_IDS, type GitHubInstallOption, type ProviderId } from "@stepfield/contracts";
import { Badge, Button, Skeleton } from "@stepfield/ui";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import Add from "reicon-react/icons/Add";
import Buildings from "reicon-react/icons/Buildings";
import ChevronRight from "reicon-react/icons/ChevronRight";
import User from "reicon-react/icons/User";
import { ConnectionBridgeGraphic } from "~/components/connection-bridge-graphic";
import type { BrandMarkId } from "~/components/provider-marks";
import { api } from "~/lib/api";
import {
  OAUTH_POPUP_SOURCE,
  publishOAuthPopupResult,
  type OAuthPopupResult,
} from "~/lib/oauth-popup";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/oauth/provider-callback")({
  head: () => ({
    meta: [{ title: "Connecting provider — Stepfield" }],
  }),
  component: OAuthProviderCallbackPage,
});

function isProviderId(value: string | null): value is ProviderId {
  return Boolean(value) && (PROVIDER_IDS as readonly string[]).includes(value!);
}

function getProviderLabel(provider: string | undefined): string {
  if (!provider) return "Provider";
  return PROVIDER_CATALOG.find((p) => p.id === provider)?.name ?? provider;
}

function OAuthProviderCallbackPage() {
  const sentRef = useRef(false);
  const [closeBlocked, setCloseBlocked] = useState(false);
  const [selectOptions, setSelectOptions] = useState<GitHubInstallOption[] | null>(null);
  const [selectError, setSelectError] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const queryInfo = useMemo(() => {
    if (typeof window === "undefined") {
      return {
        isLoading: true,
        isSelect: false,
        selectToken: "",
        payload: { source: OAUTH_POPUP_SOURCE, status: "error", code: "loading" } as OAuthPopupResult,
      };
    }
    const params = new URLSearchParams(window.location.search);
    const rawStatus = params.get("status");
    const isSelect = rawStatus === "select" && Boolean(params.get("selectToken"));
    const status = rawStatus === "success" ? "success" : "error";
    const actionRaw = params.get("action");
    return {
      isLoading: false,
      isSelect,
      selectToken: params.get("selectToken") ?? "",
      payload: {
        source: OAUTH_POPUP_SOURCE,
        attemptId: params.get("attemptId") ?? undefined,
        provider: params.get("provider") ?? undefined,
        status,
        action:
          actionRaw === "updated" ? "updated" : actionRaw === "created" ? "created" : undefined,
        connectionId: params.get("connectionId") ?? undefined,
        code: params.get("code") ?? undefined,
        name: params.get("name") ?? undefined,
        message: params.get("message") ?? undefined,
        orgSlug: params.get("orgSlug") ?? undefined,
      } as OAuthPopupResult,
    };
  }, []);

  const payload = queryInfo.payload;

  useEffect(() => {
    if (!queryInfo.isSelect || !queryInfo.selectToken) return;
    let active = true;
    api
      .getGitHubSelection(queryInfo.selectToken)
      .then((res) => {
        if (!active) return;
        setSelectOptions(res.options);
      })
      .catch((err) => {
        if (!active) return;
        setSelectError(
          err instanceof Error
            ? err.message
            : "Selection session expired. Close this window and try again.",
        );
      });
    return () => {
      active = false;
    };
  }, [queryInfo.isSelect, queryInfo.selectToken]);

  useEffect(() => {
    if (sentRef.current || queryInfo.isLoading || queryInfo.isSelect) return;
    sentRef.current = true;
    publishOAuthPopupResult(payload);

    if (payload.status === "success") {
      const timer = window.setTimeout(() => {
        try {
          window.close();
        } catch {
          // Ignore close failure.
        }
        window.setTimeout(() => {
          if (!window.closed) setCloseBlocked(true);
        }, 180);
      }, 650);
      return () => window.clearTimeout(timer);
    }
  }, [payload, queryInfo.isLoading, queryInfo.isSelect]);

  async function handleChooseInstallation(installationId: string) {
    if (submittingId || !queryInfo.selectToken) return;
    setSubmittingId(installationId);
    setSelectError(null);
    try {
      const res = await api.submitGitHubSelection({
        token: queryInfo.selectToken,
        installationId,
      });
      window.location.replace(res.redirectUrl);
    } catch (err) {
      setSubmittingId(null);
      setSelectError(
        err instanceof Error ? err.message : "Could not connect selected GitHub account.",
      );
    }
  }

  async function handleInstallNew() {
    if (submittingId || !queryInfo.selectToken) return;
    setSubmittingId("__new__");
    setSelectError(null);
    try {
      const res = await api.submitGitHubSelection({
        token: queryInfo.selectToken,
        action: "install_new",
      });
      window.location.replace(res.redirectUrl);
    } catch (err) {
      setSubmittingId(null);
      setSelectError(
        err instanceof Error ? err.message : "Could not open GitHub App installation.",
      );
    }
  }

  const providerId: BrandMarkId | null = isProviderId(payload.provider ?? null)
    ? (payload.provider as ProviderId)
    : null;
  const providerName = getProviderLabel(payload.provider);
  const isSuccess = payload.status === "success";
  const isLinkedElsewhere = !isSuccess && payload.code === "account_already_connected";
  const isUpdated = isSuccess && payload.action === "updated";

  const returnHref = payload.orgSlug
    ? buildWorkspacePath(
        payload.orgSlug,
        providerId ? `connections/${providerId}` : "connections",
      )
    : "/connections";

  function handleClose() {
    try {
      window.close();
    } catch {
      // Ignore close restrictions.
    }
    window.setTimeout(() => {
      if (!window.closed) {
        window.location.replace(returnHref);
      }
    }, 120);
  }

  if (queryInfo.isSelect) {
    return (
      <div className="flex min-h-dvh w-full items-center justify-center bg-background p-4 text-foreground">
        <div className="sf-scene-in w-full max-w-md overflow-hidden rounded-2xl border border-sf-line-strong bg-sf-panel shadow-[0_28px_70px_-24px_rgba(0,0,0,0.75)]">
          <ConnectionBridgeGraphic
            providerId="github"
            status="waiting"
            className="border-b border-sf-line"
          />

          <div className="px-6 py-5">
            <h1 className="text-[19px]/7 font-semibold tracking-[-0.025em] text-foreground">
              Choose a GitHub account
            </h1>
            <p className="mt-1 text-[13px]/relaxed text-muted-foreground">
              Select which GitHub installation to connect to this Stepfield workspace.
            </p>

            {selectError ? (
              <p
                role="alert"
                className="mt-3.5 rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs/relaxed text-accent-ink"
              >
                {selectError}
              </p>
            ) : null}

            <div className="mt-4 divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-inset">
              {selectOptions === null ? (
                <div className="space-y-2 p-3">
                  {[0, 1].map((i) => (
                    <div key={i} className="flex h-9 items-center justify-between gap-3 px-1">
                      <div className="flex items-center gap-2.5">
                        <Skeleton className="size-6 shrink-0 rounded-full" delayMs={i * 70} />
                        <Skeleton className="h-3.5 w-36 rounded-full" delayMs={i * 70 + 30} />
                      </div>
                      <Skeleton className="h-5 w-16 shrink-0 rounded-full" delayMs={i * 70 + 60} />
                    </div>
                  ))}
                </div>
              ) : (
                selectOptions.map((opt) => {
                  const locked = opt.status === "connected_elsewhere";
                  const busy = submittingId === opt.installationId;
                  return (
                    <button
                      key={opt.installationId}
                      type="button"
                      disabled={locked || Boolean(submittingId)}
                      onClick={() => void handleChooseInstallation(opt.installationId)}
                      className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                        locked
                          ? "cursor-not-allowed opacity-60"
                          : "cursor-pointer hover:bg-sf-hover"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-sf-line bg-sf-panel text-muted-foreground">
                          {opt.accountType === "Organization" ? (
                            <Buildings size={14} aria-hidden />
                          ) : (
                            <User size={14} aria-hidden />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-medium text-foreground">
                            {opt.accountLogin}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {opt.accountType === "Organization" ? "Organization" : "Personal account"}
                          </span>
                        </span>
                      </span>

                      <span className="flex shrink-0 items-center gap-1.5">
                        {locked ? (
                          <Badge variant="alert" size="sm">
                            Linked elsewhere
                          </Badge>
                        ) : opt.status === "connected_here" ? (
                          <Badge variant="ok" size="sm">
                            Connected here
                          </Badge>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                            {busy ? "Connecting…" : "Connect"}
                            <ChevronRight size={13} aria-hidden />
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sf-line px-6 py-3.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={Boolean(submittingId)}
              onClick={() => void handleInstallNew()}
            >
              <Add size={13} aria-hidden />
              {submittingId === "__new__" ? "Opening GitHub…" : "Install on another account"}
            </Button>
            <Button variant="ghost" size="sm" onClick={handleClose}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const title = isSuccess
    ? isUpdated
      ? `${providerName} connection updated`
      : `${providerName} connected`
    : isLinkedElsewhere
      ? `${providerName} account already connected`
      : payload.code === "oauth_cancelled"
        ? `${providerName} authorization cancelled`
        : payload.code === "oauth_expired"
          ? "Authorization session expired"
          : `Could not connect ${providerName}`;

  const description = isSuccess
    ? closeBlocked
      ? "Your workspace is updated. You can close this window and return to Stepfield."
      : "Confirming with your Stepfield window… this closes automatically."
    : isLinkedElsewhere
      ? `This ${providerName} account is already linked to another Stepfield workspace. Disconnect it there or use a different account.`
      : (payload.message ?? "Close this window and try connecting again from Stepfield.");

  const statusTone = isSuccess
    ? "bg-status-ok"
    : "bg-status-alert";
  const statusTextTone = isSuccess
    ? "text-status-ok"
    : "text-status-alert";
  const statusLabel = isSuccess
    ? isUpdated
      ? "Updated"
      : "Connected"
    : isLinkedElsewhere
      ? "Linked elsewhere"
      : payload.code === "oauth_cancelled"
        ? "Cancelled"
        : "Failed";

  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-background p-4 text-foreground">
      <div className="sf-scene-in w-full max-w-md overflow-hidden rounded-2xl border border-sf-line-strong bg-sf-panel shadow-[0_28px_70px_-24px_rgba(0,0,0,0.75)]">
        <ConnectionBridgeGraphic
          providerId={providerId}
          status={isSuccess ? "success" : "error"}
          className="border-b border-sf-line"
        />

        <div className="px-6 py-5">
          <h1 className="text-[20px]/7 font-semibold tracking-[-0.025em] text-foreground">
            {title}
          </h1>
          <p className="mt-1.5 text-[13.5px]/relaxed text-muted-foreground">
            {description}
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-sf-line px-6 py-4">
          <span className={`inline-flex items-center gap-2 text-xs font-medium ${statusTextTone}`}>
            <span className={`size-1.5 rounded-full ${statusTone}`} aria-hidden="true" />
            <span>{statusLabel}</span>
          </span>

          <div className="flex items-center gap-2">
            {closeBlocked ? (
              <Button asChild variant="secondary" size="sm">
                <a href={returnHref}>Open workspace</a>
              </Button>
            ) : null}
            <Button
              variant={isSuccess ? "secondary" : "primary"}
              size="sm"
              onClick={handleClose}
            >
              Close window
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
