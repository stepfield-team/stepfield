import { StepfieldMark } from "@stepfield/ui/logo";
import { AlertCircle, Check } from "lucide-react";
import { BrandMark, type BrandMarkId } from "./provider-marks";

export type BridgeStatus = "waiting" | "success" | "error";

/**
 * Shared visual header for provider OAuth / token handshakes:
 * subtle concentric rings behind `[Stepfield] --- (status node) --- [Provider]`.
 */
export function ConnectionBridgeGraphic({
  providerId,
  status,
  className = "",
}: {
  providerId: BrandMarkId | null;
  status: BridgeStatus;
  className?: string;
}) {
  const lineColor =
    status === "error"
      ? "border-status-alert/55"
      : status === "success"
        ? "border-status-ok/55"
        : "border-sf-line-strong";

  const nodeStyle =
    status === "error"
      ? "border-status-alert/65 bg-status-alert/12 text-status-alert"
      : status === "success"
        ? "border-status-ok/55 bg-status-ok/12 text-status-ok"
        : "border-sf-line-strong bg-sf-elevated text-foreground";

  return (
    <div
      className={`relative flex h-44 w-full items-center justify-center overflow-hidden bg-sf-inset ${className}`}
      aria-hidden="true"
    >
      {/* Concentric hairline radar rings */}
      <div className="pointer-events-none absolute top-1/2 left-1/2 size-36 -translate-1/2 rounded-full border border-sf-line" />
      <div className="pointer-events-none absolute top-1/2 left-1/2 size-64 -translate-1/2 rounded-full border border-sf-line/70" />
      <div className="pointer-events-none absolute top-1/2 left-1/2 size-96 -translate-1/2 rounded-full border border-sf-line/40" />

      <div className="relative z-10 flex items-center">
        {/* Stepfield mark box */}
        <div className="flex size-13 items-center justify-center rounded-2xl border border-sf-line-strong bg-sf-elevated text-foreground shadow-[0_12px_30px_-14px_rgba(0,0,0,0.6)]">
          <StepfieldMark size={22} />
        </div>

        {/* Left dashed connector */}
        <div className={`w-10 border-t border-dashed ${lineColor}`} />

        {/* Center status node */}
        <div
          className={`flex size-9 items-center justify-center rounded-full border shadow-[0_6px_18px_-8px_rgba(0,0,0,0.5)] ${nodeStyle}`}
        >
          {status === "waiting" ? (
            <span className="sf-spin-ring inline-block size-4 rounded-full border-2 border-sf-line-strong border-t-foreground" />
          ) : status === "success" ? (
            <Check className="size-4" strokeWidth={2.25} />
          ) : (
            <AlertCircle className="size-4" strokeWidth={2.1} />
          )}
        </div>

        {/* Right dashed connector */}
        <div className={`w-10 border-t border-dashed ${lineColor}`} />

        {/* Provider mark box */}
        <div className="flex size-13 items-center justify-center rounded-2xl border border-sf-line-strong bg-sf-elevated text-foreground shadow-[0_12px_30px_-14px_rgba(0,0,0,0.6)]">
          {providerId ? (
            <BrandMark id={providerId} className="size-6 text-foreground" />
          ) : (
            <AlertCircle className="size-5 text-muted-foreground" strokeWidth={1.8} />
          )}
        </div>
      </div>
    </div>
  );
}
