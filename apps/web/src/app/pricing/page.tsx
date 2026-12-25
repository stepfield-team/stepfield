import type { Metadata } from "next";
import { PricingView } from "@/components/pricing-view";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Transparent pricing for Stepfield—start free with strictly read-only scopes and scale to unified multi-cloud analytics, AI production insights, and isolated team workspaces.",
};

export default function PricingPage() {
  return <PricingView />;
}
