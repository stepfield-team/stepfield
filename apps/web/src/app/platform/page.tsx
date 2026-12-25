import type { Metadata } from "next";
import { PlatformView } from "@/components/platform-view";

export const metadata: Metadata = {
  title: "Platform",
  description:
    "How Stepfield unifies your Live Infra Board, live redacted log streams, combined and project-wise analytics, and read-only Remote MCP context without migrating infrastructure.",
};

export default function PlatformPage() {
  return <PlatformView />;
}
