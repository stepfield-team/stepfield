import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { AiMessage } from "@stepfield/contracts/ai";
import { simulateChat, type Scenario } from "./chat-simulation";

const reply: AiMessage = {
  id: "reply",
  organizationId: "workspace",
  chatId: "preview",
  role: "assistant",
  content: "",
  modelId: "gemini-flash",
  parts: null,
  status: "streaming",
  creditsCharged: 0,
  inputTokens: 0,
  outputTokens: 0,
  cachedTokens: 0,
  createdAt: "2026-12-31T12:00:00Z",
  latencyMs: null,
};

async function play(t: TestContext, scenario: Scenario, review = false) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events: string[] = [];
  const result = simulateChat({
    scenario,
    review,
    prompt: "Check the last release",
    orgSlug: "demo",
    reply,
    tier: "standard",
    signal: new AbortController().signal,
    handlers: {
      onThought: () => events.push("progress"),
      onToolStart: (call) => events.push(`start:${call.id}`),
      onToolResult: (call) => events.push(`${call.status}:${call.id}`),
      onToken: () => events.push("token"),
      onCitation: () => events.push("link"),
      onReviewPlan: () => events.push("plan"),
      onError: () => events.push("interrupted"),
      onDone: ({ status, creditsCharged }) => {
        assert.equal(creditsCharged, 0);
        events.push(status);
      },
    },
  });
  assert.equal(events.length, 0);
  for (let step = 0; step < 250; step++) {
    t.mock.timers.tick(2000);
    await Promise.resolve();
  }
  await result;
  return events;
}

test("completion follows every tool, token and citation exactly once", async (t) => {
  const events = await play(t, "full");
  const starts = events.filter((e) => e.startsWith("start:"));
  assert.equal(starts.length, 6);
  for (const start of starts) {
    const end = events.indexOf(start.replace("start:", "completed:"));
    assert.ok(end > events.indexOf(start) && end < events.indexOf("token"));
  }
  assert.ok(events.lastIndexOf("token") < events.indexOf("link"));
  assert.equal(events.indexOf("completed"), events.length - 1);
});

test("review mode pauses before any tools run", async (t) => {
  assert.deepEqual(await play(t, "full", true), ["progress", "plan", "awaiting_approval"]);
});

test("a missing log source still produces a reply", async (t) => {
  const events = await play(t, "partial");
  assert.ok(events.some((event) => event.startsWith("error:")));
  assert.equal(events.at(-1), "completed");
});

test("connection loss leaves a partial answer without a completion", async (t) => {
  const events = await play(t, "failure");
  assert.ok(events.includes("token"));
  assert.equal(events.at(-1), "interrupted");
  assert.ok(!events.includes("completed"));
});

test("stopping immediately cancels pending work", async () => {
  const controller = new AbortController();
  const result = simulateChat({
    prompt: "Check release",
    orgSlug: "demo",
    reply,
    tier: "fast",
    scenario: "full",
    review: false,
    signal: controller.signal,
    handlers: { onThought: () => assert.fail("Progress after stop") },
  });
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
});
