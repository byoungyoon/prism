// 디자인 통일 검사: 장마다 글꼴·글자 크기·글자색·정렬·여백이 다른 글자 도형을 찾는다.
// AI 없이 코드로만 한다. 가장 많이 쓰인 값을 '대표 기준'으로 잡고, 기준과 다른 도형을 목록으로 돌려준다.
// 고치기는 Deck의 편집 함수만 쓰며, 모두 맞추기는 deck.batch 한 번으로 묶어 ⌘Z 한 번에 되돌린다.
import type { Deck, Shape, Slide } from "../engines/pptx/model";

/** 1pt = 12700 EMU (model.ts와 같은 단위) */
const PT = 12700;

export type Role = "제목" | "본문";
export type Dim = "font" | "size" | "color" | "align" | "margin";

export const DIM_LABEL: Record<Dim, string> = {
  font: "글꼴",
  size: "글자 크기",
  color: "글자색",
  align: "정렬",
  margin: "여백",
};

/** 고칠 값 (기준 값) */
export type Fix =
  | { kind: "font"; font: string }
  | { kind: "size"; size: number }
  | { kind: "color"; color: string }
  | { kind: "align"; align: Shape["paras"][number]["align"] }
  | { kind: "margin"; x: number; y: number };

export interface Issue {
  /** slide:shape:dim, unique in one check */
  id: string;
  /** 0-based slide index (what Deck takes) */
  slide: number;
  /** 1-based, for people */
  slideNo: number;
  shapeId: number;
  /** a short label for the shape (its text, else its name) */
  shapeName: string;
  role: Role;
  dim: Dim;
  dimLabel: string;
  /** what the shape has now (쉬운 말) */
  current: string;
  /** what it should be (쉬운 말) */
  reference: string;
  fix: Fix;
}

export interface Reference {
  font: string | null;
  color: string | null;
  size: Partial<Record<Role, number>>;
  align: Partial<Record<Role, Shape["paras"][number]["align"]>>;
  margin: Partial<Record<Role, { x: number; y: number }>>;
}

export interface CheckResult {
  reference: Reference;
  issues: Issue[];
  /** 검사한 글자 도형 수 */
  checked: number;
  /** 글꼴·글자색 후보 (많이 쓰인 순): 드롭다운에 쓴다 */
  fonts: string[];
  colors: string[];
}

export interface CheckOptions {
  /** the person's (or AI's) pick: overrides the most-used font / colour */
  font?: string;
  color?: string;
}

interface Sample {
  slide: number;
  shape: Shape;
  role: Role;
  font: string;
  size: number;
  color: string;
  align: Shape["paras"][number]["align"];
  x: number;
  y: number;
}

const ALIGN_LABEL: Record<string, string> = { l: "왼쪽", ctr: "가운데", r: "오른쪽", just: "양쪽" };
const pt = (n: number) => `${Math.round(n / PT)}pt`;

const roleOf = (s: Shape): Role => (s.placeholder === "title" || s.placeholder === "ctrTitle" ? "제목" : "본문");

/** the shape's text look: its first non-empty run */
function sampleOf(slide: Slide): Sample[] {
  const out: Sample[] = [];
  for (const shape of slide.shapes) {
    if (!shape.textable || !shape.text.trim()) continue;
    const run = shape.paras.flatMap((p) => p.runs).find((r) => r.text.trim());
    if (!run) continue;
    const para = shape.paras.find((p) => p.runs.some((r) => r.text.trim())) ?? shape.paras[0];
    out.push({
      slide: slide.index,
      shape,
      role: roleOf(shape),
      font: run.font || "",
      size: run.size,
      color: (run.color || "").replace("#", "").toUpperCase(),
      align: para.align,
      x: shape.x,
      y: shape.y,
    });
  }
  return out;
}

/** the most used key (ties: the one seen first) */
function modeOf<T>(items: T[], key: (v: T) => string): T | undefined {
  const count = new Map<string, { n: number; v: T }>();
  for (const it of items) {
    const k = key(it);
    const hit = count.get(k);
    if (hit) hit.n++;
    else count.set(k, { n: 1, v: it });
  }
  let best: { n: number; v: T } | undefined;
  for (const hit of count.values()) if (!best || hit.n > best.n) best = hit;
  return best?.v;
}

