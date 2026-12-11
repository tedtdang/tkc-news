// Lưu file lên Google Drive của chính người dùng (đăng nhập Google ngay trong trình duyệt).
// Chỉ xin quyền "drive.file": app chỉ thấy và sửa được những file do chính app tạo ra.
import { googleClientId } from "./api";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const ROOT_FOLDER = "TKC News";

type TokenClient = { requestAccessToken: (o?: { prompt?: string }) => void };
declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            callback: (r: { access_token?: string; expires_in?: number; error?: string; error_description?: string }) => void;
            error_callback?: (e: { type?: string; message?: string }) => void;
          }) => TokenClient;
        };
      };
    };
  }
}

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisLoading = null;
      reject(new Error("Không tải được phần đăng nhập Google. Kiểm tra mạng rồi thử lại."));
    };
    document.head.appendChild(s);
  });
  return gisLoading;
}

let token: { value: string; until: number } | null = null;

async function getToken(): Promise<string> {
  if (token && token.until > Date.now() + 60_000) return token.value;
  const clientId = await googleClientId();
  if (!clientId) {
    throw new Error("Chưa cài Google Drive cho app. Quản trị viên vào Cài đặt → Google Drive để nhập Google OAuth Client ID.");
  }
  await loadGis();
  return await new Promise<string>((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => {
        if (!r.access_token) {
          reject(new Error(r.error_description || r.error || "Google không cho phép truy cập Drive."));
          return;
        }
        token = { value: r.access_token, until: Date.now() + (r.expires_in ?? 3600) * 1000 };
        resolve(r.access_token);
      },
      error_callback: (e) =>
        reject(new Error(e.type === "popup_closed" ? "Bạn đã đóng cửa sổ đăng nhập Google." : e.type === "popup_failed_to_open" ? "Trình duyệt chặn cửa sổ đăng nhập Google. Cho phép cửa sổ bật lên (pop-up) rồi thử lại." : e.message || "Đăng nhập Google không thành công.")),
    });
    client.requestAccessToken({ prompt: token ? "" : undefined });
  });
}

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const t = await getToken();
  const r = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) token = null;
    const msg: string = body?.error?.message ?? `Google Drive báo lỗi ${r.status}`;
    throw new Error(/has not been used|is disabled/i.test(msg) ? "Project Google Cloud chưa bật Google Drive API. Quản trị viên vào Google Cloud Console → APIs & Services → Library, tìm “Google Drive API” và bấm Enable." : msg);
  }
  return body as T;
}

const folderCache = new Map<string, string>();

/** Tìm hoặc tạo thư mục (do app tạo) theo đường dẫn, VD ["TKC News", "Bình luận YouTube"]. */
async function ensureFolder(path: string[]): Promise<string> {
  let parent = "root";
  for (const name of path) {
    const key = `${parent}/${name}`;
    const cached = folderCache.get(key);
    if (cached) {
      parent = cached;
      continue;
    }
    const q = `name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false and '${parent}' in parents`;
    const found = await api<{ files: { id: string }[] }>(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`);
    let id = found.files[0]?.id;
    if (!id) {
      const made = await api<{ id: string }>("https://www.googleapis.com/drive/v3/files?fields=id", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parent] }),
      });
      id = made.id;
    }
    folderCache.set(key, id);
    parent = id;
  }
  return parent;
}

/**
 * Tải nội dung lên Drive. `as` = "sheet" (từ CSV) hoặc "doc" (từ HTML) để Google tự chuyển thành
 * Google Sheets / Google Docs. Trả về link mở file.
 */
export async function saveToDrive(opts: { folder: string | string[]; name: string; content: string; as: "sheet" | "doc" }): Promise<string> {
  const folderId = await ensureFolder([ROOT_FOLDER, ...(Array.isArray(opts.folder) ? opts.folder : [opts.folder])]);
  const meta = {
    name: opts.name,
    parents: [folderId],
    mimeType: opts.as === "sheet" ? "application/vnd.google-apps.spreadsheet" : "application/vnd.google-apps.document",
  };
  const srcType = opts.as === "sheet" ? "text/csv" : "text/html";
  const boundary = "tkc" + Math.random().toString(36).slice(2);
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: ${srcType}; charset=UTF-8\r\n\r\n${opts.content}\r\n--${boundary}--`;
  const r = await api<{ id: string; webViewLink?: string }>(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink",
    { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body },
  );
  return r.webViewLink ?? `https://drive.google.com/open?id=${r.id}`;
}
