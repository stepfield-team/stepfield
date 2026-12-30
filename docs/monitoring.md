# Service monitoring

Open a project and select **Overview → Service monitoring**. Pick a mapped service. Metrics opens first. Choose **Setup** from an empty chart to start collecting data. If the service is missing, map it on the Infra Board first.

The API accepts pushes on the API host. Locally the base URL is `http://localhost:4200/api/v1/ingest`. Replace it with `https://api.stepfield.dev/api/v1/ingest` only after provisioning the hosted receiver. The public site and auth host do not receive telemetry.

## Local startup

Run from the repository root with Node 22+, pnpm and Docker. On Windows use `pnpm.cmd`. Keep an existing `.env.local`. For a new checkout run `pnpm install --frozen-lockfile` and `pnpm setup:local` first. Verify that `DATABASE_URL` points at the local database before migrating.

```sh
pnpm dev:infra
pnpm db:migrate
pnpm dev:api
```

Start `pnpm dev:app` in a separate terminal. The API uses PostgreSQL on 5434, Redis on 6380, VictoriaMetrics on 8428 and ClickHouse on 8123 by default. PostgreSQL [migration 0016](../packages/db/drizzle/0016_telemetry_monitors.sql) adds monitoring configuration. API startup initializes the ClickHouse tables including `sf_traces`. The combined process runs scheduled jobs by default.

## Create a service key

1. Sign in as an owner or admin, open **Setup**, select the service and choose **Create ingest key**.
2. Give the source a descriptive name and copy the key once. Keep it in a server-side secret store. Use separate keys per service and source. Each key pins organization, project and service on the server.
3. Send a batch and check the key's last received time. To rotate, create another key, switch the sender, verify and remove the old key. Removing the service mapping also deletes its keys, rules and saved views.

This PowerShell example sends one local test log. Set `STEPFIELD_INGEST_KEY` in the calling shell through your secret manager. This changes the selected service's telemetry, so choose a test project.

```powershell
$headers = @{ Authorization = "Bearer $env:STEPFIELD_INGEST_KEY" }
$body = @{ time = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
           method = "GET"; path = "/monitor-check"; statusCode = 200; durationMs = 25 }
Invoke-RestMethod -Method Post -Uri "http://localhost:4200/api/v1/ingest/logs/generic" `
  -Headers $headers -ContentType "application/json" -Body ($body | ConvertTo-Json)
