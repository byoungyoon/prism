// A slide's own look: its background color (p:cSld/p:bg) and its transition (p:transition).
// Reading the transition is a pure function on the slide's root (model.ts calls it); writing goes
// through Deck._editSlide so each change is one undo step and only that slide's XML changes.
//
// Schema order kept so PowerPoint opens the file:
//   p:sld = cSld, clrMapOvr?, transition?, timing?, extLst?
//   p:cSld = bg?, spTree, …   ·   p:bgPr = (a fill), (an effect: a:effectLst)
import type { Deck } from "./model.ts";

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";

export type TransitionKind = "none" | "fade" | "push" | "wipe" | "cut" | "other";
/** which way the new slide moves (l: toward the left, coming in from the right) */
export type TransitionDir = "l" | "r" | "u" | "d";
export type TransitionSpeed = "fast" | "med" | "slow";

export interface Transition {
  kind: TransitionKind;
  dir: TransitionDir;
  speed: TransitionSpeed;
  /** how long it plays, ms */
  ms: number;
}

export const SPEED_MS: Record<TransitionSpeed, number> = { fast: 500, med: 750, slow: 1000 };
const KINDS: TransitionKind[] = ["fade", "push", "wipe", "cut"];

const kidsOf = (el: Element | null | undefined, local?: string): Element[] =>
  el ? Array.from(el.children).filter((c) => !local || c.localName === local) : [];
const kidOf = (el: Element | null | undefined, local: string) => kidsOf(el, local)[0] ?? null;

/** p:transition elements of a slide root: bare, or wrapped in mc:AlternateContent (as PowerPoint 2010+ writes) */
function transitionNodes(root: Element): { el: Element; holder: Element }[] {
  const out: { el: Element; holder: Element }[] = [];
  for (const c of kidsOf(root)) {
    if (c.localName === "transition" && c.namespaceURI === P) out.push({ el: c, holder: c });
    else if (c.localName === "AlternateContent") {
      // Choice first (it may carry p14:dur), then Fallback
      for (const branch of [...kidsOf(c, "Choice"), ...kidsOf(c, "Fallback")]) {
        const t = kidOf(branch, "transition");
        if (t) out.push({ el: t, holder: c });
      }
    }
  }
  return out;
}

/** the slide's transition, or null when it has none */
export function readTransition(root: Element): Transition | null {
  const found = transitionNodes(root);
  if (!found.length) return null;
  // the first one whose effect we know, else the first
  const pick = found.find(({ el }) => kidsOf(el).some((k) => KINDS.includes(k.localName as TransitionKind))) ?? found[0];
  const el = pick.el;
  const spd = el.getAttribute("spd");
  const speed: TransitionSpeed = spd === "fast" || spd === "slow" ? spd : "med";
  // p14:dur (ms) may be on any branch
  let ms = SPEED_MS[speed];
  for (const { el: t } of found) {
    const dur = Number(t.getAttributeNS(P14, "dur") ?? t.getAttribute("p14:dur") ?? "");
    if (Number.isFinite(dur) && dur > 0) {
      ms = dur;
      break;
    }
  }
  const effect = kidsOf(el).find((k) => k.localName !== "sndAc" && k.localName !== "extLst");
  if (!effect) return { kind: "none", dir: "l", speed, ms };
  const name = effect.localName;
  const kind: TransitionKind = KINDS.includes(name as TransitionKind) ? (name as TransitionKind) : "other";
  const d = effect.getAttribute("dir");
  const dir: TransitionDir = d === "r" || d === "u" || d === "d" ? d : "l";
  return { kind, dir, speed, ms };
}

// ── writing ──

function prefixed(doc: XMLDocument, ns: string, fallback: string, local: string): Element {
  const pre = doc.documentElement.lookupPrefix(ns) ?? fallback;
  return doc.createElementNS(ns, pre ? `${pre}:${local}` : local);
}

/** sets (or with null / "none" removes) a transition on one slide's root; speed goes in spd */
export function writeTransition(doc: XMLDocument, t: Pick<Transition, "kind" | "dir" | "speed"> | null) {
  const root = doc.documentElement;
  for (const { holder } of transitionNodes(root)) holder.parentNode?.removeChild(holder);
  if (!t || t.kind === "none" || t.kind === "other") return;
  const tr = prefixed(doc, P, "p", "transition");
  tr.setAttribute("spd", t.speed);
  const fx = prefixed(doc, P, "p", t.kind);
  if (t.kind === "push" || t.kind === "wipe") fx.setAttribute("dir", t.dir);
  tr.appendChild(fx);
  // after cSld / clrMapOvr, before timing / extLst (and before any AlternateContent that holds timing)
  const next = kidsOf(root).find(
    (c) => c.localName === "timing" || c.localName === "extLst" || (c.localName === "AlternateContent" && c.namespaceURI === MC),
  );
  root.insertBefore(tr, next ?? null);
}

/** sets (or with null removes, so the layout's shows again) a solid background on one slide's root */
export function writeBackground(doc: XMLDocument, color: string | null) {
  const cSld = kidOf(doc.documentElement, "cSld");
  if (!cSld) throw new Error("슬라이드 구조가 이상해요");
  for (const bg of kidsOf(cSld, "bg")) cSld.removeChild(bg);
  if (color == null) return;
  const hex = color.replace(/^#/, "").toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) throw new Error(`색을 알아보지 못했어요: ${color}`);
  const bg = prefixed(doc, P, "p", "bg");
  const pr = prefixed(doc, P, "p", "bgPr");
  const solid = prefixed(doc, A, "a", "solidFill");
  const clr = prefixed(doc, A, "a", "srgbClr");
  clr.setAttribute("val", hex);
  solid.appendChild(clr);
  pr.appendChild(solid);
  pr.appendChild(prefixed(doc, A, "a", "effectLst"));
  bg.appendChild(pr);
  cSld.insertBefore(bg, cSld.firstElementChild);
}

/** the color the slide itself sets as a plain solid background ("#RRGGBB"), or null (it inherits or uses a picture/gradient) */
export function ownBackground(deck: Deck, index: number): string | null {
  const p = deck.slidePaths()[index];
  if (!p) return null;
  const bg = kidOf(kidOf(deck._xml(p).documentElement, "cSld"), "bg");
  const v = kidOf(kidOf(kidOf(bg, "bgPr"), "solidFill"), "srgbClr")?.getAttribute("val");
  return v && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toUpperCase()}` : null;
}

const indexes = (deck: Deck, index: number | "all") => (index === "all" ? deck.slidePaths().map((_, i) => i) : [index]);

/** background color for one slide or every slide (one undo step) */
export function setBackground(deck: Deck, index: number | "all", color: string | null) {
  deck.batch(() => {
    for (const i of indexes(deck, index)) deck._editSlide(i, (doc) => writeBackground(doc, color));
  });
}

/** transition for one slide or every slide (one undo step); null or kind "none" removes it */
export function setTransition(deck: Deck, index: number | "all", t: Pick<Transition, "kind" | "dir" | "speed"> | null) {
  deck.batch(() => {
    for (const i of indexes(deck, index)) deck._editSlide(i, (doc) => writeTransition(doc, t));
  });
}

export const TRANSITION_LABEL: Record<TransitionKind, string> = {
  none: "없음",
  fade: "사라지기",
  push: "밀어내기",
  wipe: "닦아내기",
  cut: "나타내기",
  other: "다른 효과",
};
