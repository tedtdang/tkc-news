// Phần AI của từng người dùng:
//   set_key     – lưu API key của một hãng (kiểm tra trước, cất trong Vault), trả về danh sách mô hình
//   delete_key  – xóa API key của một hãng
//   models      – danh sách mô hình của một hãng (dùng key đã lưu)
//   run         – chạy một kỹ năng trên một bài đã lưu, ghi kết quả vào ai_results
import { defaultFetcher } from "../_shared/collect.ts";
import { extractArticleText, isYouTube } from "../_shared/parse.ts";
import { isProvider, listModels, runOn, SkillError, validateKeyFormat, type Provider } from "../_shared/providers.ts";
import { adminClient, callerUser, corsHeaders, json } from "../_shared/http.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();
  const user = await callerUser(req, admin);
  if (!user) return json({ error: "Chưa đăng nhập" }, 401);
  const body = await req.json().catch(() => ({}));

  // deno-lint-ignore no-explicit-any
  const getKey = async (provider: Provider): Promise<string | null> => {
    const { data } = await admin.rpc("ai_get_key", { p_user: user.id, p_provider: provider });
    return (data as string | null) ?? null;
  };

  try {
    switch (body.action) {
      case "set_key": {
        if (!isProvider(body.provider)) return json({ error: "Hãng AI không hợp lệ." }, 400);
        const key = String(body.key ?? "").trim();
        const bad = validateKeyFormat(body.provider, key);
        if (bad) return json({ error: bad }, 400);
        const models = await listModels(body.provider, key);
        const { error } = await admin.rpc("ai_set_key", { p_user: user.id, p_provider: body.provider, p_key: key });
        if (error) throw new Error(error.message);
        return json({ ok: true, last4: key.slice(-4), models });
      }

      case "delete_key": {
        if (!isProvider(body.provider)) return json({ error: "Hãng AI không hợp lệ." }, 400);
        const { error } = await admin.rpc("ai_delete_key", { p_user: user.id, p_provider: body.provider });
        if (error) throw new Error(error.message);
        return json({ ok: true });
      }

      case "models": {
        if (!isProvider(body.provider)) return json({ error: "Hãng AI không hợp lệ." }, 400);
        const key = await getKey(body.provider);
        if (!key) return json({ error: "Chưa cài API key cho hãng này." }, 400);
        return json({ models: await listModels(body.provider, key) });
      }

      case "run": {
        const { data: s } = await admin.from("ai_settings")
          .select("provider,model,monthly_limit_usd,monthly_limit_runs").eq("user_id", user.id).maybeSingle();
        const settings = s ?? { provider: "anthropic", model: "claude-opus-5-5", monthly_limit_usd: null, monthly_limit_runs: null };
        const provider = settings.provider as Provider;
        const apiKey = await getKey(provider);
        if (!apiKey) return json({ error: "Bạn chưa cài API key cho hãng AI đang chọn. Vào thẻ “API key” để cài." }, 400);

        // Giới hạn trong tháng do người dùng tự đặt.
        if (settings.monthly_limit_usd != null || settings.monthly_limit_runs != null) {
          const since = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
          const { data: rows } = await admin.from("ai_results").select("cost_usd")
            .eq("user_id", user.id).eq("status", "done").gte("created_at", since);
          const spent = (rows ?? []).reduce((n, r) => n + Number(r.cost_usd ?? 0), 0);
          if (settings.monthly_limit_usd != null && spent >= Number(settings.monthly_limit_usd)) {
            return json({ error: `Đã chạm giới hạn chi tiêu tháng (${settings.monthly_limit_usd} USD). Tăng giới hạn ở thẻ “API key” nếu muốn chạy tiếp.` }, 400);
          }
          if (settings.monthly_limit_runs != null && (rows ?? []).length >= settings.monthly_limit_runs) {
            return json({ error: `Đã chạm giới hạn ${settings.monthly_limit_runs} lần chạy trong tháng. Tăng giới hạn ở thẻ “API key” nếu muốn chạy tiếp.` }, 400);
          }
        }

        const { data: skill } = await admin.from("skills").select("id,name,instructions")
          .eq("id", String(body.skill_id ?? "")).eq("user_id", user.id).maybeSingle();
        if (!skill) return json({ error: "Không tìm thấy kỹ năng." }, 404);

        const { data: item } = await admin.from("feed_items")
          .select("article_id, sources(name), articles(title,url,summary,published_at)")
          .eq("user_id", user.id).eq("source_id", String(body.source_id ?? "")).eq("article_id", Number(body.article_id))
          .maybeSingle();
        // deno-lint-ignore no-explicit-any
        const art = (item as any)?.articles;
        if (!item || !art) return json({ error: "Không tìm thấy bài báo." }, 404);
        // deno-lint-ignore no-explicit-any
        const sourceName: string | null = (item as any).sources?.name ?? null;

        // Lấy nội dung bài; nếu trang chặn thì dùng tiêu đề + mô tả có sẵn.
        let text = "";
        let truncated = false;
        if (isYouTube(art.url)) {
          // Video: chỉ có tiêu đề và phần mô tả, không có lời thoại.
          text = `(Đây là video YouTube. Chỉ có tiêu đề và phần mô tả của video, không có lời nói trong video.)\n\n${art.summary ?? ""}`;
        } else {
          try {
            const page = await defaultFetcher(art.url);
            if (page.status >= 200 && page.status < 300) ({ text, truncated } = extractArticleText(page.body));
          } catch { /* bỏ qua, dùng mô tả */ }
          if (text.length < 200 && art.summary) text = [art.summary, text].filter(Boolean).join("\n\n");
        }

        const base = {
          user_id: user.id,
          article_id: Number(body.article_id),
          source_name: sourceName,
          title: art.title,
          url: art.url,
          skill_id: skill.id,
          skill_name: skill.name,
          provider,
        };
        try {
          const r = await runOn(provider, apiKey, settings.model, skill.instructions, {
            title: art.title,
            url: art.url,
            source: sourceName,
            published: art.published_at,
            text,
            truncated,
          });
          const { data: row, error } = await admin.from("ai_results")
            .insert({ ...base, status: "done", output: r.output, model: r.model, input_tokens: r.input_tokens, output_tokens: r.output_tokens, cost_usd: r.cost_usd })
            .select().single();
          if (error) throw new Error(error.message);
          return json({ result: row });
        } catch (e) {
          const msg = e instanceof SkillError ? e.message : `Lỗi: ${e instanceof Error ? e.message : String(e)}`;
          const { data: row } = await admin.from("ai_results")
            .insert({ ...base, status: "error", error: msg, model: settings.model }).select().single();
          return json({ result: row, error: msg }, 200);
        }
      }

      default:
        return json({ error: "Thao tác không hợp lệ" }, 400);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: msg }, e instanceof SkillError ? 400 : 500);
  }
});
