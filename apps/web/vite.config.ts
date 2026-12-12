// =====================================================================
// vite.config.ts — settings for the frontend dev server and build.
// WHY the proxy: in development the web app runs on port 5173 and the API
// on port 3000. The proxy forwards every /api request from 5173 to 3000, so
// the browser thinks both are the same site. That means cookies just work
// and we don't need CORS.
// =====================================================================
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // WHY 127.0.0.1: on some Windows setups "localhost" makes Vite listen
    // only on the IPv6 address (::1), while the browser connects to the
    // IPv4 address (127.0.0.1) and shows "can't reach this page".
    // Listening on 127.0.0.1 works in every browser.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true, // fail loudly if 5173 is busy instead of silently using 5174
    proxy: {
      "/api": "http://127.0.0.1:3000",
      "/health": "http://127.0.0.1:3000",
    },
  },
});
