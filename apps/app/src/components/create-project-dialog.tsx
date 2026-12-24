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
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import AlertCircle from "reicon-react/icons/AlertCircle";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Check from "reicon-react/icons/Check";
import FolderAdd from "reicon-react/icons/FolderAdd";
import Globe from "reicon-react/icons/Globe";
import Lock from "reicon-react/icons/Lock";
import Search from "reicon-react/icons/Search";
import { ApiClientError, api } from "~/lib/api";
import { buildWorkspacePath, toWorkspaceSlug } from "~/lib/workspace-routes";
import { ConnectProviderDialog } from "./connect-provider-dialog";
import { QuotaMeter } from "./quota-meter";

type ProjectEnvironment = "production" | "staging" | "preview" | "development";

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
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [environment, setEnvironment] = useState<ProjectEnvironment>("production");
  const [description, setDescription] = useState("");
  const [repoFullName, setRepoFullName] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [repoSearch, setRepoSearch] = useState("");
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

  const selectedRepoParts = useMemo(() => {
    const trimmed = repoFullName.trim();
    const parts = trimmed.split("/");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    return { owner: parts[0], repo: parts[1] };
  }, [repoFullName]);

  const detectQuery = useQuery({
    queryKey: ["github-detect", orgId, repoFullName, defaultBranch],
    queryFn: () =>
      api.detectGitHubRepoStack(
        selectedRepoParts!.owner,
        selectedRepoParts!.repo,
        defaultBranch,
        orgId,
      ),
    enabled: open && Boolean(orgId) && hasGitHub && Boolean(selectedRepoParts),
    retry: false,
  });

  useEffect(() => {
    if (!open) {
      setJustConnectedGitHub(false);
      setRepoSearch("");
      setError("");
    }
  }, [open]);

  const normalizedSlug = useMemo(() => toWorkspaceSlug(slug), [slug]);
  const usedProjects = billing.data?.usage.projects.used ?? 0;
  const maxProjects = billing.data?.usage.projects.limit ?? null;
  const limitReached = maxProjects !== null && usedProjects >= maxProjects;

  const filteredRepos = useMemo(() => {
    const items = reposQuery.data?.items ?? [];
    const q = repoSearch.trim().toLowerCase();
    if (!q) return items.slice(0, 8);
    return items
      .filter(
        (r) =>
          r.fullName.toLowerCase().includes(q) ||
          (r.description ?? "").toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [reposQuery.data?.items, repoSearch]);

  const createMutation = useMutation({
    mutationFn: () =>
      api.createProject(
        {
          name: name.trim(),
          slug: normalizedSlug,
          environment,
          description: description.trim() || null,
          repoFullName: repoFullName.trim(),
          defaultBranch: defaultBranch.trim() || "main",
        },
        orgId,
      ),
    onSuccess: (created) => {
      setName("");
      setSlug("");
      setSlugTouched(false);
      setEnvironment("production");
      setDescription("");
      setRepoFullName("");
      setDefaultBranch("main");
      setRepoSearch("");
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

  function selectRepo(fullName: string, repoName: string, branch: string) {
    setRepoFullName(fullName);
    setDefaultBranch(branch || "main");
    if (!name.trim()) {
      const pretty = repoName
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
      setName(pretty);
    }
    if (!slugTouched) {
      setSlug(toWorkspaceSlug(repoName));
    }
    if (error) setError("");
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

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (limitReached) return;
    if (!selectedRepoParts) {
      setError("Select a GitHub repository (owner/repo) to create this project.");
      return;
    }
    if (name.trim().length < 2) {
      setError("Enter a project name of at least 2 characters.");
      return;
    }
    if (normalizedSlug.length < 2) {
      setError("Enter a valid slug of at least 2 characters.");
      return;
    }
    createMutation.mutate();
  }

  // Hard gate: while GitHub is not connected, render Screenshot 1 -> Screenshot 2 modal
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
        gateDescription="A project groups the services, deployments, and logs for one product. Stepfield reads your repositories through GitHub."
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="mb-1.5 flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
              <FolderAdd size={17} weight="Outline" aria-hidden />
            </span>
            {billing.data ? (
              <Badge variant={limitReached ? "alert" : "neutral"} size="sm">
                {billing.data.planName} · {usedProjects}/
                {maxProjects === null ? "∞" : maxProjects} projects
              </Badge>
            ) : null}
          </div>
          <DialogTitle>Create project</DialogTitle>
          <DialogDescription>
            Pick a GitHub repository to auto-detect your stack and link deployments.
          </DialogDescription>
        </DialogHeader>

        {billing.data ? (
          <div className="mt-3.5 rounded-xl border border-sf-line bg-sf-inset p-3">
            <QuotaMeter
              compact
              label="Active projects"
              used={usedProjects}
              limit={maxProjects}
            />
          </div>
        ) : null}

        {limitReached && billing.data ? (
          <div className="mt-3.5 space-y-3 rounded-xl border border-status-alert/30 bg-accent-soft p-3.5">
            <div className="flex items-start gap-2.5">
              <AlertCircle
                size={17}
                weight="Filled"
                className="mt-0.5 shrink-0 text-accent"
                aria-hidden
              />
              <div className="text-xs/relaxed text-accent-ink">
                <p className="font-medium">Project limit reached on {billing.data.planName}</p>
                <p className="mt-1 text-accent-ink/90">
                  {billing.data.planName} includes up to {maxProjects} active projects per
                  organization. Upgrade to Pro for up to 10 projects or Team for unlimited
                  projects.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button asChild variant="accent" size="sm">
                <a
                  href={buildWorkspacePath(orgSlug, "billing")}
                  onClick={() => onOpenChange(false)}
                >
                  View plans
                  <ArrowRight size={14} aria-hidden />
                </a>
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
            {/* Required GitHub Repository Picker */}
            <div>
              <Label htmlFor="proj-repo" className="mb-1.5">
                GitHub repository{" "}
                <span className="text-accent" aria-hidden="true">
                  *
                </span>
              </Label>

              {reposQuery.data && reposQuery.data.items.length > 0 ? (
                <div className="space-y-2">
                  <InputGroup
                    size="sm"
                    leading={<Search size={14} className="text-muted-foreground" aria-hidden />}
                  >
                    <input
                      id="proj-repo"
                      type="text"
                      value={repoSearch}
                      onChange={(e) => setRepoSearch(e.target.value)}
                      placeholder="Filter connected repositories…"
                      className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
                    />
                  </InputGroup>

                  <div className="max-h-36 divide-y divide-sf-line overflow-y-auto rounded-xl border border-sf-line bg-sf-inset">
                    {filteredRepos.length === 0 ? (
                      <p className="px-3 py-2.5 text-xs text-muted-foreground">
                        No repositories match “{repoSearch}”.
                      </p>
                    ) : (
                      filteredRepos.map((repo) => {
                        const selected = repoFullName === repo.fullName;
                        return (
                          <button
                            key={repo.id}
                            type="button"
                            onClick={() =>
                              selectRepo(repo.fullName, repo.name, repo.defaultBranch)
                            }
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                              selected
                                ? "bg-sf-elevated font-medium text-foreground"
                                : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                            }`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-2">
                              <GitBranch size={13} className="shrink-0" aria-hidden />
                              <span className="truncate font-mono">{repo.fullName}</span>
                              {repo.isPrivate ? (
                                <Lock size={12} className="shrink-0 opacity-70" aria-hidden />
                              ) : null}
                            </span>
                            {selected ? (
                              <Check size={14} className="shrink-0 text-status-ok" aria-hidden />
                            ) : (
                              <span className="shrink-0 font-mono text-xs opacity-70">
                                {repo.defaultBranch}
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6.5rem]">
                  <InputGroup
                    leading={<GitBranch size={15} className="text-muted-foreground" aria-hidden />}
                  >
                    <input
                      id="proj-repo"
                      type="text"
                      required
                      value={repoFullName}
                      onChange={(e) => {
                        setRepoFullName(e.target.value);
                        if (error) setError("");
                      }}
                      placeholder="owner/repo"
                      className="h-full min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground/65 focus:outline-none"
                    />
                  </InputGroup>
                  <Input
                    aria-label="Default branch"
                    value={defaultBranch}
                    onChange={(e) => setDefaultBranch(e.target.value)}
                    placeholder="main"
                    className="font-mono text-xs"
                  />
                </div>
              )}

              {detectQuery.data && detectQuery.data.detectedProviders.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Detected:</span>
                  {detectQuery.data.detectedProviders.map((item) => (
                    <Badge key={item.providerId} variant="neutral" size="sm">
                      {item.label}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>

            <div>
              <Label htmlFor="proj-name" className="mb-1.5">
                Project name
              </Label>
              <Input
                id="proj-name"
                required
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="Storefront Web"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9.5rem]">
              <div>
                <Label htmlFor="proj-slug" className="mb-1.5">
                  Slug
                </Label>
                <InputGroup
                  leading={<Globe size={15} className="text-muted-foreground" aria-hidden />}
                >
                  <input
                    id="proj-slug"
                    type="text"
                    required
                    value={slug}
                    onChange={(e) => handleSlugChange(e.target.value)}
                    placeholder="storefront-web"
                    className="h-full min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground/65 focus:outline-none"
                  />
                </InputGroup>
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

            <div>
              <Label htmlFor="proj-desc" className="mb-1.5">
                Description{" "}
                <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="proj-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Customer checkout and marketing storefront"
              />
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
              <Button type="submit" size="md" disabled={createMutation.isPending}>
                {createMutation.isPending ? "Creating…" : "Create project"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
