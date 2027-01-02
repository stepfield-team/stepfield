import type { ProjectRepository } from "@stepfield/contracts";
import { getPlanEntitlements } from "@stepfield/contracts/billing";
import { GitBranch } from "@stepfield/icons/GitBranch";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  InputGroup,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@stepfield/ui";
import { Popover, PopoverAnchor, PopoverContent } from "@stepfield/ui/popover";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ExternalLink,
  Folder,
  Lock,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import AlertCircle from "reicon-react/icons/AlertCircle";
import ArrowRight from "reicon-react/icons/ArrowRight";
import { ApiClientError, api } from "~/lib/api";
import { buildWorkspacePath, toWorkspaceSlug } from "~/lib/workspace-routes";
import { ConnectProviderDialog } from "./connect-provider-dialog";
import { BrandMark } from "./provider-marks";
import { QuotaMeter } from "./quota-meter";
import { WorkspaceLink } from "./workspace-link";

type ProjectEnvironment = "production" | "staging" | "preview" | "development";

const OWNER_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function parseRepoInput(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const candidate = `${parts[0]}/${parts[1]}`;
  return OWNER_REPO_RE.test(candidate) ? candidate : null;
}

export function CreateProjectDialog({
  open,
  onOpenChange,
  orgId,
  orgSlug,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  orgId: string;
  orgSlug: string;
  onCreated?: (slug: string) => void;
}) {
  const queryClient = useQueryClient();
  const repoInputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [environment, setEnvironment] = useState<ProjectEnvironment>("production");
  const [backfillDays, setBackfillDays] = useState<number>(7);
  const [selectedRepos, setSelectedRepos] = useState<ProjectRepository[]>([]);
  const [repoSearch, setRepoSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [justConnectedGitHub, setJustConnectedGitHub] = useState(false);
  const [error, setError] = useState("");

  const billing = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: open && Boolean(orgId),
  });

  const connections = useQuery({
    queryKey: ["connections", orgId],
    queryFn: () => api.listConnections(orgId),
    enabled: open && Boolean(orgId),
  });

  const hasGitHub = useMemo(
    () =>
      justConnectedGitHub ||
      (connections.data?.items ?? []).some(
        (c) => c.provider === "github" && c.status === "active",
      ),
    [connections.data?.items, justConnectedGitHub],
  );

  const reposQuery = useQuery({
    queryKey: ["github-repos", orgId],
    queryFn: () => api.listGitHubRepos(orgId),
    enabled: open && Boolean(orgId) && hasGitHub,
    retry: false,
  });

  useEffect(() => {
    if (!open) {
      setJustConnectedGitHub(false);
      setRepoSearch("");
      setDropdownOpen(false);
      setHighlightedIndex(0);
      setError("");
    }
  }, [open]);

  const normalizedSlug = useMemo(() => toWorkspaceSlug(slug), [slug]);
  const usedProjects = billing.data?.usage.projects.used ?? 0;
  const maxProjects = billing.data?.usage.projects.limit ?? null;
  const maxRetentionDays = getPlanEntitlements(billing.data?.plan).metricRetentionDays;
  const effectiveBackfillDays = Math.min(backfillDays, maxRetentionDays);
  const limitReached = maxProjects !== null && usedProjects >= maxProjects;

  const selectedKeys = useMemo(
    () => new Set(selectedRepos.map((r) => r.repoFullName.toLowerCase())),
    [selectedRepos],
  );

  const allRepos = reposQuery.data?.items ?? [];
  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return allRepos.slice(0, 30);
    return allRepos
      .filter(
        (r) =>
          r.fullName.toLowerCase().includes(q) ||
          (r.description ?? "").toLowerCase().includes(q),
      )
      .slice(0, 30);
  }, [allRepos, repoSearch]);

  const parsedCustomRepo = useMemo(() => {
    const parsed = parseRepoInput(repoSearch);
    if (!parsed) return null;
    const lower = parsed.toLowerCase();
    if (allRepos.some((r) => r.fullName.toLowerCase() === lower)) return null;
    if (selectedKeys.has(lower)) return null;
    return parsed;
  }, [repoSearch, allRepos, selectedKeys]);

  const optionCount = filteredRepos.length + (parsedCustomRepo ? 1 : 0);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [repoSearch, dropdownOpen]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const key = parsedCustomRepo
      ? highlightedIndex === 0
        ? `custom:${parsedCustomRepo}`
        : filteredRepos[highlightedIndex - 1]?.fullName
      : filteredRepos[highlightedIndex]?.fullName;
    if (key) {
      optionRefs.current.get(key)?.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex, dropdownOpen, parsedCustomRepo, filteredRepos]);

  const createMutation = useMutation({
    mutationFn: () => {
      const primary = selectedRepos[0];
      return api.createProject(
        {
          name: name.trim(),
          slug: normalizedSlug,
          environment,
          description: null,
          repoFullName: primary?.repoFullName,
          defaultBranch: primary?.defaultBranch || "main",
          repositories: selectedRepos,
          backfillDays: effectiveBackfillDays,
        },
        orgId,
      );
    },
    onSuccess: (created) => {
      setName("");
      setSlug("");
      setSlugTouched(false);
      setEnvironment("production");
      setSelectedRepos([]);
      setRepoSearch("");
      setDropdownOpen(false);
      setError("");
      void queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["billing", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["overview", orgId] });
      onOpenChange(false);
      onCreated?.(created.slug);
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Could not create project.");
      }
    },
  });

  function autofillFromRepoName(repoName: string) {
    if (!name.trim()) {
      const pretty = repoName
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
      setName(pretty);
    }
    if (!slugTouched && !slug.trim()) {
      setSlug(toWorkspaceSlug(repoName));
    }
  }

  function toggleRepo(fullName: string, repoName: string, branch: string) {
    const key = fullName.toLowerCase();
    setSelectedRepos((prev) => {
      if (prev.some((r) => r.repoFullName.toLowerCase() === key)) {
        return prev.filter((r) => r.repoFullName.toLowerCase() !== key);
      }
      if (prev.length >= 10) {
        setError("You can attach up to 10 repositories per project.");
        return prev;
      }
      if (prev.length === 0) {
        autofillFromRepoName(repoName);
      }
      return [...prev, { repoFullName: fullName, defaultBranch: branch || "main" }];
    });
    if (error) setError("");
  }

  function addCustomRepo(fullName: string) {
    const shortName = fullName.split("/")[1] ?? fullName;
    toggleRepo(fullName, shortName, "main");
    setRepoSearch("");
  }

  function removeRepo(fullName: string) {
    const key = fullName.toLowerCase();
    setSelectedRepos((prev) =>
      prev.filter((r) => r.repoFullName.toLowerCase() !== key),
    );
  }

  function handleNameChange(value: string) {
    setName(value);
    if (!slugTouched) setSlug(toWorkspaceSlug(value));
    if (error) setError("");
  }

  function handleSlugChange(value: string) {
    setSlugTouched(true);
    setSlug(value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 64));
    if (error) setError("");
  }

  function handleRepoInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!dropdownOpen) {
        setDropdownOpen(true);
        return;
      }
      if (optionCount > 0) {
        setHighlightedIndex((prev) => (prev + 1) % optionCount);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!dropdownOpen) {
        setDropdownOpen(true);
        return;
      }
      if (optionCount > 0) {
        setHighlightedIndex((prev) => (prev - 1 + optionCount) % optionCount);
      }
      return;
    }
    if (e.key === "Escape" && dropdownOpen) {
      e.preventDefault();
      e.stopPropagation();
      setDropdownOpen(false);
      return;
    }
    if (e.key === "Enter" && dropdownOpen) {
      e.preventDefault();
      if (parsedCustomRepo && highlightedIndex === 0) {
        addCustomRepo(parsedCustomRepo);
        return;
      }
      const repoIdx = parsedCustomRepo ? highlightedIndex - 1 : highlightedIndex;
      const target = filteredRepos[repoIdx];
      if (target) {
        toggleRepo(target.fullName, target.name, target.defaultBranch);
        setRepoSearch("");
      }
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (limitReached) return;
    if (name.trim().length < 2) {
      setError("Enter a project name of at least 2 characters.");
      return;
    }
    if (normalizedSlug.length < 2) {
      setError("Enter a valid slug of at least 2 characters.");
      return;
    }
    if (selectedRepos.length === 0) {
      setError("Select at least one GitHub repository.");
      return;
    }
    createMutation.mutate();
  }

  // Hard gate: while GitHub is not connected, open the GitHub connect flow directly.
  if (open && !connections.isLoading && !hasGitHub && !limitReached) {
    return (
      <ConnectProviderDialog
        open={open}
        onOpenChange={onOpenChange}
        providerId="github"
        orgId={orgId}
        orgSlug={orgSlug}
        returnTo="projects"
        showSuccessScreen={false}
        gateTitle={
          usedProjects === 0
            ? "Connect GitHub to create your first project"
            : "Connect GitHub to create a project"
        }
        gateDescription="A project groups the repositories, services, deployments, and logs for one product. Stepfield reads your repositories through GitHub."
        onConnected={() => {
          setJustConnectedGitHub(true);
          void queryClient.invalidateQueries({ queryKey: ["github-repos", orgId] });
        }}
        onOAuthComplete={() => {
          setJustConnectedGitHub(true);
          void queryClient.invalidateQueries({ queryKey: ["github-repos", orgId] });
        }}
      />
    );
  }

  const canSubmit =
    !createMutation.isPending &&
    name.trim().length >= 2 &&
    normalizedSlug.length >= 2 &&
    selectedRepos.length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>Create project</DialogTitle>
            {billing.data && !limitReached ? (
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                {billing.data.planName} · {usedProjects}/
                {maxProjects === null ? "∞" : maxProjects}
              </span>
            ) : null}
          </div>
          <DialogDescription>
            Stepfield connects your repositories to a shared project board.
          </DialogDescription>
        </DialogHeader>

        {limitReached && billing.data ? (
          <div className="mt-4 space-y-4">
            <div className="space-y-3 rounded-xl border border-status-alert/30 bg-accent-soft p-3.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle
                  size={16}
                  weight="Filled"
                  className="mt-0.5 shrink-0 text-accent"
                  aria-hidden
                />
                <div className="min-w-0 flex-1 space-y-1 text-xs/relaxed text-accent-ink">
                  <p className="font-medium">
                    Project limit reached on {billing.data.planName}
                  </p>
                  <p className="text-accent-ink/90">
                    Upgrade to Pro for up to 10 projects or Team for unlimited projects.
                  </p>
                </div>
              </div>
              <QuotaMeter
                compact
                label="Active projects"
                used={usedProjects}
                limit={maxProjects}
              />
            </div>

            <DialogFooter>
              <Button variant="secondary" size="md" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button asChild variant="accent" size="md">
                <WorkspaceLink
                  href={buildWorkspacePath(orgSlug, "billing")}
                  onClick={() => onOpenChange(false)}
                >
                  View plans
                  <ArrowRight size={14} aria-hidden />
                </WorkspaceLink>
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            autoComplete="off"
            onSubmit={handleSubmit}
            className="mt-4 space-y-3.5"
            noValidate
          >
            {/* 1. Project name */}
            <div>
              <Label htmlFor="proj-name" className="mb-1.5">
                Project name
              </Label>
              <InputGroup
                size="md"
                leading={<Folder className="size-3.5" strokeWidth={1.75} aria-hidden />}
              >
                <input
                  id="proj-name"
                  type="text"
                  autoComplete="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  required
                  value={name}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="Enter a project name"
                  className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                />
              </InputGroup>
            </div>

            {/* 2. Slug & Environment */}
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8.75rem]">
              <div>
                <Label htmlFor="proj-slug" className="mb-1.5">
                  Slug
                </Label>
                <Input
                  id="proj-slug"
                  size="md"
                  required
                  value={slug}
                  onChange={(e) => handleSlugChange(e.target.value)}
                  placeholder="my-project"
                  className="font-mono text-xs"
                />
              </div>

              <div>
                <Label htmlFor="proj-env" className="mb-1.5">
                  Environment
                </Label>
                <Select
                  value={environment}
                  onValueChange={(v) => setEnvironment(v as ProjectEnvironment)}
                >
                  <SelectTrigger id="proj-env" size="md">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="production">Production</SelectItem>
                    <SelectItem value="staging">Staging</SelectItem>
                    <SelectItem value="preview">Preview</SelectItem>
                    <SelectItem value="development">Development</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* 2b. Initial telemetry backfill depth */}
            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <Label htmlFor="proj-backfill">History backfill</Label>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  Up to {maxRetentionDays}d retention
                </span>
              </div>
              <div
                id="proj-backfill"
                role="radiogroup"
                aria-label="Initial history backfill range"
                className="grid h-9 grid-cols-4 gap-1 rounded-lg border border-sf-line bg-sf-control p-1"
              >
                {[
                  { days: 1, label: "24h" },
                  { days: 7, label: "7 days" },
                  { days: 14, label: "14 days" },
                  { days: 30, label: "30 days" },
                ].map((opt) => {
                  const locked = maxRetentionDays < opt.days;
                  const active = effectiveBackfillDays === opt.days;
                  return (
                    <button
                      key={opt.days}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={locked}
                      title={locked ? "Available on Pro and Team plans" : undefined}
                      onClick={() => setBackfillDays(opt.days)}
                      className={`inline-flex h-full items-center justify-center rounded-md text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                        active
                          ? "bg-sf-elevated text-foreground shadow-xs"
                          : locked
                            ? "cursor-not-allowed text-muted-foreground/45"
                            : "cursor-pointer text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Alerts pause automatically while initial history syncs.
              </p>
            </div>

            {/* 3. Repositories searchable multi-select Popover combobox + added repo boxes */}
            <div>
              <Label htmlFor="proj-repo-input" className="mb-1.5">
                Repositories
              </Label>

              <Popover open={dropdownOpen} onOpenChange={setDropdownOpen}>
                <PopoverAnchor asChild>
                  <div
                    ref={anchorRef}
                    onClick={() => {
                      setDropdownOpen(true);
                      repoInputRef.current?.focus();
                    }}
                  >
                    <InputGroup
                      size="md"
                      leading={<BrandMark id="github" className="size-3.5" />}
                      trailing={
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={
                            dropdownOpen
                              ? "Close repository menu"
                              : "Open repository menu"
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            setDropdownOpen((prev) => !prev);
                          }}
                          className="flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <ChevronDown
                            className={`size-3.5 transition-transform duration-150 ${
                              dropdownOpen ? "rotate-180" : ""
                            }`}
                            aria-hidden
                          />
                        </button>
                      }
                    >
                      <input
                        ref={repoInputRef}
                        id="proj-repo-input"
                        type="text"
                        autoComplete="off"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        role="combobox"
                        aria-expanded={dropdownOpen}
                        aria-controls="proj-repo-listbox"
                        aria-autocomplete="list"
                        value={repoSearch}
                        onFocus={() => setDropdownOpen(true)}
                        onChange={(e) => {
                          setRepoSearch(e.target.value);
                          if (!dropdownOpen) setDropdownOpen(true);
                        }}
                        onKeyDown={handleRepoInputKeyDown}
                        placeholder="Search your repositories or paste owner/repo"
                        className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                      />
                    </InputGroup>
                  </div>
                </PopoverAnchor>

                <PopoverContent
                  side="bottom"
                  align="start"
                  sideOffset={6}
                  onOpenAutoFocus={(e) => e.preventDefault()}
                  onInteractOutside={(e) => {
                    if (anchorRef.current?.contains(e.target as Node)) {
                      e.preventDefault();
                    }
                  }}
                  className="w-(--radix-popover-trigger-width) overflow-hidden rounded-xl p-0"
                >
                  {/* Section header */}
                  <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      Your repositories
                    </span>
                    {selectedRepos.length > 0 ? (
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {selectedRepos.length} selected
                      </span>
                    ) : null}
                  </div>

                  {/* Multi-select options list */}
                  <div
                    id="proj-repo-listbox"
                    role="listbox"
                    aria-multiselectable="true"
                    className="max-h-68 space-y-0.5 overflow-y-auto px-1.5 pb-1.5"
                  >
                    {reposQuery.isLoading ? (
                      <div className="space-y-1 px-1 py-1">
                        {["w-44", "w-36", "w-48", "w-32"].map((w, i) => (
                          <div key={w} className="flex h-8 items-center gap-2.5 px-2">
                            <Skeleton className="size-4 shrink-0 rounded-full" delayMs={i * 65} />
                            <Skeleton className={`h-3.5 rounded-full ${w}`} delayMs={i * 65 + 30} />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <>
                        {parsedCustomRepo ? (
                          <button
                            ref={(el) => {
                              const k = `custom:${parsedCustomRepo}`;
                              if (el) optionRefs.current.set(k, el);
                              else optionRefs.current.delete(k);
                            }}
                            type="button"
                            onMouseEnter={() => setHighlightedIndex(0)}
                            onClick={() => addCustomRepo(parsedCustomRepo)}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-3 text-left text-xs transition-colors ${
                              highlightedIndex === 0
                                ? "bg-sf-elevated text-foreground"
                                : "text-foreground hover:bg-sf-hover"
                            }`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-2">
                              <Plus className="size-3.5 shrink-0 text-accent" aria-hidden />
                              <span className="truncate font-mono">
                                Add “{parsedCustomRepo}”
                              </span>
                            </span>
                            <span className="shrink-0 font-mono text-xs text-muted-foreground">
                              Enter
                            </span>
                          </button>
                        ) : null}

                        {filteredRepos.length === 0 && !parsedCustomRepo ? (
                          <p className="px-2.5 py-4 text-center text-xs text-muted-foreground">
                            {repoSearch.trim()
                              ? `No repositories match “${repoSearch.trim()}”.`
                              : "No repositories found yet."}
                          </p>
                        ) : (
                          filteredRepos.map((repo, idx) => {
                            const optionIndex = parsedCustomRepo ? idx + 1 : idx;
                            const isSelected = selectedKeys.has(
                              repo.fullName.toLowerCase(),
                            );
                            const isHighlighted = optionIndex === highlightedIndex;
                            return (
                              <button
                                key={repo.id}
                                ref={(el) => {
                                  if (el) optionRefs.current.set(repo.fullName, el);
                                  else optionRefs.current.delete(repo.fullName);
                                }}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onMouseEnter={() => setHighlightedIndex(optionIndex)}
                                onClick={() =>
                                  toggleRepo(
                                    repo.fullName,
                                    repo.name,
                                    repo.defaultBranch,
                                  )
                                }
                                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                                  isHighlighted
                                    ? "bg-sf-elevated text-foreground"
                                    : isSelected
                                      ? "bg-sf-hover/70 text-foreground"
                                      : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                                }`}
                              >
                                <span className="inline-flex min-w-0 items-center gap-2">
                                  <BrandMark
                                    id="github"
                                    className={`size-3.5 shrink-0 ${
                                      isSelected || isHighlighted
                                        ? "text-foreground"
                                        : "text-muted-foreground"
                                    }`}
                                  />
                                  <span className="truncate font-mono text-xs text-foreground">
                                    {repo.fullName}
                                  </span>
                                  {repo.isPrivate ? (
                                    <Lock
                                      className="size-3 shrink-0 text-muted-foreground/80"
                                      aria-hidden
                                    />
                                  ) : null}
                                </span>

                                <span className="flex shrink-0 items-center gap-2">
                                  <span className="font-mono text-xs text-muted-foreground">
                                    {repo.defaultBranch}
                                  </span>
                                  <span
                                    className={`flex size-4 items-center justify-center rounded border transition-colors ${
                                      isSelected
                                        ? "border-foreground bg-foreground text-background"
                                        : "border-sf-line-strong bg-sf-control"
                                    }`}
                                  >
                                    {isSelected ? (
                                      <Check
                                        className="size-2.5"
                                        strokeWidth={2.6}
                                        aria-hidden
                                      />
                                    ) : null}
                                  </span>
                                </span>
                              </button>
                            );
                          })
                        )}
                      </>
                    )}
                  </div>

                  {/* Utility footer: Add on GitHub + Refresh */}
                  <div className="flex items-center justify-between gap-2 border-t border-sf-line bg-sf-inset/50 px-3 py-2 text-xs">
                    <a
                      href="https://github.com/new"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-foreground/90 transition-colors hover:text-foreground"
                    >
                      <Plus className="size-3.5" aria-hidden />
                      <span>Add a repository on GitHub</span>
                      <ExternalLink
                        className="size-3 text-muted-foreground"
                        aria-hidden
                      />
                    </a>
                    <button
                      type="button"
                      disabled={reposQuery.isFetching}
                      onClick={() => void reposQuery.refetch()}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`size-3 ${reposQuery.isFetching ? "animate-spin" : ""}`}
                        aria-hidden
                      />
                      <span>Refresh</span>
                    </button>
                  </div>
                </PopoverContent>
              </Popover>

              {/* Selected repositories shown as crisp boxes directly below */}
              {selectedRepos.length > 0 ? (
                <div className="mt-2 max-h-32 space-y-1.5 overflow-y-auto">
                  {selectedRepos.map((repo, idx) => (
                    <div
                      key={repo.repoFullName}
                      className="flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-2.5 py-1.5 text-xs"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <BrandMark
                          id="github"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                        <span className="truncate font-mono text-foreground">
                          {repo.repoFullName}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-muted-foreground">
                          <GitBranch size={11} aria-hidden />
                          {repo.defaultBranch}
                        </span>
                        {idx === 0 && selectedRepos.length > 1 ? (
                          <Badge variant="neutral" size="sm">
                            Primary
                          </Badge>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeRepo(repo.repoFullName)}
                        aria-label={`Remove ${repo.repoFullName}`}
                        className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs/relaxed text-accent-ink"
              >
                {error}
              </p>
            ) : null}

            <DialogFooter>
              <Button variant="secondary" size="md" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="md" disabled={!canSubmit}>
                {createMutation.isPending ? "Creating…" : "Create project"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
