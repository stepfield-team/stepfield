import type { ProviderId } from "@stepfield/contracts";
import { StepfieldMark } from "@stepfield/ui/logo";
import { Check, GitBranch, Layers } from "lucide-react";
import { OrganicMist, type MistPalette } from "./organic-mist";
import { BrandMark, type BrandMarkId } from "./provider-marks";

export type OnboardingStep = 1 | 2 | 3;

export interface ConnectedProviderPreview {
  provider: ProviderId;
  displayName: string;
}

const STEP_STAGE_META: Record<
  OnboardingStep,
  {
    palette: MistPalette;
    railProgress: number;
    caption: string;
  }
> = {
  1: {
    palette: "titanium",
    railProgress: 0.18,
    caption: "Strictly read-only across your existing clouds. Zero env secrets.",
  },
  2: {
    palette: "cobalt-steel",
    railProgress: 0.54,
    caption: "Link GitHub and your hosts to map live releases automatically.",
  },
  3: {
    palette: "steel-teal",
    railProgress: 0.9,
    caption: "Your Infra Board, logs, and AI diagnostics start syncing right away.",
  },
};

const MILESTONES: ReadonlyArray<{ step: OnboardingStep; label: string; left: string }> = [
  { step: 1, label: "Workspace", left: "18%" },
  { step: 2, label: "Connect", left: "54%" },
  { step: 3, label: "Project", left: "90%" },
];

