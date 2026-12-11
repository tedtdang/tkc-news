import Videos from "./Videos";
import YtComments from "./YtComments";

export type YtTab = "comments" | "transcripts";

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
          Lấy bình luận gần đây của một kênh YouTube, và lấy lời thoại video để trích bài học.
        </div>
      </div>
      <nav className="subnav" aria-label="Mục trong YouTube">
        {sub("comments", "Bình luận")}
        {sub("transcripts", "Lời thoại")}
      </nav>
      {tab === "comments" ? <YtComments /> : <Videos />}
    </main>
  );
}
