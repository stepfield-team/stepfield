import { ClosingCtaSection } from "@/components/closing-cta-section";
import { DeployProfilesSection } from "@/components/deploy-profiles-section";
import { FaqSection } from "@/components/faq-section";
import { HeroSection } from "@/components/hero-section";
import { OnboardingStepsSection } from "@/components/onboarding-steps-section";
import { OperatingModelSection } from "@/components/operating-model-section";
import { PipelineSection } from "@/components/pipeline-section";
import { PlatformHubSection } from "@/components/platform-hub-section";
import { StackHubSection } from "@/components/stack-hub-section";
import { StatementSection } from "@/components/statement-section";

export default function HomePage() {
  return (
    <>
      <HeroSection />
      <StatementSection />
      <OperatingModelSection />
      <PlatformHubSection />
      <StackHubSection />
      <PipelineSection />
      <DeployProfilesSection />
      <OnboardingStepsSection />
      <FaqSection />
      <ClosingCtaSection />
    </>
  );
}
