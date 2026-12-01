import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" để chạy được ở bất kỳ đường dẫn nào (GitHub Pages, Cloudflare Pages…).
export default defineConfig({
  base: "./",
  plugins: [react()],
});
