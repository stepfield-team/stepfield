import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildReleaseGroups,
  parseGithubWebhookRelease,
  parseVercelWebhookDeployment,
  type RawDeploymentLike,
} from "./lib/release-groups";

function dep(overrides: Partial<RawDeploymentLike>): RawDeploymentLike {
  return {
    id: overrides.id ?? "dep_1",
    projectId: overrides.projectId ?? "proj_1",
    serviceId: overrides.serviceId ?? "svc_web",
    provider: overrides.provider ?? "vercel",
    externalDeploymentId: overrides.externalDeploymentId ?? "ext_1",
    origin: overrides.origin ?? "provider_sync",
    commitSha: overrides.commitSha ?? "abcdef1234567890",
    commitMessage: overrides.commitMessage ?? "Ship feature",
    branch: overrides.branch ?? "main",
    environment: overrides.environment ?? "production",
    status: overrides.status ?? "ready",
    url: overrides.url ?? "https://example.com",
    preview: overrides.preview ?? false,
    durationMs: overrides.durationMs ?? 32_000,
    startedAt: overrides.startedAt ?? new Date("2027-01-01T10:00:00Z"),
    finishedAt: overrides.finishedAt ?? new Date("2027-01-01T10:00:32Z"),
    metadata: overrides.metadata ?? {},
  };
}

