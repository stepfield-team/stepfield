import { Button, Input } from "@stepfield/ui";
import {
  Check,
  ChevronDown,
  ClipboardPaste,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { useRef, useState, type ChangeEvent, type ClipboardEvent } from "react";
import { looksLikeDotEnvPaste, parseDotEnvBlock } from "./env-parser";

export interface DraftEnvVarRow {
  id: string;
  key: string;
  value: string;
  isSecret: boolean;
}

function makeRowId(): string {
  return `env-${Math.random().toString(36).slice(2, 9)}`;
}

export function EnvVarsEditor({
  rows,
  onChange,
  envHints = [],
}: {
  rows: DraftEnvVarRow[];
  onChange: (next: DraftEnvVarRow[]) => void;
  envHints?: readonly string[];
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(rows.length > 0);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());

  const validCount = rows.filter((r) => r.key.trim().length > 0).length;
  const presentKeys = new Set(
    rows.map((r) => r.key.trim().toUpperCase()).filter(Boolean),
  );
  const missingHints = envHints.filter((k) => !presentKeys.has(k.toUpperCase()));

  function mergeParsedEntries(
    entries: Array<{ key: string; value: string }>,
    sourceLabel: string,
  ) {
    if (entries.length === 0) return;
    const byKey = new Map<string, DraftEnvVarRow>();
    for (const r of rows) {
      const k = r.key.trim().toUpperCase();
      if (k) byKey.set(k, { ...r, key: k });
    }
    for (const entry of entries) {
      const existing = byKey.get(entry.key);
      if (existing) {
        byKey.set(entry.key, {
          ...existing,
          value: entry.value || existing.value,
        });
      } else {
        byKey.set(entry.key, {
          id: makeRowId(),
          key: entry.key,
          value: entry.value,
          isSecret: !entry.key.startsWith("NEXT_PUBLIC_") && !entry.key.startsWith("VITE_"),
        });
      }
    }
    onChange(Array.from(byKey.values()));
    setExpanded(true);
    setPasteNotice(
      `Imported ${entries.length} ${entries.length === 1 ? "variable" : "variables"} from ${sourceLabel}.`,
    );
  }

  function handleApplyPaste() {
    const entries = parseDotEnvBlock(pasteText);
    if (entries.length === 0) {
      setPasteNotice("No valid KEY=VALUE lines found in pasted text.");
      return;
    }
    mergeParsedEntries(entries, ".env");
    setPasteText("");
    setShowPasteBox(false);
  }

  function handleKeyPaste(rowIndex: number, e: ClipboardEvent<HTMLInputElement>) {
    const clip = e.clipboardData.getData("text");
    if (!looksLikeDotEnvPaste(clip)) return;
    const entries = parseDotEnvBlock(clip);
    if (entries.length === 0) return;
    e.preventDefault();
    // If pasting a single KEY=VALUE into an empty row, fill in-place; otherwise merge all
    if (entries.length === 1 && !rows[rowIndex]?.key.trim()) {
      const next = [...rows];
      next[rowIndex] = {
        ...next[rowIndex]!,
        key: entries[0]!.key,
        value: entries[0]!.value,
        isSecret:
          !entries[0]!.key.startsWith("NEXT_PUBLIC_") &&
          !entries[0]!.key.startsWith("VITE_"),
      };
      onChange(next);
      return;
    }
    mergeParsedEntries(entries, "clipboard");
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const entries = parseDotEnvBlock(text);
      if (entries.length === 0) {
        setPasteNotice(`No valid KEY=VALUE entries found in ${file.name}.`);
        return;
      }
      mergeParsedEntries(entries, file.name);
    } catch {
      setPasteNotice(`Could not read ${file.name}.`);
    }
  }

  function addEmptyRow() {
    setExpanded(true);
    onChange([
      ...rows,
      { id: makeRowId(), key: "", value: "", isSecret: true },
    ]);
  }

  function loadHints() {
    mergeParsedEntries(
      envHints.map((k) => ({ key: k, value: "" })),
      ".env.example",
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-sf-line-strong bg-sf-inset">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex h-9 w-full cursor-pointer items-center justify-between gap-2 px-3 text-left text-[13px] transition-colors hover:bg-sf-hover"
      >
        <span className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground">
          <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">Environment variables</span>
          {validCount > 0 ? (
            <span className="shrink-0 rounded-full bg-sf-elevated px-1.5 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
              {validCount}
            </span>
          ) : envHints.length > 0 ? (
            <span className="shrink-0 rounded-full bg-status-warn/15 px-1.5 py-0.5 font-mono text-xs tabular-nums text-status-warn">
              {envHints.length} expected
            </span>
          ) : (
            <span className="shrink-0 text-xs font-normal text-muted-foreground">
              (optional)
            </span>
          )}
        </span>
        <ChevronDown
          className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${
            expanded ? "rotate-180" : ""
          }`}
          aria-hidden
        />
      </button>

      {expanded ? (
        <div className="space-y-2.5 border-t border-sf-line p-3">
          {/* Quick actions: paste .env or load hints */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={addEmptyRow}
              >
                <Plus className="size-3" aria-hidden />
                Add variable
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  setShowPasteBox((v) => !v);
                  setPasteNotice(null);
                }}
              >
                <ClipboardPaste className="size-3" aria-hidden />
                Paste .env
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-3" aria-hidden />
                Upload .env
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".env,.env.*,text/plain"
                onChange={(e) => void handleFileUpload(e)}
                className="sr-only"
                aria-label="Upload .env file"
              />
              {missingHints.length > 0 ? (
                <button
                  type="button"
                  onClick={loadHints}
                  className="inline-flex h-7 cursor-pointer items-center rounded-md border border-sf-line bg-sf-control px-2 text-xs text-muted-foreground transition-colors hover:border-sf-line-strong hover:text-foreground"
                >
                  Add all {missingHints.length} expected
                </button>
              ) : null}
            </div>
          </div>

          {envHints.length > 0 ? (
            <div className="space-y-1.5 rounded-lg border border-sf-line bg-sf-popover/60 p-2.5">
              <p className="text-xs font-medium text-muted-foreground">
                Expected by repository
              </p>
              <div className="flex flex-wrap gap-1.5">
                {envHints.slice(0, 16).map((hintKey) => {
                  const isAdded = presentKeys.has(hintKey.toUpperCase());
                  return (
                    <button
                      key={hintKey}
                      type="button"
                      disabled={isAdded}
                      onClick={() =>
                        mergeParsedEntries([{ key: hintKey, value: "" }], "repository")
                      }
                      className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 font-mono text-xs transition-colors ${
                        isAdded
                          ? "border-status-ok/30 bg-status-ok/10 text-status-ok"
                          : "cursor-pointer border-sf-line bg-sf-control text-foreground hover:border-sf-line-strong hover:bg-sf-hover"
                      }`}
                    >
                      {isAdded ? (
                        <Check className="size-3" aria-hidden />
                      ) : (
                        <Plus className="size-3 text-muted-foreground" aria-hidden />
                      )}
                      <span>{hintKey}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {showPasteBox ? (
            <div className="space-y-2 rounded-lg border border-sf-line bg-sf-popover p-2.5">
              <textarea
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={"DATABASE_URL=postgres://...\nAPI_KEY=sk_live_..."}
                aria-label="Paste .env contents"
                className="w-full resize-y rounded-lg border border-sf-line bg-sf-control p-2 font-mono text-xs text-foreground placeholder:text-muted-foreground/65 focus:border-accent focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  Supports KEY=VALUE, quotes, and # comments
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => setShowPasteBox(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={!pasteText.trim()}
                    onClick={handleApplyPaste}
                  >
                    Import
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {pasteNotice ? (
            <p className="text-xs text-status-ok">{pasteNotice}</p>
          ) : null}

          {rows.length > 0 ? (
            <div className="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
              {rows.map((row, idx) => {
                const revealed = !row.isSecret || revealedIds.has(row.id);
                return (
                  <div
                    key={row.id}
                    className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_auto] items-center gap-1.5"
                  >
                    <Input
                      size="sm"
                      aria-label="Variable key"
                      value={row.key}
                      onPaste={(e) => handleKeyPaste(idx, e)}
                      onChange={(e) => {
                        const next = [...rows];
                        next[idx] = {
                          ...row,
                          key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""),
                        };
                        onChange(next);
                      }}
                      placeholder="KEY_NAME"
                      className="font-mono text-xs"
                    />
                    <div className="relative flex items-center">
                      <Input
                        size="sm"
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        aria-label="Variable value"
                        value={row.value}
                        onChange={(e) => {
                          const next = [...rows];
                          next[idx] = { ...row, value: e.target.value };
                          onChange(next);
                        }}
                        placeholder="value"
                        className={
                          revealed
                            ? "pr-8 font-mono text-xs"
                            : "sf-secret-input pr-8 font-mono text-xs"
                        }
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(row.id)) next.delete(row.id);
                            else next.add(row.id);
                            return next;
                          })
                        }
                        aria-label={revealed ? "Hide value" : "Show value"}
                        className="absolute right-1.5 flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
                      >
                        {revealed ? (
                          <EyeOff className="size-3.5" aria-hidden />
                        ) : (
                          <Eye className="size-3.5" aria-hidden />
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
                      aria-label={`Remove ${row.key || "variable"}`}
                      className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Add variables individually or paste a <code className="font-mono">.env</code>{" "}
              block. Values are encrypted in Stepfield&apos;s vault and synced on deploy.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
