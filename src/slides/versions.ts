// Prism Slides 이전 버전: 저장할 때마다(그리고 AI가 바꾸기 전에) 작업 폴더의 `.prism-history/<파일>/`에 사본을 남기고,
// '이전 버전 보기' 창에서 골라 되돌린다. 사본은 Rust(folders.rs)가 쓰고 지운다 (파일당 최근 50개).
import { call } from "../lib/transport";
import type { MenuItem } from "../engines/pptx/ToolMenu";

export type VersionTag = "save" | "open" | "ai" | "ai-after" | "restore" | "restored";
export interface FileVersion {
  id: string;
  at: number;
  tag: VersionTag;
  size: number;
}

export const history = {
  /** `tag` "outside": AI(바깥)가 바꾼 내용 — 바로 전 사본이 'AI가 바꾸기 전'으로 표시된다 */
  keep: (folder: string, name: string, b64: string, tag: VersionTag | "outside") =>
    call<FileVersion | null>("slides_history_keep", { folder, name, b64, tag }),
  list: (folder: string, name: string) => call<FileVersion[]>("slides_history_list", { folder, name }),
  read: (folder: string, name: string, id: string) => call<string>("slides_history_read", { folder, name, id }),
};

/** 화면에 보이는 이름표 */
export const TAG_LABEL: Record<VersionTag, string> = {
  save: "저장",
  open: "열 때",
  ai: "AI가 바꾸기 전",
  "ai-after": "AI가 바꾼 뒤",
  restore: "되돌리기 전",
  restored: "되돌린 버전",
};

/** "오늘 14:05:12" · "어제 09:00" · "12월 1일 18:30" */
export function whenLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const t = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date(now)) - day(d)) / 86400000);
  if (diff === 0) return `오늘 ${t}:${String(d.getSeconds()).padStart(2, "0")}`;
  if (diff === 1) return `어제 ${t}`;
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${t}`;
}

// ── '파일' 메뉴(DeckEditor)에서 창 열기: SlidesWorkArea가 떠 있을 때만 항목이 보인다 ──
let opener: (() => void) | null = null;
export function setHistoryOpener(fn: (() => void) | null) {
  opener = fn;
}
/** DeckEditor 파일 메뉴에 넣는 항목 (Prism Slides가 아니면 빈 목록) */
export function slidesHistoryItems(): MenuItem[] {
  const open = opener;
  return open ? [{ label: "이전 버전 보기…", title: "자동 저장된 지난 버전을 보고 되돌려요", sep: true, run: open }] : [];
}
