import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import packageJson from "./package.json";

const supabaseUrl = process.env["VITE_SUPABASE_URL"] || "https://jinagoojhznhrnsxexvb.supabase.co";
const supabasePublishableKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || "sb_publishable_DX2Q1mwSfm1V6kVfZl3Lgg_i7GgOlyx";
const turnstileSiteKey = process.env["VITE_TURNSTILE_SITE_KEY"] || "0x4AAAAAAGyByskg8ezU1k2P";
const wranglerConfigPath = process.env["WRANGLER_CONFIG_PATH"] || "../wrangler.toml";

export default defineConfig({
  plugins: [
    cloudflare({
      configPath: wranglerConfigPath,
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
  ],
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(supabaseUrl),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(supabasePublishableKey),
    "import.meta.env.VITE_TURNSTILE_SITE_KEY": JSON.stringify(turnstileSiteKey),
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(packageJson.version),
  },
});
