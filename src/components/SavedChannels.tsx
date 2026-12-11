import { useEffect, useState } from "react";
import {
  deleteSavedChannel,
  latestVideos,
  listSavedChannels,
  saveChannel,
  updateSavedChannel,
  type LatestVideos,
  type SavedChannel,
} from "../lib/api";

/**
 * Kênh YouTube đã lưu: mỗi kênh có số video mới nhất cần lấy (mặc định 1, đổi được).
 * Bấm “Lấy” thì đưa các video đó vào danh sách lời thoại.
 */
export default function SavedChannels({
  busy,
  onVideos,
}: {
  busy: boolean;
  onVideos: (r: LatestVideos, channelName: string) => Promise<void>;
}) {
  const [channels, setChannels] = useState<SavedChannel[]>([]);
  const [input, setInput] = useState("");
  const [count, setCount] = useState(1);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () => listSavedChannels().then(setChannels).catch((e) => setError(e.message));
  useEffect(() => {
    reload();
  }, []);

  async function add() {
    const url = input.trim();
    if (!url) return;
    setWorking("add");
    setError(null);
    try {
      // Kiểm tra kênh có thật và lấy tên kênh (chỉ hỏi 1 video cho nhẹ).
      const r = await latestVideos(url, 1);
      await saveChannel(r.channel.title, url, count);
      setInput("");
      setCount(1);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(null);
    }
  }

  async function fetchFor(c: SavedChannel) {
    setWorking(c.id);
    setError(null);
    try {
      await onVideos(await latestVideos(c.url, c.video_count), c.name);
    } catch (e) {
      setError(`${c.name}: ${(e as Error).message}`);
    } finally {
      setWorking(null);
    }
  }

  async function fetchAll() {
    for (const c of channels) await fetchFor(c);
  }

  async function changeCount(c: SavedChannel, n: number) {
    const v = Math.max(1, Math.min(50, Math.round(n) || 1));
    setChannels((xs) => xs.map((x) => (x.id === c.id ? { ...x, video_count: v } : x)));
    await updateSavedChannel(c.id, { video_count: v }).catch((e) => setError(e.message));
  }

  async function remove(c: SavedChannel) {
    if (!confirm(`Bỏ kênh “${c.name}” khỏi danh sách đã lưu?`)) return;
    await deleteSavedChannel(c.id).catch((e) => setError(e.message));
    await reload();
  }

  const disabled = busy || working !== null;

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="row between">
        <h2>Kênh đã lưu</h2>
        {channels.length > 1 && (
          <button className="btn sm" disabled={disabled} onClick={fetchAll}>
            Lấy video mới cho mọi kênh
          </button>
        )}
      </div>

      {channels.length > 0 && (
        <div className="saved-channels">
          {channels.map((c) => (
            <div key={c.id} className="saved-channel">
              <a href={c.url.startsWith("http") ? c.url : `https://www.youtube.com/${c.url}`} target="_blank" rel="noopener noreferrer" className="name" title={c.url}>
                {c.name}
              </a>
              <label className="row small" style={{ gap: 6, flexWrap: "nowrap" }}>
                <span>Số video mới nhất</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={50}
                  style={{ width: 70, minHeight: 36 }}
                  aria-label={`Số video mới nhất của ${c.name}`}
                  value={c.video_count}
                  onChange={(e) => e.target.value !== "" && changeCount(c, Number(e.target.value))}
                />
              </label>
              <button className="btn sm primary" disabled={disabled} onClick={() => fetchFor(c)}>
                {working === c.id ? "Đang lấy…" : `Lấy ${c.video_count} video`}
              </button>
              <button className="btn sm danger" disabled={disabled} onClick={() => remove(c)}>
                Bỏ
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="row" style={{ alignItems: "flex-end" }}>
        <label className="field" style={{ flex: "1 1 280px" }}>
          Lưu thêm kênh
          <input
            className="input"
            placeholder="Link kênh (youtube.com/@tenkenh) hoặc @tenkenh"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !disabled && add()}
          />
        </label>
        <label className="field">
          Số video mới nhất
          <input className="input" type="number" min={1} max={50} style={{ width: 90 }} value={count} onChange={(e) => e.target.value !== "" && setCount(Math.max(1, Math.min(50, Math.round(Number(e.target.value)) || 1)))} />
        </label>
        <button className="btn" disabled={disabled || !input.trim()} onClick={add}>
          {working === "add" ? "Đang kiểm tra…" : "Lưu kênh"}
        </button>
      </div>
      {error && <div className="notice err">{error}</div>}
    </section>
  );
}
