// 슬라이드에 끌어다 놓기 (T-220): 사진 파일·브라우저 사진·다른 앱의 글·.txt/.md를 놓은 자리에 넣는다.
//
// 맥 앱(Tauri/WKWebView)에서는 Tauri의 창 끌어놓기 처리가 밖에서 들어오는 끌기를 모두 받아서
// HTML `drop`이 오지 않는다. 그래서 두 길로 받는다:
//  · 데스크톱 앱: getCurrentWebview().onDragDropEvent 의 자리(물리 픽셀)와 경로 → Rust `drop_read`가
//    파일을 읽거나(경로가 있을 때) 맥의 끌기 대지에서 글·HTML·사진을 읽어 준다
//  · 브라우저(원격 접속·개발 화면): HTML dataTransfer
// 어느 쪽이든 DropStuff 하나로 모아 placeDrop이 한 번의 되돌리기 단계로 넣는다.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Box, Deck, Slide } from "./model.ts";
import { hitTop } from "./canvasMath.ts";

export interface DropImage {
  name: string;
  /** image/png, image/jpeg … */
  type: string;
  bytes: Uint8Array;
}

export interface DropStuff {
  images: DropImage[];
  /** 글상자로 넣을 글 (끌어온 글, .txt/.md 내용) */
  texts: string[];
  /** 넣지 못한 파일 이름 (안내용) */
  skipped: string[];
}

export const emptyStuff = (): DropStuff => ({ images: [], texts: [], skipped: [] });
export const hasStuff = (s: DropStuff) => s.images.length > 0 || s.texts.length > 0;

// ── 글 ──

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** HTML에서 글만: 줄 바뀌는 태그는 줄바꿈으로, 나머지 태그·스크립트·스타일은 버린다 */
export function htmlToText(html: string): string {
  const s = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre|section|article|header|footer)\s*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<\/t[dh]\s*>/gi, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
  return tidyText(s);
}

/** 줄 끝 공백·연속 빈 줄·앞뒤 빈 줄을 정리 (\r\n → \n) */
export function tidyText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t ]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

const MAX_TEXT = 5000;
const clip = (t: string) => (t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) + "…" : t);

/** 끌어온 글: text/plain이 있으면 그것, 없으면 HTML의 글만 */
export function pickText(plain?: string | null, html?: string | null): string {
  const p = tidyText(plain ?? "");
  if (p) return clip(p);
  return clip(html ? htmlToText(html) : "");
}

// ── 파일 종류 ──

const IMAGE_EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff", heic: "image/heic" };
const TEXT_EXT = new Set(["txt", "md", "markdown", "text"]);
const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();

/** 이름·MIME으로 본 종류: 사진·글·그 밖 */
export function fileKind(name: string, type = ""): "image" | "text" | "other" {
  if (type.startsWith("image/") || IMAGE_EXT[extOf(name)]) return "image";
  if (type === "text/plain" || type === "text/markdown" || TEXT_EXT.has(extOf(name))) return "text";
  return "other";
}

export const imageType = (name: string, type = "") => (type.startsWith("image/") ? type : (IMAGE_EXT[extOf(name)] ?? "image/png"));

/** 넣지 못한 파일들의 짧은 안내 (없으면 "") */
export function skippedNote(names: string[]): string {
  if (!names.length) return "";
  const first = names[0];
  return names.length === 1 ? `'${first}'은(는) 넣을 수 없어요 · 사진(png·jpg·gif·webp)이나 글(.txt·.md)만 넣을 수 있어요` : `'${first}' 외 ${names.length - 1}개는 넣을 수 없어요 · 사진이나 글(.txt·.md)만 넣을 수 있어요`;
}

// ── 놓을 자리 ──

const PT = 12700;
const FONT = 18 * PT;
const LINE = Math.round(FONT * 1.25);
const INSET = 91440;

/** 글 한 줄의 대략 폭 (EMU): 한글·한자 등 넓은 글자는 1em, 나머지는 0.55em */
const lineWidth = (l: string) => [...l].reduce((w, ch) => w + (/[ᄀ-ᇿ⺀-꓏가-힣豈-﫿＀-￯]/.test(ch) ? 1 : 0.55), 0) * FONT;