describe("commit-grouped release correlation", () => {
  const projects = [{ id: "proj_1", name: "Stepfield" }];
  const services = [
    { id: "svc_repo", name: "org/stepfield", kind: "repo", provider: "github", projectId: "proj_1" },
    { id: "svc_web", name: "web", kind: "frontend", provider: "vercel", projectId: "proj_1" },
    { id: "svc_api", name: "api", kind: "api", provider: "railway", projectId: "proj_1" },
  ];

  it("merges GitHub push + frontend + backend deploys into a single multi_service release group", () => {
    const res = buildReleaseGroups({
      projects,
      services,
      deployments: [
        dep({
          id: "gh_1",
          serviceId: "svc_repo",
          provider: "github",
          origin: "github_repo",
          commitSha: "1111111abcdef",
          status: "queued",
          startedAt: new Date("2027-01-01T10:00:00Z"),
        }),
        dep({
          id: "v_1",
          serviceId: "svc_web",
          provider: "vercel",
          commitSha: "1111111abcdef",
          durationMs: 41_000,
          startedAt: new Date("2027-01-01T10:00:05Z"),
        }),
        dep({
          id: "r_1",
          serviceId: "svc_api",
          provider: "railway",
          commitSha: "1111111abcdef",
          durationMs: 58_000,
          startedAt: new Date("2027-01-01T10:00:08Z"),
        }),
      ],
    });

    assert.equal(res.items.length, 1);
    const group = res.items[0]!;
    assert.equal(group.shortSha, "1111111");
    assert.equal(group.scope, "multi_service");
    assert.equal(group.status, "ready");
    assert.equal(group.isPartial, false);
    assert.equal(group.deployedCount, 2);
    assert.equal(group.hasGithubEvent, true);
    assert.equal(group.totalDurationMs, 58_000);
  });

  it("marks frontend-only monorepo commits as partial and keeps backend's unchanged active SHA", () => {
    const res = buildReleaseGroups({
      projects,
      services,
      deployments: [
        // Earlier full release on commit aaaaaaa
        dep({
          id: "v_old",
          serviceId: "svc_web",
          provider: "vercel",
          commitSha: "aaaaaaa99999",
          startedAt: new Date("2027-01-01T09:00:00Z"),
        }),
        dep({
          id: "r_old",
          serviceId: "svc_api",
          provider: "railway",
          commitSha: "aaaaaaa99999",
          startedAt: new Date("2027-01-01T09:00:04Z"),
        }),
        // Later frontend-only release on commit bbbbbbb
        dep({
          id: "v_new",
          serviceId: "svc_web",
          provider: "vercel",
          commitSha: "bbbbbbb11111",
          commitMessage: "Polish navbar spacing",
          startedAt: new Date("2027-01-01T11:00:00Z"),
        }),
      ],
    });

    assert.equal(res.items.length, 2);
    const latest = res.items[0]!;
    assert.equal(latest.shortSha, "bbbbbbb");
    assert.equal(latest.scope, "frontend");
    assert.equal(latest.isPartial, true);
    assert.equal(latest.deployedCount, 1);
    assert.equal(latest.totalComputeCount, 2);
    assert.equal(latest.services.length, 2);

    const apiState = latest.services.find((s) => s.serviceId === "svc_api")!;
    assert.equal(apiState.role, "unchanged");
    assert.equal(apiState.shortSha, "aaaaaaa");

    // Active versions show independent live versions right away
    const liveWeb = res.activeVersions.find((v) => v.serviceId === "svc_web")!;
    const liveApi = res.activeVersions.find((v) => v.serviceId === "svc_api")!;
    assert.equal(liveWeb.shortSha, "bbbbbbb");
    assert.equal(liveApi.shortSha, "aaaaaaa");
  });

  it("rolls up error status if any participating service fails and classifies fullstack apps", () => {
    const res = buildReleaseGroups({
      projects,
      services: [
        { id: "svc_fs", name: "app", kind: "fullstack", provider: "vercel", projectId: "proj_1" },
        { id: "svc_w", name: "worker", kind: "worker", provider: "fly", projectId: "proj_1" },
      ],
      deployments: [
        dep({
          id: "fs_1",
          serviceId: "svc_fs",
          provider: "vercel",
          commitSha: "ccccccc12345",
          status: "ready",
        }),
        dep({
          id: "w_1",
          serviceId: "svc_w",
          provider: "fly",
          commitSha: "ccccccc12345",
          status: "error",
        }),
      ],
    });

    assert.equal(res.items[0]!.status, "error");
    assert.equal(res.items[0]!.failedCount, 1);
    assert.equal(res.items[0]!.scope, "multi_service");
  });

  it("parses GitHub push and deployment_status webhook payloads accurately", () => {
    const push = parseGithubWebhookRelease("push", {
      ref: "refs/heads/main",
      after: "9876543210abcdef",
      repository: { full_name: "stepfield-team/stepfield", default_branch: "main" },
      head_commit: {
        id: "9876543210abcdef",
        message: "feat: grouped releases\n\ndetails",
        url: "https://github.com/stepfield-team/stepfield/commit/98765432",
      },
    });
    assert.ok(push);
    assert.equal(push.repoFullName, "stepfield-team/stepfield");
    assert.equal(push.branch, "main");
    assert.equal(push.environment, "production");
    assert.equal(push.commitMessage, "feat: grouped releases");

    const ds = parseGithubWebhookRelease("deployment_status", {
      repository: { full_name: "stepfield-team/stepfield" },
      deployment: { id: 42, sha: "1234567890abcdef", ref: "main", environment: "Production" },
      deployment_status: { state: "success", environment_url: "https://stepfield.dev" },
    });
    assert.ok(ds);
    assert.equal(ds.externalDeploymentId, "gh-dep-42");
    assert.equal(ds.status, "ready");
    assert.equal(ds.url, "https://stepfield.dev");

    const run = parseGithubWebhookRelease("workflow_run", {
      repository: { full_name: "stepfield-team/stepfield" },
      workflow_run: {
        id: 777,
        head_sha: "5767309abcdef",
        head_branch: "main",
        status: "in_progress",
        conclusion: null,
        html_url: "https://github.com/stepfield-team/stepfield/actions/runs/777",
        head_commit: { message: "fix: webhook routing\n\nbody" },
      },
    });
    assert.ok(run);
    assert.equal(run.externalDeploymentId, "gh-run:777");
    assert.equal(run.status, "building");
    assert.equal(run.commitMessage, "fix: webhook routing");
  });

  it("parses Vercel deployment webhook events across building and terminal states", () => {
    const created = parseVercelWebhookDeployment({
      id: "evt_1",
      type: "deployment.created",
      createdAt: 1767286800000,
      payload: {
        team: { id: "team_123" },
        project: { id: "prj_abc" },
        target: "production",
        deployment: {
          id: "dpl_999",
          name: "stepfield-web-test",
          url: "stepfield-web-test.vercel.app",
          meta: {
            githubCommitSha: "5767309abcdef",
            githubCommitMessage: "feat: build state\n\nextra",
            githubCommitRef: "main",
          },
        },
      },
    });
    assert.ok(created);
    assert.equal(created.teamId, "team_123");
    assert.equal(created.projectId, "prj_abc");
    assert.equal(created.externalDeploymentId, "dpl_999");
    assert.equal(created.status, "building");
    assert.equal(created.environment, "production");
    assert.equal(created.commitSha, "5767309abcdef");
    assert.equal(created.commitMessage, "feat: build state");
    assert.equal(created.url, "https://stepfield-web-test.vercel.app");
    assert.equal(created.finishedAt, null);

    const ready = parseVercelWebhookDeployment({
      id: "evt_2",
      type: "deployment.ready",
      createdAt: 1767286860000,
      payload: {
        projectId: "prj_abc",
        deployment: { id: "dpl_999", target: "production" },
      },
    });
    assert.ok(ready);
    assert.equal(ready.status, "ready");
    assert.ok(ready.finishedAt instanceof Date);

    const canceled = parseVercelWebhookDeployment({
      id: "evt_3",
      type: "deployment.canceled",
      createdAt: 1767286860000,
      payload: { deployment: { id: "dpl_999" } },
    });
    assert.equal(canceled?.status, "canceled");

    assert.equal(parseVercelWebhookDeployment({ type: "project.created" }), null);
  });

  it("stops flagging older or superseded GitHub-only commits as awaiting host", () => {
    const now = Date.now();
    const res = buildReleaseGroups({
      projects,
      services,
      deployments: [
        dep({
          id: "gh_recent",
          serviceId: "svc_repo",
          provider: "github",
          origin: "github_repo",
          commitSha: "aaaa1110000",
          status: "queued",
          startedAt: new Date(now - 5 * 60_000),
        }),
        dep({
          id: "gh_old_err",
          serviceId: "svc_repo",
          provider: "github",
          origin: "github_repo",
          commitSha: "f967e410000",
          status: "error",
          startedAt: new Date(now - 3 * 86_400_000),
        }),
      ],
    });

    const latest = res.items.find((i) => i.shortSha === "aaaa111");
    const older = res.items.find((i) => i.shortSha === "f967e41");
    assert.equal(latest?.isLatestCommit, true);
    assert.equal(latest?.unmatchedReason, "awaiting");
    assert.equal(older?.isLatestCommit, false);
    assert.equal(older?.unmatchedReason, "superseded");
  });
});
