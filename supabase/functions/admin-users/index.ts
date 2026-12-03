// Quản lý người dùng – chỉ quản trị viên được gọi.
// Không gửi email mời (gói email mặc định của Supabase chỉ gửi được cho thành viên dự án),
// mà tạo tài khoản với mật khẩu tạm để quản trị viên gửi cho đồng nghiệp.
import { adminClient, callerUser, corsHeaders, json } from "../_shared/http.ts";

function tempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();
  const me = await callerUser(req, admin);
  if (!me) return json({ error: "Chưa đăng nhập" }, 401);
  const { data: profile } = await admin.from("profiles").select("is_admin").eq("id", me.id).single();
  if (!profile?.is_admin) return json({ error: "Chỉ quản trị viên được làm việc này" }, 403);

  const body = await req.json().catch(() => ({}));

  switch (body.action) {
    case "list": {
      const { data, error } = await admin.auth.admin.listUsers({ perPage: 200 });
      if (error) return json({ error: error.message }, 500);
      const { data: profiles } = await admin.from("profiles").select("id,is_admin");
      const adminIds = new Set((profiles ?? []).filter((p) => p.is_admin).map((p) => p.id));
      return json({
        users: data.users
          .map((u) => ({
            id: u.id,
            email: u.email,
            is_admin: adminIds.has(u.id),
            created_at: u.created_at,
            last_sign_in_at: u.last_sign_in_at ?? null,
          }))
          .sort((a, b) => a.created_at.localeCompare(b.created_at)),
      });
    }
    case "create": {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Email không hợp lệ" }, 400);
      const password = tempPassword();
      const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) {
        const exists = /already|registered|exists/i.test(error.message);
        return json({ error: exists ? "Email này đã có tài khoản" : error.message }, 400);
      }
      return json({ email, password });
    }
    case "reset": {
      const id = String(body.user_id ?? "");
      const password = tempPassword();
      const { data, error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ email: data.user.email, password });
    }
    case "delete": {
      const id = String(body.user_id ?? "");
      if (id === me.id) return json({ error: "Không thể tự xóa tài khoản của mình" }, 400);
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }
    case "shared_set": {
      // Bật/tắt cho các tài khoản khác dùng key AI của quản trị viên (một hãng do quản trị viên chọn).
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      const PROVIDERS = ["anthropic", "google", "deepseek", "openrouter"];
      const { data: cur } = await admin.from("app_settings").select("shared_provider").eq("id", 1).maybeSingle();
      const provider = PROVIDERS.includes(body.provider) ? body.provider : (cur?.shared_provider ?? "deepseek");
      if (PROVIDERS.includes(body.provider)) patch.shared_provider = provider;
      if (body.enabled === true || (body.enabled === undefined && PROVIDERS.includes(body.provider))) {
        const { data: k } = await admin.from("ai_keys").select("provider").eq("user_id", me.id).eq("provider", provider).maybeSingle();
        if (!k) return json({ error: "Bạn chưa cài API key cho hãng này. Vào Xử lý AI → API key để cài trước." }, 400);
      }
      if (typeof body.enabled === "boolean") patch.shared_owner = body.enabled ? me.id : null;
      if (typeof body.model === "string" && body.model.trim()) patch.shared_model = body.model.trim().slice(0, 200);
      if (body.monthly_runs === null || (Number.isInteger(body.monthly_runs) && body.monthly_runs >= 0)) patch.shared_monthly_runs = body.monthly_runs;
      const { error } = await admin.from("app_settings").upsert({ id: 1, ...patch });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }
    case "shared_usage": {
      // Số lần mỗi tài khoản đã chạy bằng key chung trong tháng này.
      const since = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
      const { data, error } = await admin.from("ai_results").select("user_id").eq("key_source", "shared").eq("status", "done").gte("created_at", since);
      if (error) return json({ error: error.message }, 400);
      const counts: Record<string, number> = {};
      for (const r of data ?? []) counts[r.user_id] = (counts[r.user_id] ?? 0) + 1;
      return json({ counts });
    }
    default:
      return json({ error: "Thao tác không hợp lệ" }, 400);
  }
});
