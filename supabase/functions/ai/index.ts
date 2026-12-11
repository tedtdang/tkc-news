// Phần AI của từng người dùng:
//   set_key     – lưu API key của một hãng (kiểm tra trước, cất trong Vault), trả về danh sách mô hình
//   delete_key  – xóa API key của một hãng
//   models      – danh sách mô hình của một hãng (dùng key đã lưu)
//   run         – chạy một kỹ năng trên một bài đã lưu, ghi kết quả vào ai_results
//   prepare     – chuẩn bị đề bài (nội dung bài + hướng dẫn kỹ năng) để chạy AI ngay trên máy người dùng
//   save_local  – lưu kết quả do AI trên máy người dùng tạo ra
//   video_add        – thêm video YouTube vào thẻ Lời thoại
//   video_transcript – lấy lời thoại của một video trong thẻ Lời thoại
import { defaultFetcher } from "../_shared/collect.ts";
import { extractArticleText, isSocial, isYouTube } from "../_shared/parse.ts";
import { isProvider, listModels, runOn, SkillError, validateKeyFormat, type Provider } from "../_shared/providers.ts";
import { ensureVideoArticle } from "../_shared/videos.ts";
import { obtainTranscript } from "../_shared/transcript.ts";
import { API_PART_CHARS, MAX_TOTAL_CHARS, mergeInstructions, mergeText, partHeader, splitText } from "../_shared/chunks.ts";
import { buildPrompt, SYSTEM } from "../_shared/claude.ts";
import { adminClient, callerUser, corsHeaders, json } from "../_shared/http.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();
  const user = await callerUser(req, admin);
  if (!user) return json({ error: "Chưa đăng nhập" }, 401);
  const body = await req.json().catch(() => ({}));

  const ownKey = async (provider: Provider): Promise<string | null> => {
    const { data } = await admin.rpc("ai_get_key", { p_user: user.id, p_provider: provider });
    return (data as string | null) ?? null;
  };

  // Key dùng chung của quản trị viên (nếu đang bật).
  const { data: shared } = await admin.from("app_settings")
    .select("shared_provider,shared_owner,shared_model,shared_monthly_runs").eq("id", 1).maybeSingle();
  const sharedOn = !!shared?.shared_owner;

  /** Key của chính người dùng; nếu không có và hãng này đang có key chung thì dùng key chung. */
  const getKey = async (provider: Provider): Promise<{ key: string; source: "own" | "shared" } | null> => {
    const own = await ownKey(provider);
    if (own) return { key: own, source: "own" };
    if (sharedOn && shared!.shared_provider === provider) {
      const { data } = await admin.rpc("ai_get_key", { p_user: shared!.shared_owner, p_provider: provider });
      if (data) return { key: data as string, source: "shared" };
    }
    return null;
  };

  /**
   * Tìm bài của người dùng. Bài gốc bị bỏ khỏi trang Tin tức sau khi AI xử lý xong,
   * nên nếu không còn trong danh sách tin thì tìm qua Kết quả hoặc Nhóm tin của chính người đó.
   */
  const findArticle = async (articleId: number, sourceId: string | null) => {
    const cols = "title,url,summary,body,published_at,transcript,transcript_source";
    let itemQuery = admin.from("feed_items")
      .select(`article_id, sources(name), articles(${cols})`)
      .eq("user_id", user.id).eq("article_id", articleId);
    if (sourceId) itemQuery = itemQuery.eq("source_id", sourceId);
    const { data: item } = await itemQuery.limit(1).maybeSingle();
    // Lời thoại người dùng tự dán ở thẻ Lời thoại được ưu tiên.
    const { data: vid } = await admin.from("video_items").select("transcript")
      .eq("user_id", user.id).eq("article_id", articleId).maybeSingle();
    // deno-lint-ignore no-explicit-any
    const withOwn = (art: any) => (vid?.transcript ? { ...art, transcript: vid.transcript, transcript_source: "manual" } : art);
    // deno-lint-ignore no-explicit-any
    if ((item as any)?.articles) return { art: withOwn((item as any).articles), sourceName: ((item as any).sources?.name ?? null) as string | null };

    const { data: res } = await admin.from("ai_results").select("source_name")
      .eq("user_id", user.id).eq("article_id", articleId).limit(1).maybeSingle();
    const { data: grp } = res ? { data: null } : await admin.from("news_group_items").select("source_name")
      .eq("user_id", user.id).eq("article_id", articleId).limit(1).maybeSingle();
    const owned = res ?? grp ?? (vid ? { source_name: "YouTube" } : null);
    if (!owned) return null;
    const { data: art } = await admin.from("articles").select(cols).eq("id", articleId).maybeSingle();
    if (!art) return null;
    return { art: withOwn(art), sourceName: (owned.source_name ?? null) as string | null };
  };

  /**
   * Lời thoại video YouTube: đã có sẵn thì dùng; chưa có thì lấy phụ đề YouTube,
   * nếu bị chặn thì nhờ Gemini nghe video (cần API key Gemini). Lưu lại để lần sau không phải lấy lại.
   */
  // deno-lint-ignore no-explicit-any
  const loadTranscript = async (articleId: number, art: any, ctx: { provider: string; model: string }) => {
    if (art.transcript) return { transcript: art.transcript as string, source: (art.transcript_source ?? null) as string | null, error: "" };
    const gKey = (await getKey("google"))?.key ?? null;
    return await obtainTranscript(admin, articleId, art, gKey, ctx.provider === "google" ? ctx.model : null);
  };

  /** AI xử lý xong thì bỏ bài gốc khỏi trang Tin tức (nội dung bài vẫn giữ để chạy lại từ Kết quả). */
  const removeOriginal = async (articleId: number) => {
    await admin.from("feed_items").delete().eq("user_id", user.id).eq("article_id", articleId);
  };

  /** Lấy kỹ năng và nội dung bài (toàn văn, lời thoại video, tin dán…) để đưa cho AI. */
  const prepareItem = async (
    articleId: number,
    sourceId: string | null,
    skillId: string,
    ctx: { provider: string; model: string },
  ) => {
    const { data: skill } = await admin.from("skills").select("id,name,instructions")
      .eq("id", skillId).eq("user_id", user.id).maybeSingle();
    if (!skill) return { error: "Không tìm thấy kỹ năng." } as const;

    const found = await findArticle(articleId, sourceId);
    if (!found) return { error: "Không tìm thấy bài báo." } as const;
    const { art, sourceName } = found;

    let text = "";
    let truncated = false;
    let note = "";
    // Nội dung dài (lời thoại, tin dán) được chia phần khi chạy AI thay vì cắt bớt.
    let splittable = false;
    if (art.body || String(art.url).startsWith("manual://")) {
      // Tin dán từ ngoài: dùng toàn văn đã dán.
      text = art.body ?? art.summary ?? "";
      splittable = true;
      truncated = text.length > MAX_TOTAL_CHARS;
      if (truncated) text = text.slice(0, MAX_TOTAL_CHARS);
    } else if (isYouTube(art.url)) {
      // Video: tóm tắt dựa trên lời thoại. Lấy phụ đề YouTube; nếu bị chặn thì nhờ Gemini nghe video.
      const t = await loadTranscript(articleId, art, ctx);
      const transcript = t.transcript;
      const tError = t.error;
      if (transcript) {
        splittable = true;
        truncated = transcript.length > MAX_TOTAL_CHARS;
        text = `(Đây là lời thoại của video YouTube.)\n\n${truncated ? transcript.slice(0, MAX_TOTAL_CHARS) : transcript}\n\nMô tả video: ${art.summary ?? ""}`;
      } else {
        text = `(Đây là video YouTube nhưng không lấy được lời thoại. Chỉ có tiêu đề và phần mô tả.)\n\n${art.summary ?? ""}`;
        note = tError
          ? `(Tóm tắt từ mô tả video, vì không lấy được lời thoại: ${tError})\n\n`
          : "(Tóm tắt từ mô tả video, vì YouTube chặn lấy phụ đề. Cài API key Gemini để AI nghe được lời thoại.)\n\n";
      }
    } else if (isSocial(art.url)) {
      // Bài Facebook: nội dung đã có trong RSS; trang Facebook chặn đọc tự động.
      text = `(Đây là bài đăng Facebook.)\n\n${art.summary ?? ""}`;
    } else {
      try {
        const page = await defaultFetcher(art.url);
        if (page.status >= 200 && page.status < 300) ({ text, truncated } = extractArticleText(page.body));
      } catch { /* bỏ qua, dùng mô tả */ }
      if (text.length < 200 && art.summary) text = [art.summary, text].filter(Boolean).join("\n\n");
    }
    return { skill, art, sourceName, text, truncated, note, splittable } as const;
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
        const k = await getKey(body.provider);
        if (!k) return json({ error: "Chưa cài API key cho hãng này." }, 400);
        return json({ models: await listModels(body.provider, k.key), shared: k.source === "shared" });
      }

      case "run": {
        const { data: s } = await admin.from("ai_settings")
          .select("provider,model,monthly_limit_usd,monthly_limit_runs").eq("user_id", user.id).maybeSingle();
        // Chưa tự chọn hãng/mô hình: mặc định theo key chung (nếu đang bật).
        const settings = s ?? (sharedOn
          ? { provider: shared!.shared_provider, model: shared!.shared_model ?? "deepseek-chat", monthly_limit_usd: null, monthly_limit_runs: null }
          : { provider: "anthropic", model: "claude-opus-5-5", monthly_limit_usd: null, monthly_limit_runs: null });
        const provider = settings.provider as Provider;
        const k = await getKey(provider);
        if (!k) return json({ error: "Bạn chưa cài API key cho hãng AI đang chọn. Vào thẻ “API key” để cài." }, 400);
        const apiKey = k.key;

        // Dùng key chung: giới hạn số lần chạy mỗi tháng do quản trị viên đặt.
        if (k.source === "shared" && shared!.shared_monthly_runs != null) {
          const since = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
          const { count } = await admin.from("ai_results").select("id", { count: "exact", head: true })
            .eq("user_id", user.id).eq("status", "done").eq("key_source", "shared").gte("created_at", since);
          if ((count ?? 0) >= shared!.shared_monthly_runs) {
            return json({ error: `Đã dùng hết ${shared!.shared_monthly_runs} lần chạy bằng key chung trong tháng này. Nhờ quản trị viên tăng giới hạn, hoặc tự cài API key riêng ở thẻ “API key”.` }, 400);
          }
        }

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

        const prep = await prepareItem(Number(body.article_id), body.source_id ? String(body.source_id) : null, String(body.skill_id ?? ""), {
          provider,
          model: settings.model,
        });
        if ("error" in prep) return json({ error: prep.error }, 404);
        const { skill, art, sourceName, text, truncated, note, splittable } = prep;

        const base = {
          user_id: user.id,
          article_id: Number(body.article_id),
          source_name: sourceName,
          title: art.title,
          url: art.url,
          skill_id: skill.id,
          skill_name: skill.name,
          provider,
          key_source: k.source,
        };
        try {
          const meta = { title: art.title, url: art.url, source: sourceName, published: art.published_at };
          const parts = splittable ? splitText(text, API_PART_CHARS) : [text];
          let r;
          if (parts.length === 1) {
            r = await runOn(provider, apiKey, settings.model, skill.instructions, { ...meta, text, truncated });
          } else {
            // Nội dung dài: AI làm từng phần (chạy song song), rồi gộp các kết quả lại.
            const each = await Promise.all(
              parts.map((p, i) => runOn(provider, apiKey, settings.model, skill.instructions, { ...meta, text: partHeader(i, parts.length) + p, truncated: false })),
            );
            const merged = await runOn(provider, apiKey, settings.model, mergeInstructions(skill.instructions, parts.length), {
              ...meta,
              text: mergeText(each.map((x) => x.output)),
              truncated,
            });
            const all = [...each, merged];
            const sum = (k: "input_tokens" | "output_tokens" | "cost_usd") =>
              all.some((x) => x[k] == null) ? null : all.reduce((n, x) => n + Number(x[k]), 0);
            r = { ...merged, input_tokens: sum("input_tokens"), output_tokens: sum("output_tokens"), cost_usd: sum("cost_usd") };
          }
          const { data: row, error } = await admin.from("ai_results")
            .insert({ ...base, status: "done", output: note + r.output, model: r.model, input_tokens: r.input_tokens, output_tokens: r.output_tokens, cost_usd: r.cost_usd })
            .select().single();
          if (error) throw new Error(error.message);
          await removeOriginal(Number(body.article_id));
          return json({ result: row });
        } catch (e) {
          const msg = e instanceof SkillError ? e.message : `Lỗi: ${e instanceof Error ? e.message : String(e)}`;
          const { data: row } = await admin.from("ai_results")
            .insert({ ...base, status: "error", error: msg, model: settings.model }).select().single();
          return json({ result: row, error: msg }, 200);
        }
      }

      case "prepare": {
        // AI chạy trên máy người dùng: máy chủ chỉ chuẩn bị đề bài, không gọi hãng AI nào (trừ Gemini nghe video nếu có key).
        const maxChars = Math.max(1000, Math.min(60000, Number(body.max_chars) || 60000));
        const prep = await prepareItem(Number(body.article_id), body.source_id ? String(body.source_id) : null, String(body.skill_id ?? ""), {
          provider: "local",
          model: "",
        });
        if ("error" in prep) return json({ error: prep.error }, 404);
        let truncated = prep.truncated;
        let parts: string[];
        if (prep.splittable) {
          // AI trên máy đọc được ít chữ: chia nhiều phần, máy người dùng chạy từng phần rồi gộp.
          parts = splitText(prep.text, maxChars);
          if (parts.length > 12) {
            parts = parts.slice(0, 12);
            truncated = true;
          }
        } else {
          let t = prep.text;
          if (t.length > maxChars) {
            t = t.slice(0, maxChars).replace(/\s+\S*$/, "");
            truncated = true;
          }
          parts = [t];
        }
        const part = Math.max(0, Math.min(parts.length - 1, Number(body.part) || 0));
        const text = parts.length > 1 ? partHeader(part, parts.length) + parts[part] : parts[0];
        const article = { title: prep.art.title, url: prep.art.url, source: prep.sourceName, published: prep.art.published_at, text, truncated };
        return json({
          system: SYSTEM,
          prompt: buildPrompt(prep.skill.instructions, article),
          note: prep.note + (truncated && parts.length > 1 ? "(Nội dung quá dài, AI trên máy chỉ đọc được 12 phần đầu.)\n\n" : ""),
          skill_name: prep.skill.name,
          title: prep.art.title,
          part,
          parts: parts.length,
        });
      }

      case "prepare_merge": {
        // AI trên máy đã làm xong từng phần: chuẩn bị đề bài để gộp lại.
        const { data: skill } = await admin.from("skills").select("id,name,instructions")
          .eq("id", String(body.skill_id ?? "")).eq("user_id", user.id).maybeSingle();
        if (!skill) return json({ error: "Không tìm thấy kỹ năng." }, 404);
        const found = await findArticle(Number(body.article_id), null);
        if (!found) return json({ error: "Không tìm thấy bài báo." }, 404);
        const outputs: string[] = Array.isArray(body.outputs) ? body.outputs.map((o: unknown) => String(o).slice(0, 20000)).slice(0, 12) : [];
        if (outputs.length < 2) return json({ error: "Thiếu kết quả các phần." }, 400);
        const article = { title: found.art.title, url: found.art.url, source: found.sourceName, published: found.art.published_at, text: mergeText(outputs), truncated: false };
        return json({ system: SYSTEM, prompt: buildPrompt(mergeInstructions(skill.instructions, outputs.length), article) });
      }

      case "save_local": {
        const engine = body.engine === "ollama" ? "ollama" : "webllm";
        const prep0 = await admin.from("skills").select("id,name").eq("id", String(body.skill_id ?? "")).eq("user_id", user.id).maybeSingle();
        if (!prep0.data) return json({ error: "Không tìm thấy kỹ năng." }, 404);
        const found = await findArticle(Number(body.article_id), null);
        if (!found) return json({ error: "Không tìm thấy bài báo." }, 404);
        const art = found.art;
        const ok = typeof body.output === "string" && body.output.trim().length > 0;
        const { data: row, error } = await admin.from("ai_results").insert({
          user_id: user.id,
          article_id: Number(body.article_id),
          source_name: found.sourceName,
          title: art.title,
          url: art.url,
          skill_id: prep0.data.id,
          skill_name: prep0.data.name,
          provider: engine,
          key_source: "local",
          model: String(body.model ?? "").slice(0, 200) || null,
          status: ok ? "done" : "error",
          output: ok ? String(body.output).slice(0, 100000) : null,
          error: ok ? null : String(body.error ?? "AI trên máy không trả về nội dung.").slice(0, 500),
          input_tokens: Number.isFinite(body.input_tokens) ? body.input_tokens : null,
          output_tokens: Number.isFinite(body.output_tokens) ? body.output_tokens : null,
          cost_usd: 0,
        }).select().single();
        if (error) throw new Error(error.message);
        if (ok) await removeOriginal(Number(body.article_id));
        return json({ result: row });
      }

      case "video_add": {
        const art = await ensureVideoArticle(admin, String(body.url ?? ""));
        if (!art) return json({ error: "Link này không phải video YouTube." }, 400);
        const { error } = await admin.from("video_items")
          .upsert({ user_id: user.id, article_id: art.id }, { onConflict: "user_id,article_id", ignoreDuplicates: true });
        if (error) throw new Error(error.message);
        return json({ article_id: art.id, title: art.title });
      }

      case "video_transcript": {
        const articleId = Number(body.article_id);
        const { data: vid } = await admin.from("video_items").select("article_id")
          .eq("user_id", user.id).eq("article_id", articleId).maybeSingle();
        if (!vid) return json({ error: "Không tìm thấy video trong danh sách của bạn." }, 404);
        const found = await findArticle(articleId, null);
        if (!found) return json({ error: "Không tìm thấy video." }, 404);
        const t = await loadTranscript(articleId, found.art, { provider: "local", model: "" });
        if (t.transcript) {
          await admin.from("video_items").update({ transcript_error: null }).eq("user_id", user.id).eq("article_id", articleId);
          return json({ transcript: t.transcript, source: t.source });
        }
        return json({
          error: t.error
            ? `Không lấy được lời thoại: ${t.error}`
            : "YouTube chặn lấy phụ đề tự động. Cài API key Gemini (thẻ Xử lý AI → API key) để AI nghe video, hoặc bấm “Dán lời thoại” để tự dán.",
        }, 200);
      }

      default:
        return json({ error: "Thao tác không hợp lệ" }, 400);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: msg }, e instanceof SkillError ? 400 : 500);
  }
});
