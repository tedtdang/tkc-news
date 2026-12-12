import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { bootstrapAdmin, bootstrapStatus } from "../lib/api";

export default function Login() {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    bootstrapStatus().then(setNeedsSetup).catch(() => setNeedsSetup(false));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (needsSetup && password !== password2) {
      setError("Hai mật khẩu không khớp.");
      return;
    }
    setBusy(true);
    try {
      if (needsSetup) await bootstrapAdmin(email, password);
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(/invalid/i.test(error.message) ? "Sai email hoặc mật khẩu." : error.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <form className="auth panel" onSubmit={submit}>
        <img className="auth-logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="The King Channel" width={720} height={446} />
        <div>
          <div className="muted small">TKC News</div>
          <h1>{needsSetup ? "Tạo tài khoản quản trị" : "Đăng nhập"}</h1>
        </div>
        {needsSetup && (
          <p className="muted" style={{ margin: 0 }}>
            Chưa có tài khoản nào. Tài khoản bạn tạo bây giờ sẽ là quản trị viên, có quyền mời người khác.
          </p>
        )}
        <label className="field">
          Email
          <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          Mật khẩu
          <input
            className="input"
            type="password"
            autoComplete={needsSetup ? "new-password" : "current-password"}
            required
            minLength={needsSetup ? 8 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {needsSetup && (
          <label className="field">
            Nhập lại mật khẩu
            <input className="input" type="password" autoComplete="new-password" required value={password2} onChange={(e) => setPassword2(e.target.value)} />
          </label>
        )}
        {error && <div className="notice err" role="alert">{error}</div>}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? "Đang xử lý…" : needsSetup ? "Tạo tài khoản" : "Đăng nhập"}
        </button>
        {!needsSetup && <p className="muted small" style={{ margin: 0 }}>Chưa có tài khoản? Hãy nhờ quản trị viên tạo cho bạn.</p>}
      </form>
    </div>
  );
}
