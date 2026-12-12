import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import packageJson from "./package.json";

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
      server: { entry: "server" },
    }),
    viteReact(),
    tsconfigPaths({ projects: ["./tsconfig.json"] }),
  ],
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(supabaseUrl),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(supabasePublishableKey),
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(packageJson.version),
  },
});