export function OnboardingStagePanel({
  step,
  workspaceName,
  workspaceSlug,
  connectedProviders,
  projectName,
  selectedRepo,
  backfillDays,
}: {
  step: OnboardingStep;
  workspaceName: string;
  workspaceSlug: string;
  connectedProviders: readonly ConnectedProviderPreview[];
  projectName: string;
  selectedRepo: string | null;
  backfillDays: number;
}) {
  const meta = STEP_STAGE_META[step];
  const displayOrgName = workspaceName.trim() || "Acme Production";
  const displayOrgSlug = workspaceSlug.trim() || "acme-prod";
  const displayProjectName = projectName.trim() || "Production App";
  const githubConnected = connectedProviders.some((c) => c.provider === "github");
  const extraHosts = connectedProviders.filter((c) => c.provider !== "github");

  return (
    <div className="hidden p-3.5 lg:flex lg:h-dvh xl:p-4">
      <div className="relative isolate flex flex-1 flex-col items-center justify-center overflow-hidden rounded-[28px] border border-white/14 px-8 py-10 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_24px_60px_-24px_rgba(0,0,0,0.75)] xl:rounded-4xl xl:px-12">
        <OrganicMist palette={meta.palette} metallic grain={0.068} seed={2.15} />

        {/* Razor-thin top specular rim highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-0 z-10 h-px bg-linear-to-r from-transparent via-white/45 to-transparent"
        />

        {/* Single centered machined platinum stage card */}
        <div className="relative z-10 w-full max-w-116 pb-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-6 bottom-0 rounded-2xl border border-white/18 bg-white/12 backdrop-blur-md"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-3 top-3 bottom-3 rounded-2xl border border-white/32 bg-white/28 backdrop-blur-md"
          />

          {step === 1 ? (
            <div
              key="stage-1"
              className="sf-scene-in relative flex items-center gap-4 rounded-2xl border border-white/80 bg-[#eef0f3] bg-linear-to-b from-[#f8f9fb] via-[#eff1f4] to-[#e4e7ec] px-5 py-5 text-[#0c0d0f] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_26px_64px_-18px_rgba(0,0,0,0.72)]"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-black/8 bg-linear-to-b from-[#ffffff] to-[#dfe3e8] text-[#14161a] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                <StepfieldMark size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] leading-snug font-semibold tracking-[-0.02em] text-[#0c0d0f]">
                  {displayOrgName}
                </p>
                <p className="mt-0.5 truncate font-mono text-xs text-[#4d525b]">
                  console.stepfield.dev/{displayOrgSlug}
                </p>
              </div>
            </div>
          ) : step === 2 ? (
            <div
              key="stage-2"
              className="sf-scene-in relative rounded-2xl border border-white/80 bg-[#eef0f3] bg-linear-to-b from-[#f8f9fb] via-[#eff1f4] to-[#e4e7ec] px-5 py-5 text-[#0c0d0f] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_26px_64px_-18px_rgba(0,0,0,0.72)]"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex size-10 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                      githubConnected
                        ? "border-black/10 bg-[#0f1115] text-white"
                        : "border-black/10 bg-white text-[#14161a]"
                    }`}
                  >
                    <BrandMark id="github" className="size-4.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold tracking-[-0.015em] text-[#0c0d0f]">
                      GitHub
                    </p>
                    <p className="truncate text-xs text-[#4d525b]">
                      {githubConnected ? "Connected read-only" : "Waiting to link"}
                    </p>
                  </div>
                </div>

                <svg
                  viewBox="0 0 48 12"
                  className={`h-3 w-11 shrink-0 ${
                    githubConnected ? "text-emerald-600" : "text-[#9aa1ad]"
                  }`}
                  aria-hidden="true"
                >
                  <path
                    d="M2 6H46"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeDasharray="3 4"
                    strokeLinecap="round"
                    className="sf-dot-edge-flow"
                  />
                </svg>

                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-black/10 bg-[#0f1115] text-white">
                  <StepfieldMark size={18} />
                </span>
              </div>

              {extraHosts.length > 0 ? (
                <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-black/8 pt-3.5 text-xs font-medium text-[#22262e]">
                  {extraHosts.slice(0, 4).map((conn) => (
                    <span
                      key={`${conn.provider}-${conn.displayName}`}
                      className="inline-flex items-center gap-1.5"
                    >
                      <BrandMark id={conn.provider as BrandMarkId} className="size-3.5" />
                      <Check className="size-3 text-emerald-600" strokeWidth={2.5} aria-hidden />
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div
              key="stage-3"
              className="sf-scene-in relative flex items-center gap-4 rounded-2xl border border-white/80 bg-[#eef0f3] bg-linear-to-b from-[#f8f9fb] via-[#eff1f4] to-[#e4e7ec] px-5 py-5 text-[#0c0d0f] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_26px_64px_-18px_rgba(0,0,0,0.72)]"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-black/8 bg-linear-to-b from-[#ffffff] to-[#dfe3e8] text-[#14161a] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                {selectedRepo ? (
                  <GitBranch className="size-4.5" strokeWidth={1.75} aria-hidden />
                ) : (
                  <Layers className="size-4.5" strokeWidth={1.75} aria-hidden />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] leading-snug font-semibold tracking-[-0.02em] text-[#0c0d0f]">
                  {displayProjectName}
                </p>
                <p className="mt-0.5 truncate font-mono text-xs text-[#4d525b]">
                  {selectedRepo ?? `${displayOrgSlug} · ${backfillDays === 1 ? "24h" : `${backfillDays}d`} backfill`}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Hairline milestone rail matching AuthShowcasePanel */}
        <div aria-hidden="true" className="relative z-10 mt-8 w-full max-w-116">
          <div className="relative h-px w-full bg-white/25">
            <div
              style={{ width: `${meta.railProgress * 100}%` }}
              className="ease-sf absolute inset-y-0 left-0 bg-white/90 transition-[width] duration-700"
            />
            {MILESTONES.map((pt) => {
              const lit = step >= pt.step;
              return (
                <span
                  key={pt.label}
                  style={{ left: pt.left }}
                  className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
                >
                  <span
                    className={`size-2 rounded-full transition-[background-color,box-shadow] duration-300 ${
                      lit
                        ? "bg-white shadow-[0_0_10px_rgba(255,255,255,0.85)]"
                        : "bg-white/40"
                    }`}
                  />
                </span>
              );
            })}
          </div>

          <div className="relative mt-3.5 h-6 w-full">
            {MILESTONES.map((pt) => {
              const lit = step >= pt.step;
              return (
                <span
                  key={pt.label}
                  style={{ left: pt.left }}
                  className={`absolute top-0 -translate-x-1/2 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap backdrop-blur-sm transition-colors duration-300 ${
                    lit
                      ? "bg-black/68 text-white"
                      : "bg-black/42 text-white/75"
                  }`}
                >
                  {pt.label}
                </span>
              );
            })}
          </div>
        </div>

        {/* Single calm line caption */}
        <p className="relative z-10 mt-7 max-w-108 rounded-full bg-black/42 px-5 py-2 text-center text-[13px] font-medium text-white backdrop-blur-sm">
          {meta.caption}
        </p>
      </div>
    </div>
  );
}
