// PPTX board shortcuts: which key does what, in the two styles a person can pick (피그마식 /
// 파워포인트식). Keys are matched by e.code (the physical key), so they work the same while the
// keyboard is set to 한글 — e.key would be "ㅍ" for V then, which is why letter keys used to do nothing.
// The chosen style is kept in localStorage (this device) and shared live across open screens.
import { useSyncExternalStore } from "react";
import type { Tool } from "./canvasMath";

export type KeyStyle = "figma" | "ppt";

const STORE = "prism.pptx.keyStyle";
const listeners = new Set<() => void>();

export function getKeyStyle(): KeyStyle {
  try {
    return localStorage.getItem(STORE) === "ppt" ? "ppt" : "figma";
  } catch {
    return "figma";
  }
}

export function setKeyStyle(s: KeyStyle) {
  try {
    localStorage.setItem(STORE, s);
  } catch {
    /* private mode: kept for this run only */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === STORE && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useKeyStyle(): [KeyStyle, (s: KeyStyle) => void] {
  return [useSyncExternalStore(subscribe, getKeyStyle, () => "figma" as KeyStyle), setKeyStyle];
}

export const KEY_STYLES: { id: KeyStyle; label: string; note: string }[] = [
  { id: "figma", label: "피그마식", note: "V 선택 · R 사각형 · O 원 · T 글자 · L 선처럼 한 글자로 도구를 바꿔요" },
  { id: "ppt", label: "파워포인트식", note: "⌘⇧> 글자 크게 · ⌘M 새 장 · F5 발표처럼 파워포인트 단축키를 써요" },
];

export type Action =
  | { do: "undo" }
  | { do: "redo" }
  | { do: "copy" }
  | { do: "cut" }
  | { do: "paste" }
  | { do: "paintCopy" }
  | { do: "paintPaste" }
  | { do: "selectAll" }
  | { do: "duplicate" }
  | { do: "delete" }
  | { do: "nudge"; dx: number; dy: number; big: boolean }
  | { do: "escape" }
  | { do: "edit" }
  | { do: "group"; frame?: boolean }
  | { do: "ungroup" }
  | { do: "arrange"; how: "front" | "back" | "forward" | "backward" }
  | { do: "bold" }
  | { do: "italic" }
  | { do: "underline" }
  | { do: "fontSize"; step: 1 | -1 }
  | { do: "tool"; tool: Tool }
  | { do: "fit" }
  | { do: "zoom"; factor: number }
  | { do: "newSlide" }
  | { do: "present"; fromHere: boolean }
  | { do: "help" };

const TOOL_KEYS: Record<string, Tool> = { KeyV: "select", KeyT: "text", KeyR: "rect", KeyO: "ellipse", KeyL: "line" };
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** the action a key press asks for in this style, or null (the key is left alone) */
export function actionFor(e: KeyboardEvent, style: KeyStyle, notTyping = false): Action | null {
  if (e.isComposing && !notTyping) return null;
  const mod = IS_MAC ? e.metaKey : e.ctrlKey;
  const shift = e.shiftKey;
  const alt = e.altKey;
  const code = e.code;

  if (code === "F5" && !mod) return { do: "present", fromHere: shift };
  if (e.key === "Escape") return { do: "escape" };

  if (mod) {
    switch (code) {
      case "KeyZ":
        return alt ? null : { do: shift ? "redo" : "undo" };
      case "KeyY":
        return { do: "redo" };
      case "KeyC":
        // ⌥⌘C 서식 복사 (붓을 켜요)
        if (alt && !shift) return { do: "paintCopy" };
        return shift || alt ? null : { do: "copy" };
      case "KeyX":
        return shift || alt ? null : { do: "cut" };
      case "KeyV":
        // ⌥⌘V 서식 붙여넣기 (복사한 서식을 고른 도형에 바로 입혀요)
        if (alt && !shift) return { do: "paintPaste" };
        return shift || alt ? null : { do: "paste" };
      case "KeyA":
        return shift || alt ? null : { do: "selectAll" };
      case "KeyD":
        return shift || alt ? null : { do: "duplicate" };
      case "KeyG":
        // ⌘G 묶기 · ⇧⌘G 풀기 (both); 피그마식 ⌘⌥G 프레임으로 묶기, 파워포인트식 ⌘⌥G / ⇧⌘⌥G (Mac PowerPoint)
        if (alt && !shift) return style === "figma" ? { do: "group", frame: true } : { do: "group" };
        return { do: shift ? "ungroup" : "group" };
      case "BracketRight":
        return { do: "arrange", how: shift ? "front" : "forward" };
      case "BracketLeft":
        return { do: "arrange", how: shift ? "back" : "backward" };
      case "KeyB":
        return shift || alt ? null : { do: "bold" };
      case "KeyI":
        return shift || alt ? null : { do: "italic" };
      case "KeyU":
        return shift || alt ? null : { do: "underline" };
      case "Period":
        return shift ? { do: "fontSize", step: 1 } : null;
      case "Comma":
        return shift ? { do: "fontSize", step: -1 } : null;
      case "Equal":
      case "NumpadAdd":
        return { do: "zoom", factor: 1.25 };
      case "Minus":
      case "NumpadSubtract":
        return { do: "zoom", factor: 1 / 1.25 };
      case "KeyM":
        return style === "ppt" && !shift && !alt ? { do: "newSlide" } : null;
    }
    return null;
  }
  if (e.ctrlKey || e.metaKey) return null;

  if (e.key === "Delete" || e.key === "Backspace") return { do: "delete" };
  if (e.key.startsWith("Arrow")) {
    const dx = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    const dy = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    return { do: "nudge", dx, dy, big: shift };
  }
  if (e.key === "Enter") return { do: "edit" };
  if (e.key === "?" || (code === "Slash" && shift)) return { do: "help" };
  if (shift && code === "Digit1") return { do: "fit" };
  if (style === "figma" && !shift && !alt && TOOL_KEYS[code]) return { do: "tool", tool: TOOL_KEYS[code] };
  return null;
}

const M = IS_MAC ? "⌘" : "Ctrl+";
const S = IS_MAC ? "⇧" : "Shift+";
const A = IS_MAC ? "⌥" : "Alt+";

/** the help list: [keys, what it does] in groups */
export function shortcutList(style: KeyStyle): { title: string; rows: [string, string][] }[] {
  const common: [string, string][] = [
    [`${M}Z`, "되돌리기"],
    [`${S}${M}Z`, "다시 하기"],
    [`${M}C · ${M}X · ${M}V`, "복사 · 잘라내기 · 붙여넣기"],
    [`${M}D`, "복제"],
    [`${A}${M}C · ${A}${M}V`, "서식 복사 · 서식 붙여넣기"],
    [`${M}A`, "이 장의 모두 선택"],
    ["Delete", "지우기"],
    ["← ↑ → ↓", `조금씩 옮기기 (${S} 크게)`],
    [`${M}G · ${S}${M}G`, "묶기 · 풀기"],
    [`${M}] · ${M}[`, `앞으로 · 뒤로 (${S} 맨 앞 · 맨 뒤)`],
    [`${M}B · ${M}I · ${M}U`, "굵게 · 기울임 · 밑줄"],
    [`${S}${M}> · ${S}${M}<`, "글자 크게 · 작게"],
    ["Enter", "글자 고치기"],
    ["Esc", "선택 풀기"],
  ];
  const view: [string, string][] = [
    [`${M}+ · ${M}−`, "확대 · 축소"],
    [`${S}1`, "모든 슬라이드 보기"],
    ["Space + 끌기", "화면 옮기기"],
    [`F5 · ${S}F5`, "처음부터 · 이 장부터 발표"],
    ["?", "이 도움말"],
  ];
  if (style === "figma")
    return [
      { title: "도구 (한 글자)", rows: [["V", "선택"], ["T", "글자"], ["R", "사각형"], ["O", "원"], ["L", "선"], [`${A}${M}G`, "프레임(그룹)으로 묶기"]] },
      { title: "편집", rows: common },
      { title: "보기", rows: view },
    ];
  return [
    { title: "파워포인트식", rows: [[`${S}${M}> · ${S}${M}<`, "글자 크게 · 작게"], [`${M}M`, "새 슬라이드"], [`${M}D`, "복제"], [`${M}G · ${S}${M}G`, "묶기 · 풀기"], ["F5", "발표"]] },
    { title: "편집", rows: common.filter(([k]) => k !== `${M}D` && !k.startsWith(`${M}G`) && !k.startsWith(`${S}${M}>`)) },
    { title: "보기", rows: view },
  ];
}
