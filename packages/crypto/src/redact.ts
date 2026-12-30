const REDACTED = "[REDACTED]";

const SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; hasPrefix?: boolean }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9._\-+/=]{8,}/gi },
  { pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { pattern: /\bre_[A-Za-z0-9_]{16,}\b/g },
  { pattern: /\bsf_(?:org|ingest)_[A-Za-z0-9_\-]{12,}/g },
  { pattern: /\bvcp_[A-Za-z0-9]{20,}\b/g },
  { pattern: /\bsbp_[A-Za-z0-9]{20,}\b/g },
  { pattern: /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  {
    pattern:
      /\b(?:postgres(?:ql)?|mysql|redis(?:s)?|mongodb(?:\+srv)?):\/\/[^:\s/]+:[^@\s]+@/gi,
  },
  {
    pattern:
      /([?&](?:token|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|key)=)(?!\[REDACTED\](?:[&\s"'<>\\}\])]|$))[^&\s"'<>\\}\])]+/gi,
    hasPrefix: true,
  },
  {
    pattern:
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|password|secret)["']?\s*[:=]\s*["']?)(?!\[REDACTED\](?:[\s"',;}\])&\\]|$))(?:\\.|[^\s"',;}\])&\\])+/gi,
    hasPrefix: true,
  },
];

const SENSITIVE_KEY_PATTERN =
  /(?:token|secret|password|authorization|cookie|api[-_]?key|private[-_]?key|wrapped[-_]?dek|encrypted[-_]?payload|credentials?)/i;

/**
 * Scrubs known credential formats and DSN passwords from free-form text (logs,
 * error payloads, and MCP tool output) while preserving JSON quotes and URL
 * query parameter boundaries.
 */
export function redactSecrets(input: string): string {
  let out = input;
  for (const { pattern, hasPrefix } of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix?: string) => {
      if (match.toLowerCase().startsWith("bearer ")) return `Bearer ${REDACTED}`;
      if (match.includes("://") && match.includes("@")) {
        const schemeEnd = match.indexOf("://") + 3;
        const atIdx = match.lastIndexOf("@");
        return `${match.slice(0, schemeEnd)}${REDACTED}${match.slice(atIdx)}`;
      }
      if (hasPrefix && typeof prefix === "string") {
        return `${prefix}${REDACTED}`;
      }
      return REDACTED;
    });
  }
  return out;
}

/**
 * Deeply clones and redacts sensitive fields from structured objects before
 * logging or emitting to AI agents.
 */
export function redactObject<T>(value: T): T {
  if (typeof value === "string") {
    return redactSecrets(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = redactObject(val);
      }
    }
    return out as T;
  }
  return value;
}
