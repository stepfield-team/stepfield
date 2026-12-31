import type {
  AiMessage,
  AiModelTier,
  AiReviewPlanItem,
  AiToolCallPart,
} from "@stepfield/contracts/ai";
import type { AiStreamHandlers } from "./api";

export const scenarios = {
  full: "Full investigation",
  partial: "Logs unavailable",
  empty: "No matching data",
  failure: "Interrupted response",
} as const;
export type Scenario = keyof typeof scenarios;

type Check = AiReviewPlanItem & Pick<AiToolCallPart, "summary" | "outputLines"> & { ms: number };

function investigation(hours: number): Check[] {
  return [
    {
      toolName: "list_projects",
      args: {},
      reason: "Find the production project.",
      summary: "1 project",
      outputLines: ["Storefront · production"],
      ms: 670,
    },
    {
      toolName: "get_topology",
      args: { projectId: "storefront" },
      reason: "Map the checkout path.",
      summary: "3 services",
      outputLines: ["Web · Vercel → API · Railway → Postgres · Neon"],
      ms: 910,
    },
    {
      toolName: "list_deployments",
      args: { limit: 2 },
      reason: "Compare the last two releases.",
      summary: "2 releases",
      outputLines: [
        "14:02 UTC  8fc21da  ready  Load order history",
        "11:16 UTC  147a3ce  ready  Update cart",
      ],
      ms: 1080,
    },
    {
      toolName: "list_incidents",
      args: { status: "open" },
      reason: "Check for related alerts.",
      summary: "1 open",
      outputLines: ["14:06 UTC  Checkout latency above 1 s"],
      ms: 740,
    },
    {
      toolName: "get_endpoint_apm",
      args: { hours, limit: 2 },
      reason: "Compare latency and errors.",
      summary: "2 routes",
      outputLines: [
        "POST /checkout  p95 1,420 ms  18 HTTP 5xx",
        "GET /cart       p95   118 ms   0 HTTP 5xx",
      ],
      ms: 1260,
    },
    {
      toolName: "search_runtime_logs",
      args: { hours, level: "error", search: "checkout" },
      reason: "Look for timeouts in redacted logs.",
      summary: "18 matches",
      outputLines: [
        "14:05:11  /checkout  connection pool timeout",
        "14:05:17  /checkout  connection pool timeout",
      ],
      ms: 1490,
    },
  ];
}

