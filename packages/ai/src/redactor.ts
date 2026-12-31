import { redactObject, redactSecrets } from "@stepfield/crypto";

const DEFAULT_MAX_BYTES = 16_000;

/**
 * Deeply redacts secrets from any read-only tool result and caps its serialized
 * size so sensitive tokens or runaway log dumps never leak into LLM context.
 */
export function sanitizeToolOutput<T>(
  payload: T,
  maxBytes: number = DEFAULT_MAX_BYTES,
): { data: unknown; serialized: string; truncated: boolean } {
  const redacted = redactObject(payload);
  let serialized = JSON.stringify(redacted);
  serialized = redactSecrets(serialized);

  if (Buffer.byteLength(serialized, "utf8") <= maxBytes) {
    return { data: redacted, serialized, truncated: false };
  }

  const clipped = serialized.slice(0, Math.max(256, maxBytes - 120));
  const notice = JSON.stringify({
    truncated: true,
    maxBytes,
    preview: `${clipped}…`,
  });
  return { data: { truncated: true }, serialized: notice, truncated: true };
}
