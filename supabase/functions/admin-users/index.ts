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
    default:
      return json({ error: "Thao tác không hợp lệ" }, 400);
  }
});
