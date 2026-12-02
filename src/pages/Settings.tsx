import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Me } from "../App";
import { supabase } from "../lib/supabase";
import { adminShared, adminUsers, aiKey, getSharedAi, listAiKeys, type AppUser, type ModelOption, type SharedAi } from "../lib/api";
import { formatTime } from "../lib/format";

export default function Settings({ me }: { me: Me | null }) {
  return (
    <main className="page narrow">
      <div>
        <h1>Cài đặt</h1>
        <div className="muted" style={{ marginTop: 6 }}>
          Tài khoản: {me?.email}
          {me?.is_admin && " · Quản trị viên"}
        </div>
      </div>
      <ChangePassword />
      <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h2>API key Claude</h2>
        <p className="muted" style={{ margin: 0 }}>
          API key và các kỹ năng AI nằm ở tab <a href="#/ai/key">Xử lý AI → API key</a>.
        </p>
      </section>
      {me?.is_admin && <SharedKeyAdmin />}
      {me?.is_admin && <UserAdmin />}
    </main>
  );
}

function ChangePassword() {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setMsg({ kind: "err", text: "Mật khẩu cần ít nhất 8 ký tự." });
    if (pw !== pw2) return setMsg({ kind: "err", text: "Hai mật khẩu không khớp." });
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) setMsg({ kind: "err", text: error.message });
    else {
      setMsg({ kind: "ok", text: "Đã đổi mật khẩu." });
      setPw("");
      setPw2("");
    }
  }

  return (
    <form className="panel" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2>Đổi mật khẩu</h2>
      <p className="muted" style={{ margin: 0 }}>
        Nếu bạn đang dùng mật khẩu tạm do quản trị viên gửi, hãy đổi sang mật khẩu của riêng bạn.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
        <label className="field">
          Mật khẩu mới
          <input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        <label className="field">
          Nhập lại
          <input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </label>
      </div>
      {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}
      <div>
        <button className="btn primary" disabled={busy}>
          Lưu mật khẩu
        </button>
      </div>
    </form>
  );
}

