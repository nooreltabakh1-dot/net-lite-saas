import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import packageJson from "./package.json";

const buildId = Date.now().toString(36);

const stampServiceWorker = {
  name: "stamp-service-worker-build-id",
  apply: "build" as const,
  writeBundle(outputOptions: { dir?: string }) {
    if (!outputOptions.dir) return;
    const serviceWorkerPath = resolve(outputOptions.dir, "sw.js");
    if (!existsSync(serviceWorkerPath)) return;

    const serviceWorker = readFileSync(serviceWorkerPath, "utf8");
    if (serviceWorker.includes("__BUILD_ID__")) {
      writeFileSync(serviceWorkerPath, serviceWorker.replaceAll("__BUILD_ID__", buildId));
    }
  },
};

const supabaseUrl = "https://jinagoojhznhrnsxexvb.supabase.co";
const supabasePublishableKey = "sb_publishable_DX2Q1mwSfm1V6kVfZl3Lgg_i7GgOlyx";

export default defineConfig({
  plugins: [
    cloudflare({
      configPath: "../wrangler.toml",
      viteEnvironment: { name: "ssr" },
    }),
    tailwindcss(),
    tanstackStart({
      // Split route UI into on-demand chunks so the first visit downloads
      // only the active route instead of every merchant/platform page.
      router: { autoCodeSplitting: true },
      server: { entry: "server" },
    }),
    viteReact(),
    tsconfigPaths({ projects: ["./tsconfig.json"] }),
    stampServiceWorker,
  ],
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(supabaseUrl),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(supabasePublishableKey),
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(packageJson.version),
  },
});
