import { toast } from "@stepfield/ui";

const ACTION_LINKS = [
  {
    url: "https://vercel.com/account/login-connections",
    title: "GitHub connection required in Vercel",
    label: "Open Vercel",
  },
  {
    url: "https://railway.com/account/tokens",
    title: "Railway workspace authorization needed",
    label: "Railway Tokens",
  },
  {
    url: "https://github.com/settings/installations",
    title: "Grant GitHub App repository access",
    label: "GitHub Apps",
  },
] as const;

export function notifyBoardAction(notice: { kind: "ok" | "error"; text: string }) {
  if (notice.kind === "ok") {
    toast.success(notice.text);
    return;
  }

  for (const link of ACTION_LINKS) {
    if (notice.text.includes(link.url)) {
      const cleanText = notice.text
        .replace(` (${link.url})`, "")
        .replace(` at ${link.url}`, "")
        .replace(link.url, "")
        .trim();
      toast.error(link.title, {
        description: cleanText,
        duration: 9000,
        action: {
          label: link.label,
          onClick: () => {
            window.open(link.url, "_blank", "noopener,noreferrer");
          },
        },
      });
      return;
    }
  }

  if (notice.text.length > 72) {
    toast.error("Deployment action failed", {
      description: notice.text,
    });
    return;
  }

  toast.error(notice.text);
}
