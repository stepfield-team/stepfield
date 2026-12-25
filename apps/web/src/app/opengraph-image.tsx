import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          background: "#0a0a09",
          color: "#f6f5f2",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <svg width="42" height="42" viewBox="0 0 36 36" fill="none">
            <path d="M0 0H36V12H22V16H10V20H0V0Z" fill="#f6f5f2" />
            <path d="M36 36H0V24H14V20H26V16H36V36Z" fill="#f6f5f2" />
          </svg>
          <span style={{ fontSize: 32, fontWeight: 700, letterSpacing: -1 }}>
            Stepfield
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            style={{
              fontSize: 64,
              lineHeight: 1.06,
              fontWeight: 600,
              letterSpacing: -2,
              maxWidth: 920,
            }}
          >
            Follow the release.
          </div>
          <div style={{ fontSize: 28, color: "#a4a29c", maxWidth: 820 }}>
            Read-only production intelligence &amp; unified analytics over your existing stack.
          </div>
        </div>

        <div style={{ fontSize: 22, color: "#ff7d42" }}>stepfield.dev</div>
      </div>
    ),
    size,
  );
}
