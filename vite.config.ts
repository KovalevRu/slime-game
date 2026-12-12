import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  // GitHub Pages serves this project from /slime-game/, while local dev uses /.
  base: command === "build" ? "/slime-game/" : "/",
  // Use IPv4 explicitly so localhost resolving to ::1 does not point elsewhere.
  server: { host: "127.0.0.1" },
}));
