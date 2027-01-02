import type { ProviderId } from "@stepfield/contracts";
import {
  Button,
  Card,
  InputGroup,
  Label,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Globe,
  Loader2,
  Mail,
  Plus,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import {
  OnboardingStagePanel,
  type OnboardingStep,
} from "~/components/onboarding-stage-panel";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { QuotaMeter } from "~/components/quota-meter";
import {
  WorkspaceTransitionLoader,
  formatWorkspaceTarget,
} from "~/components/workspace-transition-loader";
import { ApiClientError, api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";
import { captureConsoleEvent, setConsoleOrganizationGroup } from "~/lib/posthog";
import {
  WORKSPACE_SLUG_PATTERN,
  buildWorkspacePath,
  isReservedSlug,
  toWorkspaceSlug,
} from "~/lib/workspace-routes";

export const Route = createFileRoute("/workspace-setup")({
  head: () => ({
    meta: [{ title: "Set up your workspace — Stepfield" }],
  }),
  component: WorkspaceSetupPage,
});

type InviteRole = "member" | "admin";

interface InviteChip {
  email: string;
  role: InviteRole;
}

interface OnboardingOrgState {
  id: string;
  name: string;
  slug: string;
  failedEmails: { email: string; reason: string }[];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const SECONDARY_HOSTS: ReadonlyArray<{ id: ProviderId; name: string }> = [
  { id: "vercel", name: "Vercel" },
  { id: "render", name: "Render" },
  { id: "railway", name: "Railway" },
  { id: "cloudflare_dns", name: "Cloudflare" },
];

function getOnboardingStorageKey(userId: string) {
  return `stepfield:onboarding:v1:${userId}`;
}

function readStoredOnboarding(userId: string): {
  step: OnboardingStep;
  org: OnboardingOrgState;
} | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(getOnboardingStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      step?: number;
      org?: OnboardingOrgState;
    };
    if (
      parsed?.org?.id &&
      parsed.org.slug &&
      (parsed.step === 2 || parsed.step === 3)
    ) {
      return { step: parsed.step, org: parsed.org };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredOnboarding(
  userId: string,
  payload: { step: OnboardingStep; org: OnboardingOrgState } | null,
) {
  if (typeof window === "undefined") return;
  try {
    const key = getOnboardingStorageKey(userId);
    if (!payload) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(payload));
    }
  } catch {
    // Ignore private-mode storage errors
  }
}

function WorkspaceSetupPage() {
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs, isPending: orgsPending } = authClient.useListOrganizations();

  const isCreatingAdditional =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("new") === "1";

  const activeOrgForQuota =
    orgs?.find((o) => o.id === session?.session?.activeOrganizationId) ??
    orgs?.[0] ??
    null;

  const billingQuery = useQuery({
    queryKey: ["billing", activeOrgForQuota?.id],
    queryFn: () => api.getBilling(activeOrgForQuota!.id),
    enabled: Boolean(session?.user && isCreatingAdditional && activeOrgForQuota?.id),
  });

  const [step, setStep] = useState<OnboardingStep>(1);
  const [direction, setDirection] = useState<"none" | "forward" | "back">("none");
  const [onboardingOrg, setOnboardingOrg] = useState<OnboardingOrgState | null>(null);
  const [restoredFromSession, setRestoredFromSession] = useState(false);

  // Step 1 — Workspace
  const [workspaceName, setWorkspaceName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugStatus, setSlugStatus] = useState<
    "idle" | "checking" | "available" | "taken" | "reserved" | "invalid"
  >("idle");
  const [showInvites, setShowInvites] = useState(false);
  const [inviteInput, setInviteInput] = useState("");
  const [inviteRole, setInviteRole] = useState<InviteRole>("member");
  const [inviteChips, setInviteChips] = useState<InviteChip[]>([]);
  const [error, setError] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  // Step 2 — Connect
  const [activeProviderModal, setActiveProviderModal] = useState<ProviderId | null>(null);

  // Step 3 — First project
  const [projectName, setProjectName] = useState("");
  const [backfillDays, setBackfillDays] = useState<number>(7);
  const [selectedRepoFullName, setSelectedRepoFullName] = useState<string>("__none__");
  const [projectError, setProjectError] = useState("");
  const [launchingTarget, setLaunchingTarget] = useState<string | null>(null);

  const normalizedSlug = useMemo(() => toWorkspaceSlug(slug), [slug]);
  const normalizedProjectSlug = useMemo(
    () => toWorkspaceSlug(projectName),
    [projectName],
  );

  // Restore in-progress onboarding session across accidental reloads
  useEffect(() => {
    if (!session?.user?.id || restoredFromSession) return;
    setRestoredFromSession(true);
    if (isCreatingAdditional) return;
    const stored = readStoredOnboarding(session.user.id);
    if (stored) {
      setOnboardingOrg(stored.org);
      setWorkspaceName(stored.org.name);
      setSlug(stored.org.slug);
      setStep(stored.step);
    }
  }, [session?.user?.id, restoredFromSession, isCreatingAdditional]);

  useEffect(() => {
    if (!sessionPending && !session?.user) {
      window.location.replace("/sign-in?next=%2Fworkspace-setup");
    }
  }, [sessionPending, session?.user]);

  useEffect(() => {
    if (
      !sessionPending &&
      !orgsPending &&
      restoredFromSession &&
      session?.user &&
      !isCreatingAdditional &&
      !creatingWorkspace &&
      !onboardingOrg &&
      orgs &&
      orgs.length > 0
    ) {
      const target =
        orgs.find((o) => o.id === session.session.activeOrganizationId) ?? orgs[0];
      if (target) {
        window.location.replace(buildWorkspacePath(target.slug));
      }
    }
  }, [
    sessionPending,
    orgsPending,
    restoredFromSession,
    session?.user,
    session?.session?.activeOrganizationId,
    orgs,
    isCreatingAdditional,
    creatingWorkspace,
    onboardingOrg,
  ]);

  // Live workspace slug check
  useEffect(() => {
    if (!session?.user || step !== 1) return;
    if (!normalizedSlug) {
      setSlugStatus("idle");
      return;
    }
    if (normalizedSlug.length < 2 || !WORKSPACE_SLUG_PATTERN.test(normalizedSlug)) {
      setSlugStatus("invalid");
      return;
    }
    if (isReservedSlug(normalizedSlug)) {
      setSlugStatus("reserved");
      return;
    }

    let cancelled = false;
    setSlugStatus("checking");
    const timer = window.setTimeout(() => {
      void authClient.organization
        .checkSlug({ slug: normalizedSlug })
        .then((res) => {
          if (cancelled) return;
          if (res.error) setSlugStatus("taken");
          else setSlugStatus("available");
        })
        .catch(() => {
          if (!cancelled) setSlugStatus("idle");
        });
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [normalizedSlug, session?.user, step]);

  const connectionsQuery = useQuery({
    queryKey: ["connections", onboardingOrg?.id],
    queryFn: () => api.listConnections(onboardingOrg!.id),
    enabled: Boolean(onboardingOrg?.id && step >= 2),
  });

  const connectedList = useMemo(
    () => (connectionsQuery.data?.items ?? []).filter((c) => c.status !== "revoked"),
    [connectionsQuery.data],
  );
  const connectedProviderSet = useMemo(
    () => new Set<ProviderId>(connectedList.map((c) => c.provider)),
    [connectedList],
  );
  const hasGitHub = connectedProviderSet.has("github");

  const reposQuery = useQuery({
    queryKey: ["github-repos", onboardingOrg?.id],
    queryFn: () => api.listGitHubRepos(onboardingOrg!.id),
    enabled: Boolean(onboardingOrg?.id && step === 3 && hasGitHub),
  });

  const availableRepos = useMemo(
    () => reposQuery.data?.items ?? [],
    [reposQuery.data],
  );

  const selectedRepoObj = useMemo(() => {
    if (selectedRepoFullName === "__none__") return null;
    const found = availableRepos.find((r) => r.fullName === selectedRepoFullName);
    return found
      ? {
          repoFullName: found.fullName,
          defaultBranch: found.defaultBranch || "main",
        }
      : null;
  }, [availableRepos, selectedRepoFullName]);

  const createProjectMutation = useMutation({
    mutationFn: () => {
      if (!onboardingOrg) throw new Error("Workspace not created yet.");
      return api.createProject(
        {
          name: projectName.trim(),
          slug: normalizedProjectSlug,
          environment: "production",
          description: null,
          repoFullName: selectedRepoObj?.repoFullName,
          defaultBranch: selectedRepoObj?.defaultBranch || "main",
          repositories: selectedRepoObj ? [selectedRepoObj] : undefined,
          backfillDays,
        },
        onboardingOrg.id,
      );
    },
    onSuccess: (created) => {
      if (!onboardingOrg) return;
      if (session?.user?.id) writeStoredOnboarding(session.user.id, null);
      void queryClient.invalidateQueries({ queryKey: ["projects", onboardingOrg.id] });
      void queryClient.invalidateQueries({ queryKey: ["overview", onboardingOrg.id] });
      const destination =
        connectedList.length > 0
          ? buildWorkspacePath(onboardingOrg.slug, `projects/${created.slug}/board`)
          : buildWorkspacePath(onboardingOrg.slug, `projects/${created.slug}`);
      setLaunchingTarget(
        formatWorkspaceTarget(`${onboardingOrg.slug}/projects/${created.slug}`),
      );
      window.location.href = destination;
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setProjectError(err.message);
      } else {
        setProjectError(err instanceof Error ? err.message : "Could not create project.");
      }
    },
  });

  if (sessionPending || orgsPending || !session?.user || !restoredFromSession) {
    return (
      <WorkspaceTransitionLoader
        title="Opening workspace setup"
        description="Checking your account…"
      />
    );
  }

  if (isCreatingAdditional && activeOrgForQuota && billingQuery.isLoading) {
    return (
      <WorkspaceTransitionLoader
        title="Checking plan limits"
        workspaceTarget={formatWorkspaceTarget(activeOrgForQuota.slug)}
        description="One moment…"
      />
    );
  }

  if (
    !isCreatingAdditional &&
    !creatingWorkspace &&
    !onboardingOrg &&
    (orgs?.length ?? 0) > 0
  ) {
    const targetOrg =
      orgs?.find((o) => o.id === session.session.activeOrganizationId) ?? orgs?.[0];
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        workspaceTarget={targetOrg ? formatWorkspaceTarget(targetOrg.slug) : null}
        description="This takes a few seconds"
      />
    );
  }

  if (launchingTarget) {
    return (
      <WorkspaceTransitionLoader
        title="Launching your workspace"
        workspaceTarget={launchingTarget}
        description="Syncing read-only telemetry…"
      />
    );
  }

  const orgsUsed = billingQuery.data?.usage.orgsOwned.used ?? 0;
  const orgsLimit = billingQuery.data?.usage.orgsOwned.limit ?? null;
  const orgLimitReached =
    isCreatingAdditional &&
    Boolean(billingQuery.data) &&
    orgsLimit !== null &&
    orgsUsed >= orgsLimit;

  function goToStep(next: OnboardingStep) {
    setDirection(next > step ? "forward" : "back");
    setStep(next);
    if (session?.user?.id && onboardingOrg && (next === 2 || next === 3)) {
      writeStoredOnboarding(session.user.id, { step: next, org: onboardingOrg });
    }
  }

  function finishWithoutProject() {
    if (!onboardingOrg) return;
    if (session?.user?.id) writeStoredOnboarding(session.user.id, null);
    setLaunchingTarget(formatWorkspaceTarget(onboardingOrg.slug));
    window.location.href = buildWorkspacePath(onboardingOrg.slug);
  }

  function handleNameChange(value: string) {
    setWorkspaceName(value);
    if (!slugTouched) {
      setSlug(toWorkspaceSlug(value));
    }
    if (error) setError("");
  }

  function handleSlugChange(value: string) {
    setSlugTouched(true);
    setSlug(value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 48));
    if (error) setError("");
  }

  function commitEmailsFromText(raw: string): {
    added: InviteChip[];
    invalid: string | null;
  } {
    const tokens = raw
      .split(/[\s,;]+/)
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    const existing = new Set(inviteChips.map((c) => c.email));
    const added: InviteChip[] = [];

    for (const token of tokens) {
      if (!EMAIL_PATTERN.test(token)) {
        return { added: [], invalid: `Enter a valid email address ("${token}").` };
      }
      if (token === session?.user.email.toLowerCase()) {
        return { added: [], invalid: "You are already the workspace owner." };
      }
      if (!existing.has(token)) {
        existing.add(token);
        added.push({ email: token, role: inviteRole });
      }
    }

    return { added, invalid: null };
  }

  function handleInviteKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === "," || e.key === "Tab") {
      const trimmed = inviteInput.trim();
      if (!trimmed) return;
      e.preventDefault();
      const { added, invalid } = commitEmailsFromText(trimmed);
      if (invalid) {
        setError(invalid);
        return;
      }
      setInviteChips((prev) => [...prev, ...added].slice(0, 10));
      setInviteInput("");
      if (error) setError("");
    } else if (e.key === "Backspace" && !inviteInput && inviteChips.length > 0) {
      setInviteChips((prev) => prev.slice(0, -1));
    }
  }

  function handleInviteChange(value: string) {
    if (error) setError("");
    if (value.includes(",")) {
      const parts = value.split(",");
      const remainder = parts.pop() ?? "";
      const finished = parts.join(",");
      const { added, invalid } = commitEmailsFromText(finished);
      if (invalid) {
        setError(invalid);
        setInviteInput(value);
        return;
      }
      if (added.length > 0) {
        setInviteChips((prev) => [...prev, ...added].slice(0, 10));
      }
      setInviteInput(remainder.trimStart());
      return;
    }
    setInviteInput(value);
  }

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    setError("");

    const trimmedName = workspaceName.trim();
    if (trimmedName.length < 2) {
      setError("Enter a workspace name of at least 2 characters.");
      return;
    }
    if (
      !normalizedSlug ||
      normalizedSlug.length < 2 ||
      !WORKSPACE_SLUG_PATTERN.test(normalizedSlug)
    ) {
      setError("Workspace slug must be at least 2 characters.");
      return;
    }
    if (isReservedSlug(normalizedSlug)) {
      setError(`"${normalizedSlug}" is reserved. Pick another URL.`);
      return;
    }
    if (slugStatus === "taken") {
      setError("That workspace URL is already taken.");
      return;
    }

    let finalInvites = [...inviteChips];
    if (inviteInput.trim()) {
      const { added, invalid } = commitEmailsFromText(inviteInput);
      if (invalid) {
        setError(invalid);
        return;
      }
      finalInvites = [...finalInvites, ...added].slice(0, 10);
      setInviteChips(finalInvites);
      setInviteInput("");
    }

    setCreatingWorkspace(true);
    try {
      const created = await authClient.organization.create({
        name: trimmedName,
        slug: normalizedSlug,
      });

      if (created.error || !created.data?.id) {
        setCreatingWorkspace(false);
        const msg = created.error?.message ?? "Could not create workspace.";
        setError(
          /slug|exists|duplicate/i.test(msg)
            ? "That workspace URL is already taken."
            : msg,
        );
        return;
      }

      const orgId = created.data.id;
      const orgSlug = created.data.slug;

      setConsoleOrganizationGroup({
        id: orgId,
        name: trimmedName,
        slug: orgSlug,
        plan: "starter",
      });
      captureConsoleEvent("workspace_created", {
        organization_id: orgId,
        organization_slug: orgSlug,
        invite_count: finalInvites.length,
        is_additional: isCreatingAdditional,
      });

      const activeRes = await authClient.organization.setActive({
        organizationId: orgId,
      });
      if (activeRes.error) {
        setCreatingWorkspace(false);
        setError(activeRes.error.message ?? "Could not activate workspace.");
        return;
      }

      const failedEmails: { email: string; reason: string }[] = [];
      for (const inv of finalInvites) {
        try {
          const invRes = await authClient.organization.inviteMember({
            email: inv.email,
            role: inv.role,
            organizationId: orgId,
          });
          if (invRes.error) {
            failedEmails.push({
              email: inv.email,
              reason: invRes.error.message ?? "Delivery failed.",
            });
          }
        } catch (err) {
          failedEmails.push({
            email: inv.email,
            reason: err instanceof Error ? err.message : "Delivery failed.",
          });
        }
      }

      await queryClient.invalidateQueries();

      const nextOrg: OnboardingOrgState = {
        id: orgId,
        name: created.data.name,
        slug: orgSlug,
        failedEmails,
      };
      setOnboardingOrg(nextOrg);
      setCreatingWorkspace(false);

      if (session?.user?.id) {
        writeStoredOnboarding(session.user.id, { step: 2, org: nextOrg });
      }
      setDirection("forward");
      setStep(2);
    } catch (err) {
      setCreatingWorkspace(false);
      setError(err instanceof Error ? err.message : "Could not create workspace.");
    }
  }

  function handleRepoSelect(value: string) {
    setSelectedRepoFullName(value);
    if (value === "__none__") return;
    const repo = availableRepos.find((r) => r.fullName === value);
    if (repo && !projectName.trim()) {
      const pretty = repo.name
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
      setProjectName(pretty);
    }
    if (projectError) setProjectError("");
  }

  function handleCreateProject(e: FormEvent) {
    e.preventDefault();
    setProjectError("");
    if (projectName.trim().length < 2) {
      setProjectError("Enter a project name of at least 2 characters.");
      return;
    }
    if (!normalizedProjectSlug || normalizedProjectSlug.length < 2) {
      setProjectError("Use letters or numbers in the project name.");
      return;
    }
    createProjectMutation.mutate();
  }

  async function handleSignOut() {
    if (session?.user?.id) writeStoredOnboarding(session.user.id, null);
    await authClient.signOut();
    window.location.href = "/sign-in";
  }

  const stepAnimClass =
    direction === "forward"
      ? "sf-step-forward"
      : direction === "back"
        ? "sf-step-back"
        : "sf-scene-in";

  return (
    <div className="grid min-h-dvh w-full bg-background text-foreground lg:h-dvh lg:grid-cols-2 lg:overflow-hidden">
      {/* Left 50% — Calm, zero-clutter obsidian column */}
      <div className="sf-no-scrollbar flex flex-col justify-between px-6 py-5 sm:px-10 lg:h-dvh lg:overflow-y-auto lg:px-14 lg:py-6">
        {/* Minimal top bar */}
        <header className="flex shrink-0 items-center justify-between gap-3">
          {isCreatingAdditional && activeOrgForQuota && step === 1 ? (
            <a
              href={buildWorkspacePath(activeOrgForQuota.slug)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" aria-hidden />
              <span>{activeOrgForQuota.name}</span>
            </a>
          ) : (
            <a
              href={CONSOLE_CONFIG.webUrl}
              aria-label="Stepfield home"
              className="inline-flex items-center text-foreground transition-opacity hover:opacity-80"
            >
              <StepfieldMark size={26} className="text-foreground" />
            </a>
          )}

          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Sign out
          </button>
        </header>

        {/* Centered form column — exact proportion to AuthSplitForm */}
        <main className="mx-auto my-auto w-full max-w-96 py-8">
          {orgLimitReached && billingQuery.data ? (
            <Card variant="modal" padding="default" className="sf-scene-in">
              <h1 className="text-[18px]/6 font-medium tracking-[-0.025em] text-foreground">
                Organization limit reached
              </h1>
              <p className="mt-1.5 text-[13px]/relaxed text-muted-foreground">
                Your {billingQuery.data.planName} plan includes {orgsLimit} workspace
                {orgsLimit === 1 ? "" : "s"}. Upgrade to add another.
              </p>

              <div className="mt-4">
                <QuotaMeter
                  compact
                  label="Workspaces"
                  used={orgsUsed}
                  limit={orgsLimit}
                />
              </div>

              <div className="mt-5 flex gap-2">
                {activeOrgForQuota ? (
                  <Button asChild variant="accent" size="md" className="flex-1">
                    <a
                      href={buildWorkspacePath(
                        activeOrgForQuota.slug,
                        "settings?tab=billing",
                      )}
                    >
                      Upgrade plan
                    </a>
                  </Button>
                ) : null}
                {activeOrgForQuota ? (
                  <Button asChild variant="secondary" size="md">
                    <a href={buildWorkspacePath(activeOrgForQuota.slug)}>Back</a>
                  </Button>
                ) : null}
              </div>
            </Card>
          ) : (
            <div>
              {/* Quiet 3-segment progress bar — zero numbered pills or badges */}
              <div
                className="mb-7 grid grid-cols-3 gap-1.5"
                role="progressbar"
                aria-label="Onboarding step"
                aria-valuenow={step}
                aria-valuemin={1}
                aria-valuemax={3}
              >
                {([1, 2, 3] as const).map((n) => (
                  <span
                    key={n}
                    className={`h-0.5 rounded-full transition-colors duration-300 ${
                      n === step
                        ? "bg-foreground"
                        : n < step
                          ? "bg-foreground/45"
                          : "bg-sf-line-strong"
                    }`}
                  />
                ))}
              </div>

              {/* STEP 1 — Workspace */}
              {step === 1 ? (
                <div key="step-1" className={stepAnimClass}>
                  <h1 className="text-[1.75rem] leading-[1.1] font-medium tracking-[-0.032em] text-foreground">
                    {isCreatingAdditional ? "New workspace" : "Name your workspace"}
                  </h1>
                  <p className="mt-2 text-sm text-muted-foreground">
                    One read-only control plane across your existing clouds.
                  </p>

                  <form
                    onSubmit={handleCreateWorkspace}
                    noValidate
                    className="mt-6 space-y-4"
                  >
                    <div>
                      <Label htmlFor="ws-name" className="mb-1.5">
                        Workspace name
                      </Label>
                      <InputGroup size="md">
                        <input
                          id="ws-name"
                          type="text"
                          autoFocus
                          required
                          value={workspaceName}
                          onChange={(e) => handleNameChange(e.target.value)}
                          placeholder="Acme Production"
                          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                        />
                      </InputGroup>
                    </div>

                    <div>
                      <Label htmlFor="ws-slug" className="mb-1.5">
                        Workspace URL
                      </Label>
                      <InputGroup
                        size="md"
                        leading={
                          <Globe className="size-3.5" strokeWidth={1.65} aria-hidden="true" />
                        }
                        trailing={
                          slugStatus === "checking" ? (
                            <Loader2
                              className="size-3.5 animate-spin text-muted-foreground"
                              aria-hidden="true"
                            />
                          ) : slugStatus === "available" ? (
                            <CheckCircle2
                              className="size-3.5 text-status-ok"
                              aria-label="Available"
                            />
                          ) : slugStatus === "taken" ||
                            slugStatus === "reserved" ||
                            slugStatus === "invalid" ? (
                            <AlertCircle
                              className="size-3.5 text-accent"
                              aria-label="Unavailable"
                            />
                          ) : null
                        }
                      >
                        <div className="flex min-w-0 flex-1 items-center font-mono text-xs">
                          <span className="shrink-0 text-muted-foreground">
                            console.stepfield.dev/
                          </span>
                          <input
                            id="ws-slug"
                            type="text"
                            value={slug}
                            onChange={(e) => handleSlugChange(e.target.value)}
                            placeholder="acme-prod"
                            className="h-full min-w-0 flex-1 bg-transparent font-medium text-foreground placeholder:font-normal placeholder:text-muted-foreground/60 focus:outline-none"
                          />
                        </div>
                      </InputGroup>
                    </div>

                    {!showInvites ? (
                      <button
                        type="button"
                        onClick={() => setShowInvites(true)}
                        className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Plus className="size-3.5" aria-hidden />
                        <span>Invite teammates</span>
                      </button>
                    ) : (
                      <div className="space-y-2 pt-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="ws-invite">Teammates</Label>
                          <Select
                            value={inviteRole}
                            onValueChange={(v) => setInviteRole(v as InviteRole)}
                          >
                            <SelectTrigger
                              id="ws-invite-role"
                              aria-label="Invite role"
                              size="xs"
                              className="w-24"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="end">
                              <SelectItem value="member">Member</SelectItem>
                              <SelectItem value="admin">Admin</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <InputGroup
                          size="md"
                          leading={<Mail className="size-3.5" aria-hidden="true" />}
                        >
                          <input
                            id="ws-invite"
                            type="text"
                            value={inviteInput}
                            onChange={(e) => handleInviteChange(e.target.value)}
                            onKeyDown={handleInviteKeyDown}
                            placeholder="name@company.dev, comma or Enter"
                            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                          />
                        </InputGroup>

                        {inviteChips.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {inviteChips.map((chip) => (
                              <span
                                key={chip.email}
                                className="inline-flex max-w-full items-center gap-1 rounded-full border border-sf-line-strong bg-sf-chip py-0.5 pr-1.5 pl-2.5 text-xs text-foreground"
                              >
                                <span className="truncate">{chip.email}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInviteChips((prev) =>
                                      prev.filter((c) => c.email !== chip.email),
                                    )
                                  }
                                  aria-label={`Remove ${chip.email}`}
                                  className="cursor-pointer rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                                >
                                  <X className="size-3" aria-hidden />
                                </button>
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    )}

                    {error ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs text-accent-ink"
                      >
                        {error}
                      </p>
                    ) : null}

                    <Button
                      type="submit"
                      size="md"
                      disabled={
                        creatingWorkspace ||
                        slugStatus === "taken" ||
                        slugStatus === "reserved"
                      }
                      className="mt-1 w-full"
                    >
                      {creatingWorkspace ? (
                        <>
                          <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          <span>Creating…</span>
                        </>
                      ) : (
                        <>
                          <span>Continue</span>
                          <ArrowRight className="size-3.5" aria-hidden />
                        </>
                      )}
                    </Button>
                  </form>
                </div>
              ) : null}

              {/* STEP 2 — Connect GitHub first + top 4 hosts */}
              {step === 2 && onboardingOrg ? (
                <div key="step-2" className={stepAnimClass}>
                  <h1 className="text-[1.75rem] leading-[1.1] font-medium tracking-[-0.032em] text-foreground">
                    Connect GitHub
                  </h1>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Link your repositories so Stepfield groups releases across services.
                  </p>

                  {onboardingOrg.failedEmails.length > 0 ? (
                    <p className="mt-4 rounded-lg border border-status-warn/30 bg-status-warn/8 px-3 py-2 text-xs text-muted-foreground">
                      Some team invites couldn&apos;t send yet — resend anytime in Settings.
                    </p>
                  ) : null}

                  {/* Primary focal action — GitHub */}
                  <button
                    type="button"
                    onClick={() => setActiveProviderModal("github")}
                    className={`mt-6 flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                      hasGitHub
                        ? "border-status-ok/35 bg-status-ok/8 text-foreground"
                        : "border-sf-line-strong bg-sf-panel text-foreground hover:bg-sf-panel-hover"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-inset text-foreground">
                        <BrandMark id="github" className="size-4.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[14px] font-medium leading-tight">
                          GitHub
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {hasGitHub
                            ? "Connected with read-only access"
                            : "Repos, commits, and Actions status"}
                        </span>
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium">
                      {hasGitHub ? (
                        <>
                          <Check className="size-3.5 text-status-ok" strokeWidth={2.4} aria-hidden />
                          <span className="text-status-ok">Connected</span>
                        </>
                      ) : (
                        <>
                          <span className="text-foreground">Connect</span>
                          <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
                        </>
                      )}
                    </span>
                  </button>

                  {/* Secondary 2x2 quick hosts — concise, zero clutter */}
                  <div className="mt-5">
                    <p className="mb-2 text-xs text-muted-foreground">
                      Optional cloud hosts
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {SECONDARY_HOSTS.map((host) => {
                        const isConnected = connectedProviderSet.has(host.id);
                        return (
                          <button
                            key={host.id}
                            type="button"
                            onClick={() => setActiveProviderModal(host.id)}
                            className={`flex h-10 cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 text-left text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                              isConnected
                                ? "border-status-ok/35 bg-status-ok/8 text-foreground"
                                : "border-sf-line bg-sf-panel/70 text-foreground hover:border-sf-line-strong hover:bg-sf-panel"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <BrandMark id={host.id as BrandMarkId} className="size-3.5 shrink-0" />
                              <span className="truncate">{host.name}</span>
                            </span>
                            {isConnected ? (
                              <Check
                                className="size-3.5 shrink-0 text-status-ok"
                                strokeWidth={2.4}
                                aria-hidden
                              />
                            ) : (
                              <Plus
                                className="size-3.5 shrink-0 text-muted-foreground"
                                aria-hidden
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-6 space-y-2.5">
                    <Button
                      type="button"
                      size="md"
                      onClick={() => goToStep(3)}
                      className="w-full"
                    >
                      <span>Continue</span>
                      <ArrowRight className="size-3.5" aria-hidden />
                    </Button>
                    <button
                      type="button"
                      onClick={finishWithoutProject}
                      className="block w-full cursor-pointer py-1 text-center text-xs text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Skip and open workspace
                    </button>
                  </div>
                </div>
              ) : null}

              {/* STEP 3 — First project */}
              {step === 3 && onboardingOrg ? (
                <div key="step-3" className={stepAnimClass}>
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="mb-4 inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ArrowLeft className="size-3.5" aria-hidden />
                    <span>Back</span>
                  </button>

                  <h1 className="text-[1.75rem] leading-[1.1] font-medium tracking-[-0.032em] text-foreground">
                    Create your first project
                  </h1>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Group related services and releases onto one Infra Board.
                  </p>

                  <form
                    onSubmit={handleCreateProject}
                    noValidate
                    className="mt-6 space-y-4"
                  >
                    {hasGitHub && availableRepos.length > 0 ? (
                      <div>
                        <Label htmlFor="onboard-repo-select" className="mb-1.5">
                          GitHub repository
                        </Label>
                        <Select
                          value={selectedRepoFullName}
                          onValueChange={handleRepoSelect}
                        >
                          <SelectTrigger id="onboard-repo-select" size="md">
                            <SelectValue placeholder="Choose a repository (optional)" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">No repository yet</SelectItem>
                            {availableRepos.slice(0, 25).map((repo) => (
                              <SelectItem key={repo.fullName} value={repo.fullName}>
                                {repo.fullName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ) : null}

                    <div>
                      <Label htmlFor="onboard-project-name" className="mb-1.5">
                        Project name
                      </Label>
                      <InputGroup size="md">
                        <input
                          id="onboard-project-name"
                          type="text"
                          autoFocus
                          required
                          value={projectName}
                          onChange={(e) => {
                            setProjectName(e.target.value);
                            if (projectError) setProjectError("");
                          }}
                          placeholder="Production App"
                          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                        />
                      </InputGroup>
                      <p className="mt-1.5 truncate font-mono text-xs text-muted-foreground">
                        /{onboardingOrg.slug}/projects/
                        {normalizedProjectSlug || "production-app"}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-xs font-medium text-foreground">
                        History backfill
                      </span>
                      <SegmentedTabs
                        ariaLabel="Initial history backfill window"
                        size="xs"
                        value={String(backfillDays)}
                        onValueChange={(v) => setBackfillDays(Number(v))}
                        items={[
                          { id: "1", label: "24h" },
                          { id: "7", label: "7 days" },
                        ]}
                      />
                    </div>

                    {projectError ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs text-accent-ink"
                      >
                        {projectError}
                      </p>
                    ) : null}

                    <div className="space-y-2.5 pt-1">
                      <Button
                        type="submit"
                        size="md"
                        disabled={createProjectMutation.isPending}
                        className="w-full"
                      >
                        {createProjectMutation.isPending ? (
                          <>
                            <Loader2 className="size-3.5 animate-spin" aria-hidden />
                            <span>Creating project…</span>
                          </>
                        ) : (
                          <>
                            <span>
                              {connectedList.length > 0
                                ? "Create & open board"
                                : "Create project"}
                            </span>
                            <ArrowRight className="size-3.5" aria-hidden />
                          </>
                        )}
                      </Button>
                      <button
                        type="button"
                        disabled={createProjectMutation.isPending}
                        onClick={finishWithoutProject}
                        className="block w-full cursor-pointer py-1 text-center text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                      >
                        Skip for now
                      </button>
                    </div>
                  </form>
                </div>
              ) : null}
            </div>
          )}
        </main>

        {/* Quiet minimal footer matching AuthSplitForm */}
        <footer className="flex shrink-0 items-center justify-between text-xs text-muted-foreground">
          <span>console.stepfield.dev</span>
          <span>Read-only by design</span>
        </footer>
      </div>

      {/* Right 50% — Brushed metallic live stage */}
      <OnboardingStagePanel
        step={step}
        workspaceName={onboardingOrg?.name ?? workspaceName}
        workspaceSlug={onboardingOrg?.slug ?? normalizedSlug}
        connectedProviders={connectedList.map((c) => ({
          provider: c.provider,
          displayName: c.displayName,
        }))}
        projectName={projectName}
        selectedRepo={selectedRepoObj?.repoFullName ?? null}
        backfillDays={backfillDays}
      />

      {onboardingOrg ? (
        <ConnectProviderDialog
          open={Boolean(activeProviderModal)}
          onOpenChange={(next) => {
            if (!next) setActiveProviderModal(null);
          }}
          providerId={activeProviderModal}
          orgId={onboardingOrg.id}
          orgSlug={onboardingOrg.slug}
          showSuccessScreen={false}
          onConnected={(conn) => {
            toast.success(`${conn.displayName} connected`);
            void queryClient.invalidateQueries({
              queryKey: ["connections", onboardingOrg.id],
            });
          }}
          onOAuthComplete={(info) => {
            toast.success(`${info.displayName ?? "Provider"} connected`);
            void queryClient.invalidateQueries({
              queryKey: ["connections", onboardingOrg.id],
            });
          }}
        />
      ) : null}
    </div>
  );
}
