import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import pkg from "./package.json" with { type: "json" };
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
// Two apps, two builds: `vite build` → dist/ (Prism, index.html) and `vite build --mode slides` →
// dist-slides/ (Prism Slides, slides.html). SLIDES (src/lib/variant.ts) is fixed per build, so each
// build drops the other app's screens.
export default defineConfig(({ command, mode }) => {
  const slides = mode === "slides";
  return {
  plugins: [react(), tailwindcss()],
  build: {
    outDir: slides ? "dist-slides" : "dist",
    rollupOptions: {
      input: slides ? { slides: "slides.html" } : { main: "index.html" },
      output: {
        // the libraries every screen needs, in their own files (each stays under vite's 500 kB warning)
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/].*[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "motion", test: /node_modules[\\/].*[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
          ],
        },
      },
    },
  },
  define: {
    // shown in the account sheet; bump-version keeps it the same as the app's own version
    __APP_VERSION__: JSON.stringify(pkg.version),
    // src/lib/variant.ts's SLIDES: a plain true/false in a build (so the bundler can drop the other app's
    // code), slides.html's inline flag on the dev server (it serves both pages at once)
    __PRISM_SLIDES__: command === "serve" ? "(globalThis.__PRISM_SLIDES__ === true)" : JSON.stringify(slides),
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    // browser preview of remote mode: forward /api to Prism's remote server
    proxy: { "/api": { target: "http://127.0.0.1:7655", ws: true } },
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  };
});
