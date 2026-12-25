export interface ParsedEnvEntry {
  key: string;
  value: string;
}

/**
 * Browser-safe `.env` block parser supporting `KEY=VALUE`, `export KEY=VALUE`,
 * single/double quotes, and `#` comments.
 */
export function parseDotEnvBlock(raw: string): ParsedEnvEntry[] {
  const seen = new Map<string, string>();
  const lines = raw.replace(/\r\n/g, "\n").split("\n");

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) {
      line = line.slice(7).trim();
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;

    const rawKey = line.slice(0, eqIdx).trim().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(rawKey)) continue;

    let rawVal = line.slice(eqIdx + 1).trim();
    if (
      (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2)
    ) {
      rawVal = rawVal.slice(1, -1);
    } else {
      const commentIdx = rawVal.indexOf(" #");
      if (commentIdx >= 0) {
        rawVal = rawVal.slice(0, commentIdx).trim();
      }
    }

    seen.set(rawKey, rawVal);
  }

  return Array.from(seen.entries()).map(([key, value]) => ({ key, value }));
}

export function looksLikeDotEnvPaste(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.includes("=")) return false;
  if (trimmed.includes("\n")) return true;
  return /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=/.test(trimmed);
}
