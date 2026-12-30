import type { Metadata } from "next";
import { LegalDocumentView, type LegalSection } from "@/components/legal-document-view";

export const metadata: Metadata = {
  title: "Refund Policy",
  description:
    "Stepfield's 7-day free trial, 7-day money-back refund policy, how to cancel under 7 days, and refund processing timelines via Dodo Payments.",
};

const REFUND_SECTIONS: readonly LegalSection[] = [
  {
    id: "overview",
    tocLabel: "Overview & Merchant of Record",
    title: "1. Overview & Merchant of Record",
    paragraphs: [
      "This Refund Policy explains how free trials, cancellations, plan changes, and refunds work for Stepfield Pro and Stepfield Team subscriptions purchased through console.stepfield.dev.",
      "All paid subscriptions are processed by Dodo Payments acting as our Merchant of Record. Dodo Payments handles checkout, currency conversion, VAT/GST invoicing, tax credit notes, and refund settlement back to your original payment method.",
    ],
  },
  {
    id: "free-trial",
    tocLabel: "7-day free trial",
    title: "2. 7-day free trial on Pro & Team",
    paragraphs: [
      "Every first-time workspace receives a 7-day free trial when upgrading to either Stepfield Pro or Stepfield Team. During the trial period, all plan quotas, retention windows, and AI production insights are unlocked immediately.",
    ],
    bullets: [
      {
        label: "No charge during the trial",
        text: "You pay $0 when starting a 7-day trial. Your payment method is only charged after day 7 if the subscription remains active.",
      },
      {
        label: "Cancel anytime before day 7",
        text: "Open Billing & Plan inside your workspace and cancel before the trial end date to pay $0 and return cleanly to Starter.",
      },
      {
        label: "One trial per workspace",
        text: "The 7-day trial applies once to first-time paid workspaces. Switching between paid plans or re-subscribing after a prior trial starts billing immediately.",
      },
    ],
  },
  {
    id: "refund-eligibility",
    tocLabel: "7-day refund eligibility",
    title: "3. 7-day refund eligibility",
    paragraphs: [
      "If you are charged for a Stepfield Pro or Team subscription and decide it is not right for your team, you may cancel and request a full refund within 7 calendar days of that payment date.",
    ],
    table: {
      headers: ["Scenario", "Eligible for refund?", "How it is handled"],
      rows: [
        [
          "First paid charge within 7 calendar days",
          "Yes — full refund",
          "Cancel immediately in Console or email billing@stepfield.dev",
        ],
        [
          "Trial canceled before day 7",
          "No charge made",
          "Subscription ends at trial boundary with $0 billed",
        ],
        [
          "Charge older than 7 calendar days",
          "No",
          "Cancel anytime to stop renewal; full paid period remains active",
        ],
        [
          "Mid-cycle downgrade (e.g., Team to Pro)",
          "Scheduled (no refund)",
          "Current limits stay active until the next billing date, then switch automatically",
        ],
        [
          "Disputed chargebacks or policy abuse",
          "No",
          "Handled through standard payment-network dispute review via Dodo Payments",
        ],
      ],
    },
  },
  {
    id: "how-to-request",
    tocLabel: "How to cancel & refund",
    title: "4. How to cancel under 7 days & process a refund",
    paragraphs: [
      "Workspace owners and admins can process a qualifying 7-day refund in less than a minute directly inside the Stepfield Console, or by contacting our billing team.",
    ],
    bullets: [
      {
        label: "Option 1 — Self-serve in the Console (fastest)",
        text: "Go to Billing & Plan → Plan → Cancel subscription, choose “Cancel now & request 7-day full refund”, add an optional reason, and confirm. Stepfield immediately submits the refund to Dodo Payments and cancels your subscription.",
      },
      {
        label: "Option 2 — Email billing support",
        text: "Send an email to billing@stepfield.dev from the workspace owner or admin email with your workspace slug and invoice/payment ID (visible in Billing & Plan → Invoices). We process eligible requests within 1 business day.",
      },
    ],
    note: "Refund submissions trigger an immediate confirmation email from billing@stepfield.dev along with an updated invoice/credit note issued by Dodo Payments.",
  },
  {
    id: "processing-timelines",
    tocLabel: "Processing timelines",
    title: "5. Refund processing & settlement timelines",
    paragraphs: [
      "Once a refund is submitted, Dodo Payments issues it immediately to the original payment method. Final settlement timing depends on your bank or payment rail:",
    ],
    table: {
      headers: ["Payment method", "Typical settlement time", "Notes"],
      rows: [
        [
          "Credit & debit cards (Visa, Mastercard, etc.)",
          "5–10 business days",
          "Refund posts to your card statement with bank reference (ARN/STAN)",
        ],
        [
          "UPI & RuPay (India)",
          "3–7 business days",
          "Refund returns directly to the linked UPI bank account",
        ],
        [
          "Taxes (GST / VAT / Sales Tax)",
          "Included automatically",
          "Dodo Payments issues a matching tax credit note for refunded invoices",
        ],
      ],
    },
  },
  {
    id: "plan-changes-data",
    tocLabel: "Plan changes & your data",
    title: "6. Plan upgrades, downgrades & workspace data",
    paragraphs: [
      "Upgrades (such as Pro to Team or Monthly to Annual) always take you through the visual Dodo Payments checkout screen so you can review exact proration and taxes before confirming—your saved card is never charged silently.",
      "Downgrades (such as Team to Pro or Annual to Monthly) are scheduled for your next billing date so you keep everything you already paid for until the cycle renews. When a workspace is canceled or refunded, it returns immediately to the Starter plan—your projects, read-only connections, and history remain intact.",
    ],
  },
  {
    id: "contact",
    tocLabel: "Billing support & contact",
    title: "7. Billing support & contact",
    paragraphs: [
      "If a refund has not appeared after 10 business days or if you need help locating a payment reference number for your bank, reach out directly and include your workspace slug.",
    ],
    table: {
      headers: ["Topic", "Contact"],
      rows: [
        ["Refunds & invoices", "billing@stepfield.dev"],
        ["Product support", "support@stepfield.dev"],
        ["Security & privacy", "security@stepfield.dev"],
        ["General inquiries", "hello@stepfield.dev"],
      ],
    },
  },
];

export default function RefundPage() {
  return (
    <LegalDocumentView
      breadcrumbLabel="Refund Policy"
      title="Refund Policy"
      coverTitle="Refund Policy"
      lastUpdated="December 30, 2026"
      scopeLabel="stepfield.dev & Console"
      palette="champagne-bronze"
      seed={5.6}
      intro="Every first-time Pro and Team workspace starts with a 7-day free trial, backed by a straightforward 7-day money-back refund policy handled directly through Dodo Payments."
      sections={REFUND_SECTIONS}
      companionHref="/terms"
      companionLabel="Terms of Service"
      companionDescription="Review the rules governing your use of Stepfield, billing plans, and our read-only operational boundaries."
    />
  );
}
