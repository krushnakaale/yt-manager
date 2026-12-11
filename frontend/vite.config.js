import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      name: "yt-manager-development-csp",
      apply: "serve",
      transformIndexHtml(html) {
        return html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
          .replace("connect-src 'self'", "connect-src 'self' ws:");
      },
    },
  ],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": process.env.YTM_DEV_BACKEND || "http://127.0.0.1:8000" },
  },
});
