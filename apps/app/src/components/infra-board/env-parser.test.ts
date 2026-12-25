import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeDotEnvPaste, parseDotEnvBlock } from "./env-parser";

test("parseDotEnvBlock handles quoted values, export prefix, comments, and deduplication", () => {
  const input = `
    # Production secrets
    DATABASE_URL="postgres://u:p@db.neon.tech/app"
    export NEXT_PUBLIC_API_URL='https://api.stepfield.dev'
    REDIS_URL=redis://127.0.0.1:6379 # local fallback
    DATABASE_URL=postgres://override
    bad-key=123
  `;
  assert.deepEqual(parseDotEnvBlock(input), [
    { key: "DATABASE_URL", value: "postgres://override" },
    { key: "NEXT_PUBLIC_API_URL", value: "https://api.stepfield.dev" },
    { key: "REDIS_URL", value: "redis://127.0.0.1:6379" },
  ]);
});

test("looksLikeDotEnvPaste distinguishes env pastes from normal variable names", () => {
  assert.equal(looksLikeDotEnvPaste("DATABASE_URL"), false);
  assert.equal(looksLikeDotEnvPaste("DATABASE_URL=postgres://localhost"), true);
  assert.equal(looksLikeDotEnvPaste("A=1\nB=2"), true);
});