```

Open **Logs**, search for `monitor-check` and run the query. A 204 response from a drain has no body. HTTP access records also feed route analytics. Avoid forwarding the same traffic through a tail and a drain when counting requests.

## Docker, Coolify and VPS hosts

The optional [agent](../apps/agent/src) samples Docker about every 15 seconds. Run it from a trusted checkout on a Linux Docker host or Docker Desktop. Create `agent-targets.local.json` in the repository root on that host, restrict file access and ensure the exporter user can read the mounted secret. This file is excluded from Git and Docker build contexts.

```json
[
  { "container": "checkout-api-*", "token": "<api-ingest-key>" },
  { "container": "checkout-db", "token": "<db-ingest-key>", "postgres": "<read-only-postgres-dsn>" },
  { "container": "checkout-cache", "token": "<cache-ingest-key>", "redis": "<redis-info-dsn>" }
]
```

Omit unused entries and optional DSNs. Use an exact running Docker name or a unique prefix with a trailing `*` for a rotating deployment suffix. The bridge picks the newest running match. Give each replica a distinct mapping if you need separate metrics. Use the same selectors in `CONTAINERS`. From a POSIX shell on a host with access to the hosted receiver run

```sh
CONTAINERS='checkout-api-*,checkout-db,checkout-cache' docker compose -f docker-compose.agent.yml up -d --build
```

For a local Windows test pointing at Stepfield's own development Redis container, use a matching single entry in the file and set the destination explicitly before starting Docker.

```powershell
$env:CONTAINERS = "stepfield-local-redis"
$env:INGEST_URL = "http://host.docker.internal:4200/api/v1/ingest/otlp/v1/metrics"
docker compose -f docker-compose.agent.yml up -d --build
docker compose -f docker-compose.agent.yml logs --tail 20
```

Use a reachable API address from inside the container. Keep the local API private. Use HTTPS outside local testing. Use `docker compose -f docker-compose.agent.yml down` with the same variables to stop both containers.

- The network-isolated sampler reads the Docker list, stats and start/OOM events for selected containers. It writes a numeric snapshot to a shared volume. Only the non-root exporter has the target file and outbound network access. A Docker socket grants powerful access even with a read-only bind mount. Restrict access to the host and run only trusted images. [Docker Engine security](https://docs.docker.com/engine/security/)
- CPU is expressed per core, so values can exceed 100%. Memory excludes inactive file cache when reported. Network and block I/O rates need two snapshots. Restart and OOM counts describe observed events during each interval. No historical Docker data is inferred.
- Use a dedicated PostgreSQL login with read-only access to the relevant stats views, such as a role granted `pg_monitor`. The observer opens a read-only transaction. It measures connections, waiting locks, deadlocks, cache hits, running queries over two seconds and estimated dead tuples. Dead tuples indicate cleanup pressure. Measuring physical bloat requires additional database instrumentation. With a compatible `public.pg_stat_statements` view it also reports the largest mean execution time. It never sends SQL text.
- For Redis grant access to `INFO` and connection setup only. The observer reports evictions, operations, memory, hit ratio, clients and the latency of its INFO request. DSNs must resolve from the exporter container. Prefer encrypted connections.

## OpenTelemetry

Set these on an instrumented backend or a collector exporting one service. Enable the SDK's HTTP exporter and propagate trace context between services. Keep keys out of client bundles.

```dotenv
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4200/api/v1/ingest/otlp
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<ingest-key>
```

The [OTLP HTTP](https://opentelemetry.io/docs/specs/otlp/) endpoints end in `/otlp/v1/metrics`, `/otlp/v1/logs` and `/otlp/v1/traces`. They accept protobuf or JSON, optionally gzip. Use HTTP instead of gRPC. The receiver projects a subset of OTLP fields.

- Gauges, sums and explicit histograms are supported. Use cumulative temporality for counters. The receiver keeps the reported values and expands explicit buckets. It does not convert delta sums into cumulative values. Exponential histograms and summaries are unsupported. Dots in metric names become underscores.
- Send structured HTTP logs with method, path, status and duration, or equivalent OTLP HTTP attributes. Filter personal data, headers and credentials upstream. Redaction is a second line of defense.
- Traces preserve trace ID, span ID, parent, name, timestamps, duration, error status, normalized route and optional commit. Supply `http.route` and `vcs.ref.head.revision` or `git.commit.sha`. Use safe span names. Access logs alone cannot reconstruct a trace. Span events and arbitrary resource attributes are omitted.

## Prometheus

Configure an existing [Remote Write 1.x](https://prometheus.io/docs/specs/prw/remote_write_spec/) sender. Put the raw service key in the credentials file, accessible only to the sender. Filter by the job for this service. Adapt the URL for container networking.

```yaml
remote_write:
  - url: http://localhost:4200/api/v1/ingest/prometheus
    authorization:
      credentials_file: /run/secrets/stepfield
    write_relabel_configs:
      - source_labels: [job]
        regex: checkout-api
        action: keep
    queue_config:
      max_samples_per_send: 1000
      max_shards: 1