export function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function simulateChat({
  prompt,
  orgSlug,
  reply,
  tier,
  scenario,
  review,
  handlers,
  signal,
}: {
  prompt: string;
  orgSlug: string;
  reply: AiMessage;
  tier: AiModelTier;
  scenario: Scenario;
  review: boolean;
  handlers: AiStreamHandlers;
  signal: AbortSignal;
}) {
  const pace = tier === "fast" ? 0.58 : tier === "deep" ? 1.4 : 1;
  const wait = (ms: number) => pause(Math.round(ms * pace), signal);
  const hours = /7 days|week/i.test(prompt) ? 168 : 24;
  const checks = investigation(hours);
  const empty = scenario === "empty";
  const partial = scenario === "partial";
  const done = (status: AiMessage["status"]) =>
    handlers.onDone?.({ messageId: reply.id, status, creditsCharged: 0 });

  await wait(520);
  if (review) {
    handlers.onThought?.("Preparing a read-only plan for the sample project.");
    await wait(1250);
    handlers.onReviewPlan?.({
      messageId: reply.id,
      title: "Preview",
      message: {
        ...reply,
        status: "awaiting_approval",
        parts: {
          toolCalls: [],
          citations: [],
          reviewPlan: {
            status: "pending",
            estimatedCredits: 1,
            steps: checks.map(({ toolName, args, reason }) => ({ toolName, args, reason })),
          },
        },
      },
    });
    done("awaiting_approval");
    return;
  }

  handlers.onThought?.("Checking the sample project and its connected services.");
  await wait(1120);
  for (const [index, check] of checks.entries()) {
    if (index === 2) {
      handlers.onThought?.("\nComparing release times with open incidents.");
      await wait(860);
    }
    if (index === 4) {
      handlers.onThought?.(
        `\nChecking route latency and redacted logs over the last ${hours} hours.`,
      );
      await wait(1030);
    }
    const { toolName, args, ms, summary, outputLines } = check;
    const tool: AiToolCallPart = { id: `${reply.id}-${index}`, toolName, args, status: "running" };
    handlers.onToolStart?.(tool);
    await wait(ms);
    const failed = partial && toolName === "search_runtime_logs";
    const missing = empty && index >= 2;
    handlers.onToolResult?.({
      ...tool,
      status: failed ? "error" : "completed",
      durationMs: Math.round(ms * pace),
      summary: failed ? "Timed out" : missing ? "No matches" : summary,
      outputLines: failed
        ? ["Log provider timed out."]
        : missing
          ? ["No records in this window."]
          : outputLines,
    });
    await wait(220);
  }
  await wait(1050);
  const focus = /fail.*deploy|deploy.*fail/i.test(prompt)
    ? "Both recent deployments finished successfully. Checkout slowed down after the latest release."
    : /incident|alert/i.test(prompt)
      ? "One incident is open. Checkout latency crossed the alert threshold at 14:06 UTC."
      : /health|provider/i.test(prompt)
        ? "All three services are reachable, but checkout is slow."
        : "Checkout is the only affected route. Its p95 latency reached 1.42 seconds.";
  const answer = empty
    ? [
        "There’s no deployment or runtime data for this sample project in the selected window.",
        "Try a longer time range or check that the API service is mapped to the project.",
      ]
    : [
        `**${focus}**`,
        "Release `8fc21da` went live at 14:02 UTC. The checkout alert followed four minutes later.",
        "| Route | p95 | 5xx |\n| --- | ---: | ---: |\n| POST /checkout | 1,420 ms | 18 |\n| GET /cart | 118 ms | 0 |",
        partial
          ? "The log provider timed out. The timing suggests a link to the release, but the cause is still unclear."
          : "The API logged 18 connection pool timeouts. The timing makes the new order history query worth checking.",
        "### What to check next",
        "1. Compare database wait times before and after 14:02 UTC.\n2. Check whether loading order history holds a connection during checkout.",
        ...(partial ? [] : ["```log\n14:05:11  POST /checkout  connection pool timeout\n```"]),
      ];
  for (const [index, paragraph] of answer.entries()) {
    // Send complete Markdown constructs so delimiters never flash on screen.
    const chunks =
      paragraph.startsWith("|") || paragraph.startsWith("```")
        ? [paragraph]
        : (paragraph.match(/\*\*[^*]+\*\*|\x60[^\x60]+\x60|(?:### |\n?\d+\. )?\S+|[ \t]+/g) ?? []);
    let gap = index ? "\n\n" : "";
    for (const chunk of chunks) {
      if (!chunk.trim()) {
        gap += chunk;
        continue;
      }
      handlers.onToken?.(gap + chunk);
      gap = "";
      await wait(/[.!?]$/.test(chunk) ? 170 : 66);
    }
    await wait(280);
    if (scenario === "failure" && index === 1) {
      handlers.onError?.(
        "The simulated connection dropped. Try again to replay the investigation.",
      );
      return;
    }
  }
  if (!empty) {
    handlers.onCitation?.({
      kind: "deployment",
      label: "Deployments",
      href: `/${orgSlug}/deployments`,
    });
    await wait(190);
    handlers.onCitation?.({ kind: "incident", label: "Incidents", href: `/${orgSlug}/incidents` });
    if (!partial) {
      await wait(190);
      handlers.onCitation?.({ kind: "logs", label: "Runtime logs", href: `/${orgSlug}/logs` });
    }
  }
  await wait(420);
  done("completed");
}
