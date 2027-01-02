import assert from "node:assert/strict";
import test from "node:test";
import { alertRule } from "@stepfield/contracts";
import { redactSecrets } from "@stepfield/crypto";
import { evaluateRule, metricExpression } from "./lib/monitoring";
import { validDestination } from "./jobs/alerts";
import { maskNotificationDestination } from "./routes/monitoring";

test("metric builder enforces tenant and service even for custom metric names", () => {
  const expr = metricExpression("abc", "service", { metric: "app_latency", route: '/api/"test' });
  assert.equal(
    expr,
    'avg(app_latency{org_id="abc",service_id="service",route_pattern="/api/\\"test"})',
  );
  assert.throws(() => metricExpression("x", "y", { metric: "a{} or b" }));
  assert.throws(() => metricExpression("x", "y", { metric: "a", calculation: "sum(a)" }));
  assert.equal(
    metricExpression("x", "y", { metric: "sf_http_5xx_pct" }).match(/org_id=/g)?.length,
    2,
  );
  assert.ok(
    metricExpression("x", "y", { metric: "sf_cache_memory_pct" }).includes(
      "sf_cache_memory_limit_bytes",
    ),
  );
  assert.ok(
    metricExpression("x", "y", { metric: "sf_jobs_fail_rate_pct" }).includes("sf_jobs_completed"),
  );
});
test("alerts need sustained evidence, missing samples cannot clear firing alerts", () => {
  const rule = alertRule.parse({
    metric: "cpu",
    comparison: "above",
    threshold: 85,
    minutes: 2,
    channel: "email",
  });
  assert.equal(
    evaluateRule(
      rule,
      [
        [0, 86],
        [60000, 90],
      ],
      60000,
    ),
    "firing",
  );
  assert.equal(
    evaluateRule(
      rule,
      [
        [0, 86],
        [120000, 90],
      ],
      120000,
    ),
    "pending",
  );
  assert.equal(
    evaluateRule(
      rule,
      [
        [0, 84],
        [60000, 90],
      ],
      60000,
    ),
    "pending",
  );
  assert.equal(evaluateRule(rule, [[60000, 80]], 60000), "resolved");
  assert.equal(evaluateRule(rule, [[60000, 80]], 170000), "unknown");
  const history = Array.from({ length: 12 }, (_, i): [number, number] => [
    i * 60000,
    i < 10 ? 50 : 90,
  ]);
  assert.equal(evaluateRule({ ...rule, comparison: "anomaly" }, history, 660000), "firing");
});
test("reject unexpected webhook hosts, credentials, insecure schemes and ports", () => {
  for (const url of [
    "https://localhost",
    "https://127.0.0.1",
    "https://[::1]",
    "https://user:pass@example.com",
    "http://example.com",
    "https://example.com:8000",
  ])
    assert.equal(validDestination("webhook", url), false);
  assert.equal(validDestination("slack", "https://example.org/services/123"), false);
  assert.equal(validDestination("webhook", "https://example.org/events"), true);
  assert.equal(redactSecrets("sf_ingest_" + "a".repeat(42) + "-"), "[REDACTED]");
  assert(!redactSecrets("sf_ingest_" + "a".repeat(43)).includes("sf_ingest_"));
});

test("masks notification destinations cleanly without leaking secrets", () => {
  assert.equal(maskNotificationDestination("email", "abhas@stepfield.dev"), "ab***@stepfield.dev");
  assert.equal(maskNotificationDestination("email", "a@b.io"), "a***@b.io");
  assert.equal(
    maskNotificationDestination("slack", "https://hooks.slack.com/services/T1/B2/SECRET9f2a"),
    "hooks.slack.com/…/9f2a",
  );
  assert.equal(
    maskNotificationDestination("discord", "https://discord.com/api/webhooks/123/xyzABCD"),
    "discord.com/…/ABCD",
  );
  assert.equal(
    maskNotificationDestination("pagerduty", "1234567890123456789012345678wxyz"),
    "PagerDuty ••••wxyz",
  );
  assert.equal(
    maskNotificationDestination("webhook", "https://alerts.acme.io/hooks/stepfield-1234"),
    "alerts.acme.io/…/1234",
  );
});
