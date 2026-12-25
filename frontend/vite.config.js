import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Libraries go in their own chunks: they change far less often than the
// app, so browsers keep them cached across deploys.
const VENDOR_CHUNKS = {
  react: ["react", "react-dom", "react-router", "react-router-dom", "scheduler"],
  charts: ["recharts", "d3-", "victory-vendor", "decimal.js-light", "lodash", "react-smooth", "recharts-scale", "eventemitter3", "tiny-invariant", "clsx"],
  dnd: ["@dnd-kit/"],
  realtime: ["socket.io-client", "engine.io-client", "socket.io-parser", "engine.io-parser", "@socket.io/", "debug", "ms", "xmlhttprequest-ssl", "ws"],
  icons: ["lucide-react"],
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const at = id.lastIndexOf("node_modules/");
          if (at === -1) return undefined;
          const pkg = id.slice(at + "node_modules/".length);
          for (const [chunk, prefixes] of Object.entries(VENDOR_CHUNKS)) {
            if (prefixes.some((p) => (p.endsWith("/") || p.endsWith("-") ? pkg.startsWith(p) : pkg === p || pkg.startsWith(`${p}/`)))) return `vendor-${chunk}`;
          }
          return "vendor";
        },
      },
    },
  },
});