/** 새 글상자의 상자: 글 길이에 맞춘 폭(슬라이드 폭의 70%까지), 줄 수에 맞춘 높이, 놓은 점이 왼쪽 위 근처 */
export function textBox(text: string, slide: { width: number; height: number }, at?: { x: number; y: number }): Box {
  const lines = text.split("\n");
  const maxW = slide.width * 0.7;
  const minW = Math.min(maxW, 2 * 914400);
  const w = Math.max(minW, Math.min(maxW, Math.max(...lines.map(lineWidth)) + 2 * INSET + FONT));
  const inner = w - 2 * INSET;
  const rows = lines.reduce((n, l) => n + Math.max(1, Math.ceil(lineWidth(l) / inner)), 0);
  const h = rows * LINE + 2 * INSET;
  const p = at ?? { x: slide.width / 2 - w / 2, y: slide.height / 2 - h / 2 };
  const r = (n: number) => Math.round(n);
  // 작업대(슬라이드 밖)에 놓으면 놓은 그대로, 슬라이드 안이면 슬라이드 안에 머무르게
  if (p.x < 0 || p.y < 0 || p.x > slide.width || p.y > slide.height) return { x: r(p.x), y: r(p.y), w: r(w), h: r(h) };
  return { x: r(Math.max(0, Math.min(slide.width - w, p.x))), y: r(Math.max(0, Math.min(Math.max(0, slide.height - h), p.y))), w: r(w), h: r(h) };
}

/** 놓은 점 아래 글을 담을 수 있는 글상자 (그 끝에 이어 붙인다), 없으면 null */
export function textTargetAt(slide: Slide, at: { x: number; y: number }) {
  const s = hitTop(slide, at.x, at.y);
  return s && s.textable && !s.table && s.kind !== "group" ? s : null;
}

export interface PlacedPicture {
  bytes: Uint8Array;
  ext: "png" | "jpeg" | "gif";
  w: number;
  h: number;
}

/**
 * 모은 것을 슬라이드에 넣는다 (한 번의 되돌리기 단계). 사진은 미리 읽어 둔 것(pics)을 놓은 자리에
 * 조금씩 비껴 쌓고, 글은 글상자 위면 그 끝에 붙이고 아니면 새 글상자로. 새로 생긴·바뀐 도형 id를 돌려준다.
 */
export function placeDrop(
  deck: Deck,
  slideIndex: number,
  at: { x: number; y: number } | undefined,
  pics: PlacedPicture[],
  texts: string[],
  pictureBox: (px: { w: number; h: number }, slide: { width: number; height: number }, at?: { x: number; y: number }) => Box,
): number[] {
  const s = deck.slides()[slideIndex];
  const body = texts.map(tidyText).filter(Boolean);
  if (!s || (!pics.length && !body.length)) return [];
  const ids: number[] = [];
  const step = 190500;
  deck.batch(() => {
    const c = at ?? { x: s.width / 2, y: s.height / 2 };
    pics.forEach((p, i) => {
      ids.push(deck.addPicture(slideIndex, p.bytes, p.ext, pictureBox(p, s, { x: c.x + i * step, y: c.y + i * step })));
    });
    if (!body.length) return;
    const text = body.join("\n\n");
    const target = at && !pics.length ? textTargetAt(s, at) : null;
    if (target) {
      deck.setText(slideIndex, target.id, target.text ? `${target.text}\n${text}` : text);
      ids.push(target.id);
      return;
    }
    const o = pics.length * step;
    const b = textBox(text, s, at ? { x: at.x + o, y: at.y + o } : undefined);
    ids.push(deck.addShape(slideIndex, "text", b, text));
  });
  return ids;
}

// ── 브라우저: HTML dataTransfer ──

/** 바깥에서 들어오는 끌기인가 (우리 화면 안의 끌기 — 장 순서 바꾸기 등 — 는 아님) */
export function isOutsideDrag(types: readonly string[]): boolean {
  if (internalDrag) return false;
  if (types.some((t) => t.startsWith("text/x-prism"))) return false;
  return types.includes("Files") || types.includes("text/plain") || types.includes("text/html") || types.includes("text/uri-list");
}

async function fetchImage(url: string): Promise<DropImage | null> {
  if (!/^(https?:|data:image\/)/i.test(url)) return null;
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    if (!res.ok || !blob.type.startsWith("image/")) return null;
    return { name: url.split("/").pop()?.split("?")[0] || "사진", type: blob.type, bytes: new Uint8Array(await blob.arrayBuffer()) };
  } catch {
    return null; // 다른 사이트가 막으면 (CORS) 못 받는다
  }
}

