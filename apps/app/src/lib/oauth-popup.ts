export const OAUTH_POPUP_SOURCE = "stepfield-provider-oauth";
export const OAUTH_BROADCAST_CHANNEL = "stepfield-provider-oauth";
const STORAGE_PREFIX = "stepfield:provider-oauth:";

export interface OAuthPopupResult {
  source: typeof OAUTH_POPUP_SOURCE;
  attemptId?: string;
  provider?: string;
  status: "success" | "error";
  action?: "created" | "updated";
  connectionId?: string;
  code?: string;
  name?: string;
  message?: string;
  orgSlug?: string;
}

/**
 * Opens a centered popup window synchronously inside a user click gesture so browsers
 * never block the authorization window. When invoked before the async `/start` API call,
 * pass `"about:blank"` and paint a lightweight loading state via `paintPopupPlaceholder`.
 */
export function openOAuthPopup(
  url: string,
  windowName = "stepfield_provider_oauth",
): Window | null {
  if (typeof window === "undefined") return null;
  const width = 560;
  const height = 720;
  const dualScreenLeft = window.screenLeft ?? window.screenX ?? 0;
  const dualScreenTop = window.screenTop ?? window.screenY ?? 0;
  const outerWidth = window.outerWidth || window.innerWidth || width;
  const outerHeight = window.outerHeight || window.innerHeight || height;
  const left = Math.max(0, Math.round(dualScreenLeft + (outerWidth - width) / 2));
  const top = Math.max(0, Math.round(dualScreenTop + (outerHeight - height) / 2));

  const features = [
    "popup=yes",
    "toolbar=no",
    "menubar=no",
    "location=yes",
    "status=no",
    "scrollbars=yes",
    "resizable=yes",
    `width=${width}`,
    `height=${height}`,
    `left=${left}`,
    `top=${top}`,
  ].join(",");

  const popup = window.open(url, windowName, features);
  if (!popup || popup.closed || typeof popup.closed === "undefined") {
    return null;
  }
  try {
    popup.focus();
  } catch {
    // Ignore focus restrictions.
  }
  return popup;
}

/** Paints a calm dark placeholder in a newly reserved same-origin `about:blank` popup. */
export function paintPopupPlaceholder(popup: Window, providerName: string): void {
  try {
    const safeName = providerName.replace(/[<>&"']/g, "");
    popup.document.open();
    popup.document.write(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Connecting ${safeName} — Stepfield</title><style>
        *{box-sizing:border-box}
        body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0a0a09;color:#f6f5f2;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;padding:24px;text-align:center}
        .ring{width:28px;height:28px;border-radius:9999px;border:2px solid rgba(255,255,255,.14);border-top-color:#f6f5f2;animation:s .8s linear infinite}
        p{margin:14px 0 0;font-size:14px;color:#a4a29c}
        @keyframes s{to{transform:rotate(360deg)}}
      </style></head><body><div class="ring" aria-hidden="true"></div><p>Opening ${safeName}…</p></body></html>`,
    );
    popup.document.close();
  } catch {
    // Ignore if browser restricts writing to the popup document.
  }
}

function isValidPayload(data: unknown): data is OAuthPopupResult {
  if (!data || typeof data !== "object") return false;
  const candidate = data as Partial<OAuthPopupResult>;
  return (
    candidate.source === OAUTH_POPUP_SOURCE &&
    (candidate.status === "success" || candidate.status === "error")
  );
}

/**
 * Publishes the OAuth outcome from the popup callback page back to the opener window
 * across `window.opener.postMessage`, `BroadcastChannel`, and `localStorage` so the
 * handshake survives COOP header restrictions on third-party providers.
 */
export function publishOAuthPopupResult(result: OAuthPopupResult): void {
  if (typeof window === "undefined") return;

  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(result, window.location.origin);
    }
  } catch {
    // COOP may block cross-origin opener access.
  }

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
      channel.postMessage(result);
      window.setTimeout(() => channel.close(), 150);
    }
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts.
  }

  if (result.attemptId) {
    const key = `${STORAGE_PREFIX}${result.attemptId}`;
    try {
      window.localStorage.setItem(key, JSON.stringify({ ...result, _ts: Date.now() }));
      window.setTimeout(() => {
        try {
          window.localStorage.removeItem(key);
        } catch {
          // Ignore cleanup errors.
        }
      }, 5000);
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }
}

/**
 * Subscribes to OAuth popup outcomes for a specific `attemptId` across all three
 * same-origin browser channels. Returns a cleanup callback.
 */
export function subscribeOAuthPopupResult(
  attemptId: string,
  onResult: (result: OAuthPopupResult) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;

  const matches = (payload: unknown): payload is OAuthPopupResult =>
    isValidPayload(payload) && payload.attemptId === attemptId;

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    if (matches(event.data)) onResult(event.data);
  };
  window.addEventListener("message", onMessage);

  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
      channel.onmessage = (event) => {
        if (matches(event.data)) onResult(event.data);
      };
    }
  } catch {
    channel = null;
  }

  const storageKey = `${STORAGE_PREFIX}${attemptId}`;
  const onStorage = (event: StorageEvent) => {
    if (event.key !== storageKey || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue) as unknown;
      if (matches(parsed)) onResult(parsed);
    } catch {
      // Ignore malformed payloads.
    }
  };
  window.addEventListener("storage", onStorage);

  // Also check if the popup finished slightly before listeners attached.
  try {
    const existing = window.localStorage.getItem(storageKey);
    if (existing) {
      const parsed = JSON.parse(existing) as unknown;
      if (matches(parsed)) {
        window.queueMicrotask(() => onResult(parsed));
      }
    }
  } catch {
    // Ignore storage read errors.
  }

  return () => {
    window.removeEventListener("message", onMessage);
    window.removeEventListener("storage", onStorage);
    try {
      channel?.close();
    } catch {
      // Ignore close errors.
    }
  };
}
