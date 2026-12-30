import {
  Badge,
  Button,
  Card,
  InputGroup,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Globe,
  Loader2,
  Mail,
  Users,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { QuotaMeter } from "~/components/quota-meter";
import {
  ConsoleBackdropSkeleton,
  WorkspaceTransitionLoader,
  formatWorkspaceTarget,
} from "~/components/workspace-transition-loader";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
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

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function WorkspaceSetupPage() {
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs, isPending: orgsPending } = authClient.useListOrganizations();

  const isCreatingAdditional =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("new") === "1";

  const activeOrgForQuota =
    orgs?.find((o) => o.id === session?.session?.activeOrganizationId) ?? orgs?.[0] ?? null;

  // Check server-side organization quota BEFORE allowing additional org creation
  const billingQuery = useQuery({
    queryKey: ["billing", activeOrgForQuota?.id],
    queryFn: () => api.getBilling(activeOrgForQuota!.id),
    enabled: Boolean(session?.user && isCreatingAdditional && activeOrgForQuota?.id),
  });

  const [workspaceName, setWorkspaceName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugStatus, setSlugStatus] = useState<
    "idle" | "checking" | "available" | "taken" | "reserved" | "invalid"
  >("idle");

  const [inviteInput, setInviteInput] = useState("");
  const [inviteRole, setInviteRole] = useState<InviteRole>("member");
  const [inviteChips, setInviteChips] = useState<InviteChip[]>([]);

  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdSummary, setCreatedSummary] = useState<{
    name: string;
    slug: string;
    sentCount: number;
    failedEmails: { email: string; reason: string }[];
  } | null>(null);

  const normalizedSlug = useMemo(() => toWorkspaceSlug(slug), [slug]);

  useEffect(() => {
    if (!sessionPending && !session?.user) {
      window.location.replace("/sign-in?next=%2Fworkspace-setup");
    }
  }, [sessionPending, session?.user]);

  useEffect(() => {
    if (
      !sessionPending &&
      !orgsPending &&
      session?.user &&
      !isCreatingAdditional &&
      !submitting &&
      !createdSummary &&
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
    session?.user,
    session?.session?.activeOrganizationId,
    orgs,
    isCreatingAdditional,
    submitting,
    createdSummary,
  ]);

  useEffect(() => {
    if (!session?.user) return;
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
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [normalizedSlug, session?.user]);

  if (sessionPending || orgsPending || !session?.user) {
    return (
      <WorkspaceTransitionLoader
        title="Opening workspace setup"
        description="Checking your account and existing workspaces…"
      />
    );
  }

  if (isCreatingAdditional && activeOrgForQuota && billingQuery.isLoading) {
    return (
      <WorkspaceTransitionLoader
        title="Checking plan limits"
        workspaceTarget={formatWorkspaceTarget(activeOrgForQuota.slug)}
        description="This takes a few seconds"
      />
    );
  }

  if (!isCreatingAdditional && !submitting && !createdSummary && (orgs?.length ?? 0) > 0) {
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

  if (submitting) {
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        workspaceTarget={normalizedSlug ? formatWorkspaceTarget(normalizedSlug) : null}
        description="Applying your default policy and invitations…"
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

  function removeChip(email: string) {
    setInviteChips((prev) => prev.filter((c) => c.email !== email));
  }

  async function handleSubmit(e: FormEvent) {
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
      setError("Workspace slug must be at least 2 characters (letters, numbers, hyphens).");
      return;
    }

    if (isReservedSlug(normalizedSlug)) {
      setError(`"${normalizedSlug}" is a reserved path. Pick another workspace slug.`);
      return;
    }

    if (slugStatus === "taken") {
      setError("That workspace slug is already taken. Try another one.");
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

    setSubmitting(true);
    try {
      const created = await authClient.organization.create({
        name: trimmedName,
        slug: normalizedSlug,
      });

      if (created.error || !created.data?.id) {
        setSubmitting(false);
        const msg = created.error?.message ?? "Could not create workspace.";
        setError(
          /slug|exists|duplicate/i.test(msg)
            ? "That workspace slug is already taken. Pick another one."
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
        setSubmitting(false);
        setError(activeRes.error.message ?? "Workspace created, but could not activate it.");
        return;
      }

      const failedEmails: { email: string; reason: string }[] = [];
      let sentCount = 0;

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
          } else {
            sentCount += 1;
          }
        } catch (err) {
          failedEmails.push({
            email: inv.email,
            reason: err instanceof Error ? err.message : "Delivery failed.",
          });
        }
      }

      await queryClient.invalidateQueries();

      if (failedEmails.length > 0) {
        setSubmitting(false);
        setCreatedSummary({
          name: created.data.name,
          slug: orgSlug,
          sentCount,
          failedEmails,
        });
        return;
      }

      window.location.href = buildWorkspacePath(orgSlug);
    } catch (err) {
      setSubmitting(false);
      setError(err instanceof Error ? err.message : "Could not create workspace.");
    }
  }

  async function handleSignOut() {
    await authClient.signOut();
    window.location.href = "/sign-in";
  }

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4 py-8 text-foreground">
      <ConsoleBackdropSkeleton />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 bg-background/45" />

      <div className="fixed top-4 right-5 z-20 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="hidden truncate sm:inline">{session.user.email}</span>
        <Button
          variant="secondary"
          size="xs"
          onClick={() => void handleSignOut()}
        >
          Sign out
        </Button>
      </div>

      {/* Compact single-card setup modal built strictly from @stepfield/ui (max-w-96, p-5) */}
      <main className="relative z-10 w-full max-w-96">
        {orgLimitReached && billingQuery.data ? (
          <Card variant="modal" padding="default" className="sf-scene-in">
            <div className="mx-auto mb-3.5 flex size-9 items-center justify-center rounded-lg border border-status-alert/30 bg-accent-soft text-accent">
              <AlertCircle className="size-4" strokeWidth={2} aria-hidden="true" />
            </div>
            <h1 className="text-center text-[17px]/6 font-medium tracking-[-0.02em] text-foreground">
              Organization limit reached
            </h1>
            <p className="mt-1 text-center text-xs/relaxed text-muted-foreground">
              Your {billingQuery.data.planName} plan includes up to {orgsLimit}{" "}
              organization{orgsLimit === 1 ? "" : "s"} per account. Upgrade to Pro (up to
              3) or Team (unlimited) to create another workspace.
            </p>

            <div className="mt-4 rounded-xl border border-sf-line bg-sf-inset p-3">
              <QuotaMeter
                compact
                label={`${billingQuery.data.planName} plan · Organizations`}
                used={orgsUsed}
                limit={orgsLimit}
              />
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {activeOrgForQuota ? (
                <Button asChild variant="accent" size="md" className="w-full">
                  <a href={buildWorkspacePath(activeOrgForQuota.slug, "settings?tab=billing")}>
                    Upgrade plan
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </a>
                </Button>
              ) : null}
              {activeOrgForQuota ? (
                <Button asChild variant="secondary" size="md" className="w-full">
                  <a href={buildWorkspacePath(activeOrgForQuota.slug)}>
                    Back to {activeOrgForQuota.name}
                  </a>
                </Button>
              ) : null}
            </div>
          </Card>
        ) : createdSummary ? (
          <Card variant="modal" padding="default" className="sf-step-forward">
            <div className="mx-auto mb-3.5 flex size-9 items-center justify-center rounded-lg border border-status-ok/25 bg-status-ok/12 text-status-ok">
              <Check className="size-4" strokeWidth={2} aria-hidden="true" />
            </div>
            <h1 className="text-center text-[17px]/6 font-medium tracking-[-0.02em] text-foreground">
              {createdSummary.name} is ready
            </h1>
            <p className="mt-1 text-center text-xs/relaxed text-muted-foreground">
              {createdSummary.sentCount > 0
                ? `${createdSummary.sentCount} invite${createdSummary.sentCount === 1 ? "" : "s"} queued. `
                : ""}
              Some invites could not be emailed yet — resend them anytime from Settings.
            </p>

            <ul className="mt-3.5 divide-y divide-border rounded-lg border border-border bg-black/25 px-3 text-xs">
              {createdSummary.failedEmails.map((f) => (
                <li key={f.email} className="flex items-center justify-between gap-2 py-2">
                  <span className="truncate font-mono text-foreground">{f.email}</span>
                  <span className="shrink-0 text-accent-ink">{f.reason}</span>
                </li>
              ))}
            </ul>

            <Button asChild size="md" className="mt-4 w-full">
              <a href={buildWorkspacePath(createdSummary.slug)}>
                Open /{createdSummary.slug}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </Button>
          </Card>
        ) : (
          <Card variant="modal" padding="default" className="sf-scene-in">
            <form onSubmit={handleSubmit} noValidate>
              <div className="mx-auto mb-3.5 flex size-9 items-center justify-center rounded-xl border border-sf-line bg-sf-inset text-foreground/90">
                <Users className="size-4" strokeWidth={1.7} aria-hidden="true" />
              </div>

              <h1 className="text-center text-[17px]/6 font-medium tracking-[-0.02em] text-foreground">
                Set up your workspace
              </h1>
              <p className="mt-1 text-center text-xs/4.5 text-muted-foreground">
                This is the last step before work begins.
              </p>

              <div className="mt-4 space-y-3.5">
                {/* Workspace name */}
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

                {/* Workspace URL */}
                <div>
                  <Label htmlFor="ws-slug" className="mb-1.5">
                    Workspace URL
                  </Label>
                  <InputGroup
                    size="md"
                    leading={<Globe className="size-3.5" strokeWidth={1.65} aria-hidden="true" />}
                    trailing={
                      slugStatus === "checking" ? (
                        <Loader2
                          className="size-3.5 animate-spin text-muted-foreground"
                          aria-hidden="true"
                        />
                      ) : slugStatus === "available" ? (
                        <CheckCircle2
                          className="size-3.5 text-status-ok"
                          aria-label="Slug available"
                        />
                      ) : slugStatus === "taken" ||
                        slugStatus === "reserved" ||
                        slugStatus === "invalid" ? (
                        <AlertCircle
                          className="size-3.5 text-accent"
                          aria-label="Slug unavailable"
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
                        placeholder="acme-production"
                        className="h-full min-w-0 flex-1 bg-transparent font-medium text-foreground placeholder:font-normal placeholder:text-muted-foreground/60 focus:outline-none"
                      />
                    </div>
                  </InputGroup>
                  {slugStatus === "taken" ? (
                    <p className="mt-1 text-xs/4 text-accent-ink">
                      This workspace URL is already taken.
                    </p>
                  ) : slugStatus === "reserved" ? (
                    <p className="mt-1 text-xs/4 text-accent-ink">
                      This path is reserved — choose another slug.
                    </p>
                  ) : null}
                </div>

                {/* Invite your team (optional) */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <Label htmlFor="ws-invite">
                      Invite your team{" "}
                      <span className="font-normal text-muted-foreground">(optional)</span>
                    </Label>
                    <Select
                      value={inviteRole}
                      onValueChange={(v) => setInviteRole(v as InviteRole)}
                    >
                      <SelectTrigger
                        id="ws-invite-role"
                        aria-label="Default invite role"
                        size="xs"
                        className="w-24"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className="min-w-42">
                        <SelectItem value="member" description="Read & propose">
                          Member
                        </SelectItem>
                        <SelectItem value="admin" description="Approve & manage">
                          Admin
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <InputGroup
                    size="md"
                    leading={<Mail className="size-3.5" strokeWidth={1.65} aria-hidden="true" />}
                  >
                    <input
                      id="ws-invite"
                      type="text"
                      value={inviteInput}
                      onChange={(e) => handleInviteChange(e.target.value)}
                      onKeyDown={handleInviteKeyDown}
                      placeholder="Add emails, separated by commas"
                      className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                    />
                  </InputGroup>

                  {inviteChips.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {inviteChips.map((chip) => (
                        <Badge
                          key={chip.email}
                          variant="neutral"
                          size="md"
                          className="max-w-full pr-1.5 pl-2.5"
                        >
                          <span className="truncate">{chip.email}</span>
                          {chip.role === "admin" ? (
                            <span className="text-muted-foreground">· Admin</span>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => removeChip(chip.email)}
                            aria-label={`Remove ${chip.email}`}
                            className="cursor-pointer rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-white/12 hover:text-foreground"
                          >
                            <X className="size-3" strokeWidth={2} aria-hidden="true" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>

              {error ? (
                <p
                  role="alert"
                  className="mt-3.5 rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs/relaxed text-accent-ink"
                >
                  {error}
                </p>
              ) : null}

              <Button
                type="submit"
                size="md"
                disabled={submitting || slugStatus === "taken" || slugStatus === "reserved"}
                className="mt-4 w-full"
              >
                {inviteChips.length > 0
                  ? `Create workspace & invite ${inviteChips.length}`
                  : "Create workspace"}
              </Button>
            </form>
          </Card>
        )}
      </main>
    </div>
  );
}