```

Use Snappy block-compressed protobuf v1 float samples. The receiver skips NaN markers and does not ingest native histograms, exemplars or Remote Write v2. Use bounded labels and avoid user-specific paths. Standard Stepfield metric names feed existing dashboards. Other names are available under **Custom metric**.

## Log drains

Send `POST /api/v1/ingest/logs/{provider}` with `Authorization: Bearer <ingest-key>`. Acceptable payloads are JSON objects, arrays, NDJSON or individual text lines, optionally compressed with gzip. Use a separate target for each mapped service.

| Suffix | Input |
| --- | --- |
| `coolify` | Forward application logs or Traefik/Caddy access records. An application log stream may have no proxy requests. |
| `vercel` | Forward [Vercel drain records](https://vercel.com/docs/drains/reference/logs) including proxy fields. |
| `render` | Forward HTTP records from a relay. [Render Log Streams](https://render.com/docs/log-streams) use syslog, which needs a syslog-to-HTTP relay. |
| `cloudflare` | For [HTTP Logpush](https://developers.cloudflare.com/logs/logpush/logpush-job/enable-destinations/http/) include request method, path or URI, edge status and edge start timestamp. Configure the authorization header. |
| `generic` | Send structured HTTP records, Fastify/Pino pairs or access lines from another collector. |

Use a relay when a source cannot set a bearer header, only supports syslog, or mixes multiple services in one feed. Validate any required source signatures at that relay. Provider names select ingestion paths. The ingest key establishes identity.

## Explore, save and alert

- **Metrics** builds a scoped query from a metric, aggregation and optional route. Expand **Generated query** to inspect the expression. The server constructs the selector and rejects raw PromQL. Use rate for cumulative counters and select the dedicated HTTP p95 metric for request latency. The p95 aggregation across series has a different meaning.
- **Save view** stores the applied filters for the workspace. The three newest saved metric views for a service have live previews. Saved searches can contain literal values, so leave secrets out of filters.
- **Logs** shows volume and the latest 200 matches. Combine free text, a top-level JSON key and exact value, minimum HTTP status and minimum duration in milliseconds.
- **Traces** opens from the API endpoint table or a route spike. Select a trace for a waterfall across instrumented services in the project. A span's explicit commit takes precedence. The previous successful deployment provides timing context only.
- **Create alert** uses the applied metric query. Select above, below or a spike condition and a duration of 1–60 minutes. For a spike, the value must also exceed a rolling median by the larger of 25% of its magnitude or 3.5 median absolute deviations. At least ten history points are needed. Missing evaluations cannot resolve a firing alert. The evaluator sends on state transitions, retries failed delivery on later evaluations and uses a stable PagerDuty deduplication key.
- Destinations are encrypted using the Stepfield KEK ring. Email needs the transactional mail sender. Slack, Discord and generic webhooks use public HTTPS on port 443 without redirects. PagerDuty uses a routing key. Configure worker secrets consistently with the HTTP process. Removing a rule stops evaluation.

## Scheduling and history

| Mode | Configuration |
| --- | --- |
| Combined | Default `STEPFIELD_PROCESS_ROLE=combined`. One API process schedules provider polling every two minutes and alerts every minute. |
| Split | Set `STEPFIELD_PROCESS_ROLE=api` for HTTP. Start `pnpm dev:worker` separately or run the same API image with `STEPFIELD_PROCESS_ROLE=worker`, identical stores and secrets, and no public port. The API handles manual refresh and ingestion. The worker publishes events to Redis. |
| Inngest | With both Inngest keys configured, deploy the registered functions and omit the standalone worker. |

For the root Compose stack the optional overlay is `docker compose -f docker-compose.yml -f docker-compose.worker.yml up -d --build stepfield-api stepfield-worker`. For separate Coolify resources, give both the same API revision and let the HTTP process migrate before starting the worker. Health checks against port 4200 belong to the HTTP process.

`STEPFIELD_BACKFILL_DAYS` accepts 0–30. The default is 30 in the dedicated worker and 0 elsewhere. The job checks every ten minutes, respects plan retention and checkpoints each mapped service in Redis. It requests available metrics from the range-aware Vercel, Railway, Render, Fly, Neon, PostHog, Google Analytics, Sentry and Better Stack adapters. Available history depends on the upstream API, account permissions and retention. Empty results retry after a day. This job does not restore deleted logs, old traces or historical host snapshots.

## Delivery limits and troubleshooting

The receiver caps encoded and decoded bodies at 2 MiB, limits each key to 240 requests per minute and serializes writes for a key and signal. Send up to 5,000 expanded metric points or 2,000 logs or spans per batch. Identical payload bytes with the same path, key and optional `Idempotency-Key` are deduplicated for ten minutes. Send timestamps or a unique batch ID for distinct repeated messages and reuse the ID on retries. Delivery across stores is best effort with short-lived checkpoints.

A 400 response can indicate malformed input, unsupported types or out-of-retention timestamps. Check the sender's clock. A 401 indicates an invalid, revoked or unmapped key. Split oversized batches on 413 and check compression on 415. Back off and retry 429 or 503. Check both stores when sending HTTP logs because the parser also writes request metrics.
