import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { isConfigured, supabase } from "./lib/supabase";
import { myProfile } from "./lib/api";
import Login from "./pages/Login";
import Feed from "./pages/Feed";
import Sources from "./pages/Sources";
import Settings from "./pages/Settings";

type Route = "feed" | "sources" | "settings";

function readRoute(): Route {
  const h = window.location.hash.replace(/^#\/?/, "");
  return h === "sources" || h === "settings" ? h : "feed";
}

export interface Me {
  email: string;
  is_admin: boolean;
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (!isConfigured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setMe(null);
      return;
    }
    myProfile()
      .then((p) => setMe(p ?? { email: session.user.email ?? "", is_admin: false }))
      .catch(() => setMe({ email: session.user.email ?? "", is_admin: false }));
  }, [session]);

  if (!isConfigured) {
    return (
      <div className="auth-wrap">
        <div className="auth panel">
          <h1>Chưa kết nối Supabase</h1>
          <p className="muted">
            Thiếu <span className="code">VITE_SUPABASE_URL</span> và <span className="code">VITE_SUPABASE_ANON_KEY</span>. Xem
            hướng dẫn trong README.
          </p>
        </div>
      </div>
    );
  }
  if (session === undefined) return null;
  if (!session) return <Login />;

  const link = (r: Route, label: string) => (
    <a href={`#/${r === "feed" ? "" : r}`} aria-current={route === r ? "page" : undefined}>
      {label}
    </a>
  );

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">TKC News</div>
          <nav className="nav" aria-label="Trang">
            {link("feed", "Tin tức")}
            {link("sources", "Kênh nguồn")}
            {link("settings", "Cài đặt")}
          </nav>
          <div className="spacer" />
          <span className="who">{me?.email ?? session.user.email}</span>
          <button className="btn sm" onClick={() => supabase.auth.signOut()}>
            Đăng xuất
          </button>
        </div>
      </header>
      {route === "feed" && <Feed />}
      {route === "sources" && <Sources />}
      {route === "settings" && <Settings me={me} />}
    </>
  );
}
