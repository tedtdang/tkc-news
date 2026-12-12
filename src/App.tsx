import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { isConfigured, supabase } from "./lib/supabase";
import { myProfile } from "./lib/api";
import Login from "./pages/Login";
import Feed from "./pages/Feed";
import Sources from "./pages/Sources";
import Settings from "./pages/Settings";
import Ai, { type AiTab } from "./pages/Ai";
import YouTube, { type YtTab } from "./pages/YouTube";
import Groups from "./pages/Groups";
import Snow from "./components/Snow";
import { useTheme } from "./lib/theme";

type Route = { page: "feed" | "sources" | "settings" | "ai" | "groups" | "youtube"; tab: AiTab; ytTab: YtTab; groupId: string | null };

function readRoute(): Route {
  const [page, tab] = window.location.hash.replace(/^#\/?/, "").split("/");
  const aiTab: AiTab = tab === "results" || tab === "skills" || tab === "key" || tab === "paste" ? tab : "saved";
  const groupId = page === "groups" && tab ? decodeURIComponent(tab) : null;
  const ytTab: YtTab = page === "videos" || tab === "transcripts" ? "transcripts" : tab === "library" ? "library" : "comments";
  if (page === "videos" || page === "youtube") return { page: "youtube", tab: aiTab, ytTab, groupId };
  if (page === "sources" || page === "settings" || page === "ai" || page === "groups") return { page, tab: aiTab, ytTab, groupId };
  return { page: "feed", tab: aiTab, ytTab, groupId };
}

export interface Me {
  email: string;
  is_admin: boolean;
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [route, setRoute] = useState<Route>(readRoute);
  const [theme, setTheme] = useTheme();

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
  if (!session)
    return (
      <>
        {theme.noel && theme.snow && <Snow />}
        <Login />
      </>
    );

  const link = (page: Route["page"], href: string, label: string) => (
    <a href={href} aria-current={route.page === page ? "page" : undefined}>
      {label}
    </a>
  );

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/">
            <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" width={30} height={30} />
            TKC News
          </a>
          <nav className="nav" aria-label="Trang">
            {link("feed", "#/", "Tin tức")}
            {link("sources", "#/sources", "Kênh nguồn")}
            {link("ai", "#/ai/saved", "Xử lý AI")}
            {link("groups", "#/groups", "Nhóm tin")}
            {link("youtube", "#/youtube/comments", "YouTube")}
            {link("settings", "#/settings", "Cài đặt")}
          </nav>
          <div className="spacer" />
          <button
            className="btn sm"
            aria-pressed={theme.noel}
            title={theme.noel ? "Tắt giao diện Noel" : "Bật giao diện Noel"}
            onClick={() => setTheme({ noel: !theme.noel })}
          >
            {theme.noel ? "🎄 Noel" : "Noel"}
          </button>
          {theme.noel && (
            <button className="btn sm" aria-pressed={theme.snow} title={theme.snow ? "Tắt tuyết rơi" : "Bật tuyết rơi"} onClick={() => setTheme({ snow: !theme.snow })}>
              {theme.snow ? "❄ Tuyết" : "Tuyết"}
            </button>
          )}
          <span className="who">{me?.email ?? session.user.email}</span>
          <button className="btn sm" onClick={() => supabase.auth.signOut()}>
            Đăng xuất
          </button>
        </div>
      </header>
      {theme.noel && theme.snow && <Snow />}
      {route.page === "feed" && <Feed />}
      {route.page === "sources" && <Sources />}
      {route.page === "ai" && <Ai tab={route.tab} />}
      {route.page === "groups" && <Groups groupId={route.groupId} />}
      {route.page === "youtube" && <YouTube tab={route.ytTab} />}
      {route.page === "settings" && <Settings me={me} />}
    </>
  );
}