function UserAdmin() {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cred, setCred] = useState<{ email: string; password: string } | null>(null);

  const reload = useCallback(() => {
    adminUsers.list().then(setUsers).catch((e) => setError((e as Error).message));
  }, []);
  useEffect(reload, [reload]);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    const r = await run(() => adminUsers.create(email));
    if (r) {
      setCred(r);
      setEmail("");
      reload();
    }
  }

  async function reset(u: AppUser) {
    if (!confirm(`Tạo mật khẩu tạm mới cho ${u.email}? Mật khẩu cũ sẽ không dùng được nữa.`)) return;
    const r = await run(() => adminUsers.reset(u.id));
    if (r) setCred(r);
  }

  async function remove(u: AppUser) {
    if (!confirm(`Xóa tài khoản ${u.email}? Toàn bộ kênh nguồn và tin của người này sẽ bị xóa.`)) return;
    await run(() => adminUsers.remove(u.id));
    reload();
  }

  const appUrl = window.location.href.split("#")[0];
  const message = cred
    ? `Chào bạn, mình đã tạo tài khoản TKC News cho bạn.\nLink: ${appUrl}\nEmail: ${cred.email}\nMật khẩu tạm: ${cred.password}\nĐăng nhập xong vào Cài đặt để đổi mật khẩu nhé.`
    : "";

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <h2>Người dùng (quản trị viên)</h2>
      <form className="row" onSubmit={create}>
        <input
          className="input"
          type="email"
          required
          aria-label="Email người được mời"
          placeholder="Email đồng nghiệp"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{ flex: "1 1 240px" }}
        />
        <button className="btn primary" disabled={busy}>
          Tạo tài khoản
        </button>
      </form>
      {error && <div className="notice err">{error}</div>}
      {cred && (
        <div className="notice ok" style={{ flexDirection: "column", alignItems: "stretch" }}>
          <div>
            Đã tạo mật khẩu tạm cho <b>{cred.email}</b>: <span className="code">{cred.password}</span>
          </div>
          <div className="small">Mật khẩu này chỉ hiện một lần. Gửi tin nhắn dưới đây cho đồng nghiệp (qua Zalo, email…):</div>
          <textarea className="textarea" readOnly value={message} style={{ minHeight: 120 }} />
          <div className="row">
            <button className="btn sm primary" type="button" onClick={() => navigator.clipboard?.writeText(message)}>
              Sao chép tin nhắn
            </button>
            <button className="btn sm" type="button" onClick={() => setCred(null)}>
              Xong
            </button>
          </div>
        </div>
      )}
      <div className="table-wrap" style={{ background: "transparent" }}>
        <table>
          <thead>
            <tr>
              <th>EMAIL</th>
              <th>VAI TRÒ</th>
              <th>ĐĂNG NHẬP GẦN NHẤT</th>
              <th style={{ textAlign: "right" }}>THAO TÁC</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.email}</td>
                <td>{u.is_admin ? "Quản trị viên" : "Người dùng"}</td>
                <td className="muted">{u.last_sign_in_at ? formatTime(u.last_sign_in_at) : "Chưa đăng nhập"}</td>
                <td>
                  {!u.is_admin && (
                    <div className="actions">
                      <button className="btn sm" disabled={busy} onClick={() => reset(u)}>
                        Đặt lại mật khẩu
                      </button>
                      <button className="btn sm danger" disabled={busy} onClick={() => remove(u)}>
                        Xóa
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SharedKeyAdmin() {
  const [shared, setShared] = useState<SharedAi | null>(null);
  const [hasDeepseek, setHasDeepseek] = useState<boolean | null>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [model, setModel] = useState("");
  const [runs, setRuns] = useState("");
  const [usage, setUsage] = useState<{ email: string; n: number }[]>([]);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const [sh, keys] = await Promise.all([getSharedAi(), listAiKeys()]);
    setShared(sh);
    setModel(sh?.model ?? "");
    setRuns(sh?.monthly_runs == null ? "" : String(sh.monthly_runs));
    const has = keys.some((k) => k.provider === "deepseek");
    setHasDeepseek(has);
    if (has) aiKey.models("deepseek").then(setModels).catch(() => {});
    const [counts, users] = await Promise.all([adminShared.usage(), adminUsers.list()]);
    setUsage(users.filter((u) => !u.is_admin).map((u) => ({ email: u.email, n: counts[u.id] ?? 0 })));
  }, []);
  useEffect(() => {
    reload().catch((e) => setMsg({ kind: "err", text: (e as Error).message }));
  }, [reload]);

  async function save(enabled?: boolean) {
    const r = runs.trim() === "" ? null : Number(runs);
    if (r !== null && (!Number.isInteger(r) || r < 0)) return setMsg({ kind: "err", text: "Giới hạn phải là số nguyên không âm." });
    setBusy(true);
    try {
      await adminShared.set({ ...(enabled === undefined ? {} : { enabled }), model: model || undefined, monthly_runs: r });
      setMsg({ kind: "ok", text: enabled === false ? "Đã tắt key chung." : "Đã lưu." });
      await reload();
    } catch (e) {
      setMsg({ kind: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row between">
        <h2>Key AI dùng chung (quản trị viên)</h2>
        {shared?.enabled ? <span className="tag green">● Đang bật</span> : <span className="tag">Đang tắt</span>}
      </div>
      <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
        Cho các tài khoản khác dùng <b>key DeepSeek của bạn</b> để chạy kỹ năng AI. Tài khoản nào tự cài key riêng thì dùng key của họ.
        Key không lộ ra với ai; tiền DeepSeek tính vào tài khoản của bạn.
      </p>
      {hasDeepseek === false && (
        <div className="notice info">
          Bạn chưa cài API key DeepSeek. Vào <a href="#/ai/key">Xử lý AI → API key</a> để cài trước.
        </div>
      )}
      {hasDeepseek && (
        <>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label className="field" style={{ flex: "1 1 220px" }}>
              Mô hình mặc định cho các tài khoản
              <select className="select" value={model} onChange={(e) => setModel(e.target.value)}>
                {!models.some((m) => m.id === model) && model && <option value={model}>{model}</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: "1 1 220px" }}>
              Tối đa số lần chạy / tháng / tài khoản
              <input className="input" inputMode="numeric" placeholder="không giới hạn" value={runs} onChange={(e) => setRuns(e.target.value)} />
            </label>
          </div>
          <div className="row">
            {shared?.enabled ? (
              <>
                <button className="btn primary" disabled={busy} onClick={() => save()}>
                  Lưu
                </button>
                <button className="btn danger" disabled={busy} onClick={() => save(false)}>
                  Tắt key chung
                </button>
              </>
            ) : (
              <button className="btn primary" disabled={busy} onClick={() => save(true)}>
                Bật key chung
              </button>
            )}
          </div>
        </>
      )}
      {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}
      {usage.length > 0 && (
        <div className="small muted">
          Tháng này đã dùng key chung:{" "}
          {usage.map((u, i) => (
            <span key={u.email}>
              {i > 0 && " · "}
              {u.email}: <b style={{ color: "var(--text-2)" }}>{u.n}</b>
              {shared?.monthly_runs != null && `/${shared.monthly_runs}`}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