/** HTML 드롭에서 넣을 것 모으기 */
export async function stuffFromDataTransfer(dt: DataTransfer): Promise<DropStuff> {
  const out = emptyStuff();
  const files = Array.from(dt.files ?? []);
  // dataTransfer는 이벤트가 끝나면 비므로 글은 먼저 읽어 둔다
  const plain = dt.getData("text/plain");
  const html = dt.getData("text/html");
  const uri = dt.getData("text/uri-list").split("\n").find((l) => l && !l.startsWith("#"))?.trim() ?? "";
  if (files.length) {
    for (const f of files) {
      const k = fileKind(f.name, f.type);
      if (k === "image") out.images.push({ name: f.name, type: imageType(f.name, f.type), bytes: new Uint8Array(await f.arrayBuffer()) });
      else if (k === "text") out.texts.push(clip(tidyText(await f.text())));
      else out.skipped.push(f.name);
    }
    return out;
  }
  // 브라우저에서 끌어온 사진: <img src> 또는 사진 주소
  const src = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(html)?.[1] ?? (/\.(png|jpe?g|gif|webp)(\?|$)/i.test(uri) ? uri : "");
  if (src) {
    const img = await fetchImage(src.replace(/&amp;/g, "&"));
    if (img) {
      out.images.push(img);
      return out;
    }
  }
  const t = pickText(plain, html);
  if (t) out.texts.push(t);
  return out;
}

// ── 데스크톱 앱: Tauri 끌어놓기 이벤트 ──

interface RustDrop {
  items: { kind: "image" | "text" | "skip"; name: string; mime?: string; b64?: string; text?: string }[];
  text: string | null;
  html: string | null;
}

const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Rust drop_read의 답을 DropStuff로 */
export function stuffFromRust(r: RustDrop): DropStuff {
  const out = emptyStuff();
  for (const it of r.items) {
    if (it.kind === "image" && it.b64) out.images.push({ name: it.name, type: imageType(it.name, it.mime), bytes: fromB64(it.b64) });
    else if (it.kind === "text" && it.text != null) {
      const t = clip(tidyText(it.text));
      if (t) out.texts.push(t);
    } else if (it.kind === "skip") out.skipped.push(it.name);
  }
  if (!out.images.length && !r.items.length) {
    const t = pickText(r.text, r.html);
    if (t) out.texts.push(t);
  }
  return out;
}

/** 우리 화면 안에서 시작한 끌기(장 순서 바꾸기 등)가 진행 중인가: 그런 끌기는 밖에서 온 게 아니다 */
let internalDrag = false;
let watching = false;
function watchInternalDrags() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener("dragstart", () => (internalDrag = true), true);
  window.addEventListener("dragend", () => setTimeout(() => (internalDrag = false), 0), true);
  window.addEventListener("drop", () => setTimeout(() => (internalDrag = false), 0), true);
}

export const inDesktopApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * 데스크톱 앱의 끌어놓기를 듣는다. `over`: 끌기가 지나가는 화면 점(client 좌표, 창 밖이면 null),
 * `drop`: 놓은 점과 읽은 것. 듣기를 멈추는 함수를 돌려준다.
 */
export function listenDesktopDrops(handlers: { over(p: { clientX: number; clientY: number } | null): void; drop(p: { clientX: number; clientY: number }, read: () => Promise<DropStuff>): void }): () => void {
  if (!inDesktopApp()) return () => {};
  watchInternalDrags();
  let off: (() => void) | undefined;
  let gone = false;
  const toClient = (pos: { x: number; y: number }) => ({ clientX: pos.x / window.devicePixelRatio, clientY: pos.y / window.devicePixelRatio });
  void (async () => {
    const u = await getCurrentWebview().onDragDropEvent((ev) => {
      const p = ev.payload;
      if (internalDrag) return;
      if (p.type === "enter" || p.type === "over") handlers.over(toClient(p.position));
      else if (p.type === "leave") handlers.over(null);
      else if (p.type === "drop") {
        handlers.over(null);
        const paths = p.paths;
        handlers.drop(toClient(p.position), async () => stuffFromRust(await invoke<RustDrop>("drop_read", { paths })));
      }
    });
    if (gone) u();
    else off = u;
  })();
  return () => {
    gone = true;
    off?.();
  };
}

/** 사진 바이트 → readPicture가 읽을 Blob */
export const imageBlob = (img: DropImage) => new Blob([img.bytes as BlobPart], { type: img.type });

/** 놓을 자리 표시에 쓰는 글: 무엇을 끄는지 모를 때(앱)는 두루 */
export const DROP_HINT = "놓은 자리에 넣어요";

/** 한 줄 높이 (EMU), 테스트용 */
export const TEXT_LINE_EMU = LINE;
