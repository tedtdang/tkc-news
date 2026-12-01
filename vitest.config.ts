import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Edge Functions (Deno) import bằng "npm:..."; khi kiểm thử trên Node thì trỏ về gói npm thường.
    alias: { "npm:fast-xml-parser@5": "fast-xml-parser" },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
