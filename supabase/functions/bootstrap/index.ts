// Tạo tài khoản quản trị viên đầu tiên.
// Chỉ hoạt động khi chưa có tài khoản nào; sau đó luôn từ chối.
import { adminClient, corsHeaders, json } from "../_shared/http.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const admin = adminClient();
  const { count, error } = await admin.from("profiles").select("id", { count: "exact", head: true });
  if (error) return json({ error: error.message }, 500);
  const needsSetup = (count ?? 0) === 0;

  if (req.method === "GET") return json({ needsSetup });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!needsSetup) return json({ error: "Đã có quản trị viên. Hãy đăng nhập." }, 403);

  const body = await req.json().catch(() => ({}));
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Email không hợp lệ" }, 400);
  if (password.length < 8) return json({ error: "Mật khẩu cần ít nhất 8 ký tự" }, 400);

  const { error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createError) return json({ error: createError.message }, 400);
  return json({ ok: true });
});
