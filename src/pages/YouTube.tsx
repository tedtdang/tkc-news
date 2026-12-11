import Videos from "./Videos";
import YtComments from "./YtComments";
import Library from "./Library";

export type YtTab = "comments" | "transcripts" | "library";

export default function YouTube({ tab }: { tab: YtTab }) {
  const sub = (t: YtTab, label: string) => (
    <a href={`#/youtube/${t}`} aria-current={tab === t ? "page" : undefined}>
      {label}
    </a>
  );
  return (
    <main className="page">
      <div>
        <h1>YouTube</h1>
        <div className="muted" style={{ marginTop: 6 }}>
          Lấy bình luận gần đây của một kênh YouTube, lấy lời thoại video để trích bài học, và gom bài học thành bản thảo.
        </div>
      </div>
      <nav className="subnav" aria-label="Mục trong YouTube">
        {sub("comments", "Bình luận")}
        {sub("transcripts", "Lời thoại")}
        {sub("library", "Thư viện bài học")}
      </nav>
      {tab === "comments" ? <YtComments /> : tab === "library" ? <Library /> : <Videos />}
    </main>
  );
}
