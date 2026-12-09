// The Lovable TanStack helper configures React, TanStack Start, Tailwind and Nitro for Cloudflare.
// Public Supabase settings are embedded at build time; the publishable key is designed for browser use.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const supabaseUrl = "https://jinagoojhznhrnsxexvb.supabase.co";
const supabasePublishableKey = "sb_publishable_DX2Q1mwSfm1V6kVfZl3Lgg_i7GgOlyx";

export default defineConfig({
  vite: {
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(supabaseUrl),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(supabasePublishableKey),
    },
  },
  tanstackStart: {
    server: { entry: "server" },
  },
});
