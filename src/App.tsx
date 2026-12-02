import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { isConfigured, supabase } from "./lib/supabase";
import { myProfile, unreadResultCount } from "./lib/api";
import Login from "./pages/Login";
import Feed from "./pages/Feed";
import Sources from "./pages/Sources";
import Settings from "./pages/Settings";
import Ai, { type AiTab } from "./pages/Ai";
import Groups from "./pages/Groups";

type Route = { page: "feed" | "sources" | "settings" | "ai" | "groups"; tab: AiTab; groupId: string | null };

function readRoute(): Route {
  const [page, tab] = window.location.hash.replace(/^#\/?/, "").split("/");
  const aiTab: AiTab = tab === "results" || tab === "skills" || tab === "key" || tab === "paste" ? tab : "saved";
  const groupId = page === "groups" && tab ? decodeURIComponent(tab) : null;
  if (page === "sources" || page === "settings" || page === "ai" || page === "groups") return { page, tab: aiTab, groupId };
  return { page: "feed", tab: aiTab, groupId };
}

export interface Me {
  email: string;
  is_admin: boolean;
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [route, setRoute] = useState<Route>(readRoute);
  const [unreadResults, setUnreadResults] = useState(0);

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
    const refresh = () => unreadResultCount().then(setUnreadResults).catch(() => {});
    refresh();
    window.addEventListener("tkc:results-changed", refresh);
    return () => window.removeEventListener("tkc:results-changed", refresh);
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

  const link = (page: Route["page"], href: string, label: string, badge?: number) => (
    <a href={href} aria-current={route.page === page ? "page" : undefined}>
      {label}
      {!!badge && <span className="badge-count" aria-label={`${badge} kết quả chưa đọc`}>{badge}</span>}
    </a>
  );

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">TKC News</div>
          <nav className="nav" aria-label="Trang">
            {link("feed", "#/", "Tin tức")}
            {link("sources", "#/sources", "Kênh nguồn")}
            {link("ai", "#/ai/saved", "Xử lý AI", unreadResults)}
            {link("groups", "#/groups", "Nhóm tin")}
            {link("settings", "#/settings", "Cài đặt")}
          </nav>
          <div className="spacer" />
          <span className="who">{me?.email ?? session.user.email}</span>
          <button className="btn sm" onClick={() => supabase.auth.signOut()}>
            Đăng xuất
          </button>
        </div>
      </header>
      {route.page === "feed" && <Feed />}
      {route.page === "sources" && <Sources />}
      {route.page === "ai" && <Ai tab={route.tab} />}
      {route.page === "groups" && <Groups groupId={route.groupId} />}
      {route.page === "settings" && <Settings me={me} />}
    </>
  );
}
