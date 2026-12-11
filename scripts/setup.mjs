#!/usr/bin/env node
// Cài đặt / cập nhật phần máy chủ trên Supabase:
//   1. Chạy các file SQL trong supabase/migrations (mỗi file chỉ chạy một lần)
//   2. Tạo secret cho lịch quét tự động (Vault + Edge Function)
//   3. Tắt tự đăng ký (chỉ người được mời mới có tài khoản)
//   4. Triển khai Edge Functions (scan, bootstrap, admin-users)
//   5. Ghi địa chỉ và khóa công khai vào .env.production cho bản web
//
// Cách chạy:  SUPABASE_ACCESS_TOKEN=sbp_xxx node scripts/setup.mjs [project-ref] [--site-url=https://...]
// Access token tạo ở https://supabase.com/dashboard/account/tokens
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://api.supabase.com/v1";
const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) {
  console.error("Thiếu SUPABASE_ACCESS_TOKEN. Tạo token ở https://supabase.com/dashboard/account/tokens");
  process.exit(1);
}
const args = process.argv.slice(2);
const siteUrl = args.find((a) => a.startsWith("--site-url="))?.split("=")[1];
let ref = args.find((a) => !a.startsWith("--"));

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} → ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

const sql = (query) => api(`/projects/${ref}/database/query`, { method: "POST", body: JSON.stringify({ query }) });
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

// 0. Chọn project
const projects = await api("/projects");
if (!ref) {
  if (projects.length !== 1) {
    console.error("Có nhiều project, hãy ghi rõ project-ref:\n" + projects.map((p) => `  ${p.id}  ${p.name}`).join("\n"));
    process.exit(1);
  }
  ref = projects[0].id;
}
const project = projects.find((p) => p.id === ref);
if (!project) throw new Error(`Không thấy project ${ref}`);
console.log(`Project: ${project.name} (${ref}), trạng thái ${project.status}`);
const projectUrl = `https://${ref}.supabase.co`;
let cronSecret;

// 1. SQL migrations
await sql(`create schema if not exists tkc_private;
  create table if not exists tkc_private.migrations (name text primary key, applied_at timestamptz not null default now());
  revoke all on schema tkc_private from public, anon, authenticated;`);
const applied = new Set((await sql("select name from tkc_private.migrations")).map((r) => r.name));
const dir = join(root, "supabase", "migrations");
for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
  if (applied.has(file)) continue;
  if (file.includes("_cron")) {
    // Lịch quét cần secret trong Vault: tạo trước khi chạy file này.
    await ensureVaultSecrets();
  }
  console.log(`  chạy ${file}`);
  await sql(`begin;\n${readFileSync(join(dir, file), "utf8")}\ninsert into tkc_private.migrations(name) values (${lit(file)});\ncommit;`);
}
console.log("✓ Cơ sở dữ liệu đã cập nhật");

async function ensureVaultSecrets() {
  if (cronSecret) return;
  const existing = await sql("select name from vault.secrets where name in ('project_url','cron_secret')");
  const have = new Set(existing.map((r) => r.name));
  if (!have.has("project_url")) await sql(`select vault.create_secret(${lit(projectUrl)}, 'project_url')`);
  if (have.has("cron_secret")) {
    cronSecret = (await sql("select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'"))[0].decrypted_secret;
  } else {
    cronSecret = randomBytes(24).toString("hex");
    await sql(`select vault.create_secret(${lit(cronSecret)}, 'cron_secret')`);
  }
}

// 2. Secret cho Edge Function "scan"
await ensureVaultSecrets();
await api(`/projects/${ref}/secrets`, { method: "POST", body: JSON.stringify([{ name: "CRON_SECRET", value: cronSecret }]) });
console.log("✓ Secret cho lịch quét tự động");

// 3. Đăng nhập: tắt tự đăng ký
const authPatch = { disable_signup: true, mailer_autoconfirm: false };
if (siteUrl) Object.assign(authPatch, { site_url: siteUrl, uri_allow_list: siteUrl });
await api(`/projects/${ref}/config/auth`, { method: "PATCH", body: JSON.stringify(authPatch) });
console.log("✓ Tắt tự đăng ký");

// 4. Edge Functions
for (const fn of ["scan", "bootstrap", "admin-users", "ai", "youtube"]) {
  execFileSync("npx", ["supabase", "functions", "deploy", fn, "--project-ref", ref, "--use-api", "--yes"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, SUPABASE_ACCESS_TOKEN: token },
  });
}
console.log("✓ Edge Functions");

// 5. Khóa công khai cho bản web
const keys = await api(`/projects/${ref}/api-keys`);
const pub = keys.find((k) => k.type === "publishable") ?? keys.find((k) => k.name === "anon");
if (!pub?.api_key) throw new Error("Không lấy được khóa công khai (publishable/anon)");
writeFileSync(
  join(root, ".env.production"),
  `# Tạo bởi scripts/setup.mjs. Hai giá trị này được phép công khai.\nVITE_SUPABASE_URL=${projectUrl}\nVITE_SUPABASE_ANON_KEY=${pub.api_key}\n`,
);
console.log("✓ Đã ghi .env.production");
console.log("\nXong. Mở app, tạo tài khoản quản trị viên đầu tiên.");
