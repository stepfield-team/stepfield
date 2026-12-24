import { PROVIDER_CATALOG } from "@stepfield/connectors/catalog";
import { PROVIDER_IDS, type ProviderId } from "@stepfield/contracts";
import { Button } from "@stepfield/ui";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ConnectionBridgeGraphic } from "~/components/connection-bridge-graphic";
import type { BrandMarkId } from "~/components/provider-marks";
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

  const payload = useMemo<OAuthPopupResult>(() => {
    if (typeof window === "undefined") {
      return { source: OAUTH_POPUP_SOURCE, status: "error", code: "loading" };
    }
    const params = new URLSearchParams(window.location.search);
    const status = params.get("status") === "success" ? "success" : "error";
    const actionRaw = params.get("action");
    return {
      source: OAUTH_POPUP_SOURCE,
      attemptId: params.get("attemptId") ?? undefined,
      provider: params.get("provider") ?? undefined,
      status,
      action: actionRaw === "updated" ? "updated" : actionRaw === "created" ? "created" : undefined,
      connectionId: params.get("connectionId") ?? undefined,
      code: params.get("code") ?? undefined,
      name: params.get("name") ?? undefined,
      message: params.get("message") ?? undefined,
      orgSlug: params.get("orgSlug") ?? undefined,
    };
  }, []);

  useEffect(() => {
    if (sentRef.current || payload.code === "loading") return;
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
  }, [payload]);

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