/** the distinct values, most used first */
function rankOf(items: string[]): string[] {
  const count = new Map<string, number>();
  for (const it of items) count.set(it, (count.get(it) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

const fontText = (f: string) => f || "기본 글꼴";
const colorText = (c: string) => (c ? `#${c}` : "기본 글자색");

/** 검사: slides는 deck.slides() 결과. 기준은 가장 많이 쓴 값, options로 글꼴·글자색을 바꿀 수 있다 */
export function checkConsistency(slides: Slide[], options: CheckOptions = {}): CheckResult {
  const samples = slides.flatMap(sampleOf);
  const fonts = rankOf(samples.map((s) => s.font));
  const colors = rankOf(samples.map((s) => s.color));

  const roleSamples = (role: Role) => samples.filter((s) => s.role === role);
  const reference: Reference = {
    font: options.font ?? modeOf(samples, (s) => s.font)?.font ?? null,
    color: options.color ?? modeOf(samples, (s) => s.color)?.color ?? null,
    size: {},
    align: {},
    margin: {},
  };
  for (const role of ["제목", "본문"] as Role[]) {
    const own = roleSamples(role);
    const size = modeOf(own, (s) => String(s.size));
    if (size) reference.size[role] = size.size;
    const align = modeOf(own, (s) => s.align);
    if (align) reference.align[role] = align.align;
    const margin = modeOf(own, (s) => `${Math.round(s.x / PT)},${Math.round(s.y / PT)}`);
    if (margin) reference.margin[role] = { x: Math.round(margin.x / PT), y: Math.round(margin.y / PT) };
  }

  const issues: Issue[] = [];
  for (const s of samples) {
    const base = {
      slide: s.slide,
      slideNo: s.slide + 1,
      shapeId: s.shape.id,
      shapeName: shapeName(s.shape),
      role: s.role,
    };
    const push = (dim: Dim, current: string, reference: string, fix: Fix) =>
      issues.push({ ...base, id: `${s.slide}:${s.shape.id}:${dim}`, dim, dimLabel: DIM_LABEL[dim], current, reference, fix });

    if (reference.font != null && s.font !== reference.font) push("font", fontText(s.font), fontText(reference.font), { kind: "font", font: reference.font });
    const size = reference.size[s.role];
    if (size != null && s.size !== size) push("size", `${s.size}pt`, `${size}pt`, { kind: "size", size });
    if (reference.color != null && s.color !== reference.color) push("color", colorText(s.color), colorText(reference.color), { kind: "color", color: reference.color });
    const align = reference.align[s.role];
    if (align != null && s.align !== align) push("align", ALIGN_LABEL[s.align] ?? s.align, ALIGN_LABEL[align] ?? align, { kind: "align", align });
    const m = reference.margin[s.role];
    if (m && (Math.round(s.x / PT) !== m.x || Math.round(s.y / PT) !== m.y)) {
      push(
        "margin",
        `왼쪽 ${pt(s.x)} · 위 ${pt(s.y)}`,
        `왼쪽 ${m.x}pt · 위 ${m.y}pt`,
        { kind: "margin", x: m.x * PT, y: m.y * PT },
      );
    }
  }

  return { reference, issues, checked: samples.length, fonts, colors };
}

/** a short name for a shape: its text's first words, else its name */
function shapeName(s: Shape): string {
  const first = s.text.trim().split("\n")[0] ?? "";
  if (first) return first.length > 16 ? `${first.slice(0, 16)}…` : first;
  return s.name || `도형 ${s.id}`;
}

/** 한 항목 맞추기: 그 도형 하나를 기준 값으로 바꾼다 (⌘Z 한 번으로 되돌린다) */
export function fixIssue(deck: Deck, issue: Issue): void {
  const { slide, shapeId, fix } = issue;
  switch (fix.kind) {
    case "font":
      deck.setFont(slide, shapeId, fix.font);
      return;
    case "size":
      deck.setTextStyle(slide, shapeId, { size: fix.size });
      return;
    case "color":
      deck.setTextStyle(slide, shapeId, { color: fix.color });
      return;
    case "align":
      deck.setTextStyle(slide, shapeId, { align: fix.align });
      return;
    case "margin": {
      const shape = deck.slides()[slide]?.shapes.find((s) => s.id === shapeId);
      if (!shape) return;
      deck.setBox(slide, shapeId, { x: fix.x, y: fix.y, w: shape.w, h: shape.h });
      return;
    }
  }
}

/** 모두 맞추기: 목록의 항목을 전부 한 번의 실행 취소 묶음으로 고친다 */
export function fixAll(deck: Deck, issues: Issue[]): void {
  if (!issues.length) return;
  deck.batch(() => {
    for (const issue of issues) fixIssue(deck, issue);
  });
}
