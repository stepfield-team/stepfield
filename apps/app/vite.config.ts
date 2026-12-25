import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  envDir: "../..",
  oxc: command === "build" ? { jsx: { development: false } } : undefined,
  server: {
    port: 3001,
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    },
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    nitro({
      preset: "node-server",
      routeRules: {
        "/**": {
          headers: {
            "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
          },
        },
      },
    }),
    viteReact(),
  ],
}));
