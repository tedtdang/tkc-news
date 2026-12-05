import { useEffect, useState } from "react";
import { saveAiSettings, type AiSettings } from "../lib/api";
import {
  deleteWebLLMModel,
  isLocalEngine,
  isWebLLMDownloaded,
  loadWebLLM,
  ollamaBase,
  ollamaModels,
  setOllamaBase,
  webgpuSupport,
  WEBLLM_MODELS,
  type LocalEngine,
} from "../lib/localAi";

const APP_ORIGIN = typeof window !== "undefined" ? window.location.origin : "https://tedtdang.github.io";

/** Chọn AI chạy trên máy (không cần API key): trong trình duyệt hoặc qua Ollama. */
export default function LocalModelPicker({
  settings,
  reload,
  onMsg,
}: {
  settings: AiSettings;
  reload: () => void;
  onMsg: (m: { kind: "ok" | "err"; text: string } | null) => void;
}) {
  const [engine, setEngine] = useState<LocalEngine>(isLocalEngine(settings.provider) ? settings.provider : "webllm");
  const active = isLocalEngine(settings.provider);

  async function use(kind: LocalEngine, model: string) {
    try {
      await saveAiSettings({ ...settings, provider: kind, model });
      onMsg({ kind: "ok", text: `Từ giờ kỹ năng chạy bằng AI trên máy: ${model}.` });
      reload();
    } catch (e) {
      onMsg({ kind: "err", text: (e as Error).message });
    }
  }

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12, borderColor: active ? "var(--blue-line)" : undefined }}>
      <div className="row between">
        <h2>AI chạy trên máy (không cần API key)</h2>
        {active && <span className="tag green">● Đang dùng · {settings.model}</span>}
      </div>
      <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
        Miễn phí, nội dung không gửi tới hãng AI nào. Chất lượng thấp hơn Gemini/Claude và tốc độ tùy máy. Phải mở app trong lúc chạy.
      </p>
      <div className="seg" role="group" aria-label="Cách chạy trên máy" style={{ alignSelf: "flex-start" }}>
        <button aria-pressed={engine === "webllm"} onClick={() => setEngine("webllm")}>
          Trong trình duyệt
        </button>
        <button aria-pressed={engine === "ollama"} onClick={() => setEngine("ollama")}>
          Ollama trên máy tính
        </button>
      </div>
      {engine === "webllm" ? <WebLLMPanel settings={settings} onUse={(m) => use("webllm", m)} onMsg={onMsg} /> : <OllamaPanel settings={settings} onUse={(m) => use("ollama", m)} />}
    </section>
  );
}

function WebLLMPanel({ settings, onUse, onMsg }: { settings: AiSettings; onUse: (model: string) => void; onMsg: (m: { kind: "ok" | "err"; text: string } | null) => void }) {
  const [support, setSupport] = useState<{ ok: boolean; reason?: string } | null>(null);
  const [model, setModel] = useState<string>(settings.provider === "webllm" ? settings.model : WEBLLM_MODELS[0].id);
  const [cached, setCached] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<{ p: number; text: string } | null>(null);

  const refreshCache = () =>
    Promise.all(WEBLLM_MODELS.map(async (m) => [m.id, await isWebLLMDownloaded(m.id)] as const)).then((xs) => setCached(Object.fromEntries(xs)));
  useEffect(() => {
    webgpuSupport().then(setSupport);
    refreshCache();
  }, []);

  async function download() {
    setProgress({ p: 0, text: "Đang bắt đầu…" });
    try {
      await loadWebLLM(model, (p, text) => setProgress({ p, text }));
      setProgress(null);
      await refreshCache();
      onUse(model);
    } catch (e) {
      setProgress(null);
      onMsg({ kind: "err", text: `Không tải được mô hình: ${(e as Error).message}` });
    }
  }

  async function remove(id: string) {
    if (!confirm("Xóa mô hình này khỏi trình duyệt để giải phóng dung lượng?")) return;
    await deleteWebLLMModel(id).catch(() => {});
    refreshCache();
  }

  const isCurrent = settings.provider === "webllm" && settings.model === model;

  return (
    <>
      {support && !support.ok && <div className="notice err small">{support.reason}</div>}
      <div className="model-list" role="radiogroup" aria-label="Mô hình chạy trong trình duyệt">
        {WEBLLM_MODELS.map((m) => (
          <label key={m.id} className={`model${model === m.id ? " on" : ""}`}>
            <input type="radio" name="webllm-model" checked={model === m.id} onChange={() => setModel(m.id)} />
            <span>
              <b>{m.name}</b>
              <span className="small">{m.note}</span>
              <span className="small muted">
                Tải khoảng {m.gb} GB · {cached[m.id] ? "đã tải về máy ✓" : "chưa tải"}
              </span>
              {cached[m.id] && (
                <button type="button" className="linkbtn small" onClick={() => remove(m.id)}>
                  Xóa khỏi máy
                </button>
              )}
            </span>
          </label>
        ))}
      </div>
      {progress && (
        <>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={1} aria-valuenow={progress.p}>
            <span style={{ width: `${Math.round(progress.p * 100)}%` }} />
          </div>
          <div className="small muted">{progress.text}</div>
        </>
      )}
      <div className="row">
        <button className="btn primary" disabled={!support?.ok || !!progress || (isCurrent && cached[model])} onClick={download}>
          {!cached[model] ? "Tải mô hình này về máy" : isCurrent ? "Đang dùng mô hình này" : "Dùng mô hình này"}
        </button>
        <span className="small muted">Lần đầu tải mất vài phút tùy mạng; các lần sau dùng lại bản đã tải.</span>
      </div>
    </>
  );
}

