// deckcraft's web build (pptx), driven through `window.deckcraft` inside its frame
// (docs/engines-deckcraft.md, branch prism/c217/t-23). The frame runs with `?host=parent`: a save
// then hands the file to this page instead of downloading it, and that save is what clears the
// engine's unsaved mark. Opening puts the bytes in a new tab, so a reload closes the old one first.
import { api } from "../lib/api";
import { fromBase64, toBase64 } from "./bytes";
import type { EngineDef } from "./types";

export interface DeckcraftApi {
  execute(command: string, params?: object): Promise<unknown>;
  docInspect(params?: object): Promise<unknown>;
  /** UI state; `window` [w, h] and `slideRect` [x, y, w, h] are in the engine's points */
  uiInspect(params?: object): Promise<unknown>;
  /** the whole engine screen: base64 PNG in `png` (or `data`) with its pixel size */
  screenshot(params?: object): Promise<unknown>;
}

export const apiOf = (frame: Window): DeckcraftApi | undefined => (frame as Window & { deckcraft?: DeckcraftApi }).deckcraft;

/** the file name each frame was loaded with */
const names = new WeakMap<Window, string>();

function need(frame: Window): DeckcraftApi {
  const dc = apiOf(frame);
  if (!dc) throw new Error("편집 엔진이 아직 준비되지 않았어요");
  return dc;
}

/** The web build draws text only with its own fonts (Inter, BIZ UDPGothic: no Hangul), so Korean
 * came out as boxes. This computer's Korean fonts (Apple SD Gothic Neo, 맑은 고딕, 나눔고딕…) are
 * read once by the app and added to each frame with `font.add` before its first file opens; any
 * text a slide's own font can't draw then falls back to them. A failure only leaves the boxes. */
let koreanFonts: Promise<{ name: string; b64: string }[]> | undefined;
const fontsAdded = new WeakSet<Window>();

async function addKoreanFonts(frame: Window, dc: DeckcraftApi): Promise<void> {
  if (fontsAdded.has(frame)) return;
  fontsAdded.add(frame);
  koreanFonts ??= api.koreanFonts().catch(() => {
    koreanFonts = undefined; // try again with the next frame
    return [];
  });
  for (const f of await koreanFonts) {
    // "already added" (same face twice) and an engine without font.add are both fine
    await dc.execute("font.add", { data: f.b64 }).catch(() => undefined);
  }
}

/** `.deckcraft` keeps the native format; a PowerPoint name saves as .pptx */
const formatOf = (name: string) => (name.toLowerCase().endsWith(".deckcraft") ? "deckcraft" : "pptx");

export const deckcraft: EngineDef = {
  id: "deckcraft",
  label: "DeckCraft",
  icon: "📊",
  verb: "만드는 중",
  exts: [".pptx", ".deckcraft"],
  url: "/engines/deckcraft/index.html?host=parent",

  ready: (frame) => typeof apiOf(frame)?.execute === "function",

  async load(frame, bytes, name) {
    const dc = need(frame);
    await addKoreanFonts(frame, dc);
    // nothing to close on the first load; later loads replace the copy shown
    await dc.execute("file.close").catch(() => undefined);
    await dc.execute("file.openBytes", { name, data: toBase64(bytes) });
    names.set(frame, name);
  },

  async save(frame) {
    const dc = need(frame);
    const name = names.get(frame);
    if (!name) throw new Error("열린 파일 이름을 알 수 없어요");
    const out = (await dc.execute("file.saveBytes", { format: formatOf(name) })) as { data: string };
    // Save with no path goes to the page (?host=parent) and clears the unsaved mark. The page
    // ignores the copy it gets: the bytes above are the ones returned.
    await dc.execute("file.save", {});
    return fromBase64(out.data);
  },

  async isDirty(frame) {
    const doc = (await need(frame).docInspect({})) as { dirty?: boolean } | null;
    return !!doc?.dirty;
  },
};