function OllamaPanel({ settings, onUse }: { settings: AiSettings; onUse: (model: string) => void }) {
  const [base, setBase] = useState(ollamaBase());
  const [models, setModels] = useState<{ id: string; name: string; gb: number }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [model, setModel] = useState(settings.provider === "ollama" ? settings.model : "");
  const [checking, setChecking] = useState(false);

  async function check() {
    setChecking(true);
    setError(null);
    setOllamaBase(base);
    try {
      const ms = await ollamaModels(base);
      setModels(ms);
      if (!model && ms[0]) setModel(ms[0].id);
    } catch (e) {
      setModels(null);
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }
  useEffect(() => {
    check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isCurrent = settings.provider === "ollama" && settings.model === model;

  return (
    <>
      <div className="row">
        <input className="input" aria-label="Địa chỉ Ollama" value={base} onChange={(e) => setBase(e.target.value)} style={{ flex: "1 1 240px", fontFamily: "ui-monospace, monospace" }} />
        <button className="btn" onClick={check} disabled={checking}>
          {checking ? "Đang kiểm tra…" : "Kiểm tra kết nối"}
        </button>
      </div>
      {error && <div className="notice err small">{error}</div>}
      {models && models.length === 0 && <div className="notice info small">Ollama đang chạy nhưng chưa có mô hình nào. Tải một mô hình theo hướng dẫn bên dưới.</div>}
      {models && models.length > 0 && (
        <>
          <div className="model-list" role="radiogroup" aria-label="Mô hình Ollama">
            {models.map((m) => (
              <label key={m.id} className={`model${model === m.id ? " on" : ""}`}>
                <input type="radio" name="ollama-model" checked={model === m.id} onChange={() => setModel(m.id)} />
                <span>
                  <b>{m.name}</b>
                  <span className="small muted">{m.gb} GB</span>
                </span>
              </label>
            ))}
          </div>
          <div>
            <button className="btn primary" disabled={!model || isCurrent} onClick={() => onUse(model)}>
              {isCurrent ? "Đang dùng mô hình này" : "Dùng mô hình này"}
            </button>
          </div>
        </>
      )}
      <details className="ai-out" open={!models}>
        <summary>
          <b>Hướng dẫn cài Ollama (một lần)</b>
        </summary>
        <ol style={{ margin: "10px 0 0", paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8, lineHeight: 1.55 }}>
          <li>
            Tải và cài Ollama ở{" "}
            <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">
              ollama.com/download
            </a>
            .
          </li>
          <li>
            Mở <b>Command Prompt</b> (Windows) hoặc <b>Terminal</b> (Mac), tải một mô hình đọc được tiếng Việt, ví dụ:
            <pre className="code" style={{ margin: "6px 0 0", padding: 8 }}>ollama pull qwen3:8b</pre>
            Máy yếu hơn thì dùng <span className="code">qwen3:4b</span>. Danh sách mô hình ở{" "}
            <a href="https://ollama.com/library" target="_blank" rel="noopener noreferrer">
              ollama.com/library
            </a>
            .
          </li>
          <li>
            Cho phép trang này gọi Ollama. Chạy lệnh sau một lần, rồi <b>thoát hẳn Ollama và mở lại</b>:
            <div className="small muted" style={{ marginTop: 6 }}>Windows:</div>
            <pre className="code" style={{ margin: "4px 0 0", padding: 8 }}>setx OLLAMA_ORIGINS "{APP_ORIGIN}"</pre>
            <div className="small muted" style={{ marginTop: 6 }}>Mac:</div>
            <pre className="code" style={{ margin: "4px 0 0", padding: 8 }}>launchctl setenv OLLAMA_ORIGINS "{APP_ORIGIN}"</pre>
          </li>
          <li>Quay lại đây, bấm <b>Kiểm tra kết nối</b>. Nếu trình duyệt hỏi quyền truy cập thiết bị trong mạng nội bộ, chọn <b>Cho phép</b>.</li>
        </ol>
      </details>
    </>
  );
}
