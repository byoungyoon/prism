// 디자인 통일 검사(consistency.ts) 순수 로직: 가짜 덱 객체로 검사·고치기 확인. node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkConsistency, fixAll, fixIssue } from "../../src/deckai/consistency.ts";

const PT = 12700;
/** a text shape on a slide, as the model reads it (EMU positions, pt sizes) */
const text = (id, over = {}) => ({
  id,
  name: `글 ${id}`,
  kind: "text",
  textable: true,
  x: 24 * PT,
  y: 30 * PT,
  w: 100 * PT,
  h: 50 * PT,
  placeholder: null,
  text: `글 ${id}`,
  paras: [
    {
      runs: [{ text: `글 ${id}`, size: 18, color: "2B2520", bold: false, italic: false, underline: false, font: "프리텐다드" }],
      align: "l",
      level: 0,
      bullet: null,
    },
  ],
  ...over,
});
const para = (runs, align = "l") => [{ runs, align, level: 0, bullet: null }];
const run = (over) => ({ text: "글", size: 18, color: "2B2520", bold: false, italic: false, underline: false, font: "프리텐다드", ...over });
const slide = (index, shapes) => ({ index, path: `ppt/slides/slide${index + 1}.xml`, width: 0, height: 0, background: "#fff", backgroundImage: null, shapes, hidden: false });

/** a fake Deck: records the edit calls and keeps shape boxes/fonts so fixes can be checked */
function fakeDeck(slides) {
  const calls = [];
  let batches = 0;
  let depth = 0;
  const find = (i, id) => slides[i].shapes.find((s) => s.id === id);
  const record = (name, ...args) => {
    calls.push([name, ...args]);
    return undefined;
  };
  return {
    calls,
    get batches() {
      return batches;
    },
    slides: () => slides,
    batch(fn) {
      if (depth === 0) batches++;
      depth++;
      try {
        fn();
      } finally {
        depth--;
      }
    },
    setFont(i, id, font) {
      find(i, id).paras.forEach((p) => p.runs.forEach((r) => (r.font = font)));
      record("setFont", i, id, font);
    },
    setTextStyle(i, id, style) {
      const s = find(i, id);
      for (const p of s.paras) {
        if (style.align) p.align = style.align;
        for (const r of p.runs) {
          if (style.size != null) r.size = style.size;
          if (style.color) r.color = style.color;
        }
      }
      record("setTextStyle", i, id, style);
    },
    setBox(i, id, box) {
      Object.assign(find(i, id), box);
      record("setBox", i, id, box);
    },
  };
}

test("가장 많이 쓴 글꼴을 기준으로 다른 장의 글꼴을 찾는다", () => {
  const slides = [
    slide(0, [text(1)]),
    slide(1, [text(2)]),
    slide(2, [text(3, { paras: para([run({ font: "굴림" })]) })]),
  ];
  const r = checkConsistency(slides);
  assert.equal(r.reference.font, "프리텐다드");
  assert.equal(r.issues.length, 1);
  const [issue] = r.issues;
  assert.equal(issue.slideNo, 3);
  assert.equal(issue.dim, "font");
  assert.equal(issue.dimLabel, "글꼴");
  assert.equal(issue.current, "굴림");
  assert.equal(issue.reference, "프리텐다드");
  assert.equal(r.fonts[0], "프리텐다드");
});

test("제목과 본문은 글자 크기를 따로 본다", () => {
  const title = (id, size) => text(id, { placeholder: "title", paras: para([run({ text: "제목", size })]) });
  const body = (id, size) => text(id, { paras: para([run({ text: "본문", size })]) });
  const slides = [slide(0, [title(1, 40), body(2, 18)]), slide(1, [title(3, 40), body(4, 18)]), slide(2, [title(5, 36), body(6, 18)])];
  const r = checkConsistency(slides);
  assert.equal(r.reference.size["제목"], 40);
  assert.equal(r.reference.size["본문"], 18);
  assert.deepEqual(r.issues.map((i) => [i.slideNo, i.role, i.dim, i.current, i.reference]), [[3, "제목", "size", "36pt", "40pt"]]);
});

test("글자색·정렬·여백(가장자리와의 거리)을 찾고, 기준 글자색은 바꿀 수 있다", () => {
  const slides = [
    slide(0, [text(1)]),
    slide(1, [text(2)]),
    slide(2, [text(3, { x: 5 * PT, y: 30 * PT, paras: para([run({ color: "FF0000" })], "ctr") })]),
  ];
  const r = checkConsistency(slides);
  assert.deepEqual(r.issues.map((i) => i.dim).sort(), ["align", "color", "margin"]);
  const margin = r.issues.find((i) => i.dim === "margin");
  assert.equal(margin.current, "왼쪽 5pt · 위 30pt");
  assert.equal(margin.reference, "왼쪽 24pt · 위 30pt");
  assert.deepEqual(margin.fix, { kind: "margin", x: 24 * PT, y: 30 * PT });

  const other = checkConsistency(slides, { color: "FF0000" });
  assert.ok(other.issues.some((i) => i.dim === "color" && i.current === "#2B2520"));
  assert.ok(!other.issues.some((i) => i.dim === "color" && i.current === "#FF0000"));
});

test("글자 없는 도형은 검사하지 않는다", () => {
  const slides = [slide(0, [text(1), text(2, { textable: false, text: "", paras: [] })])];
  assert.equal(checkConsistency(slides).checked, 1);
});

test("한 항목 맞추기는 그 도형만 기준 값으로 바꾼다", () => {
  const slides = [slide(0, [text(1)]), slide(1, [text(2)]), slide(2, [text(3, { paras: para([run({ font: "굴림" })]) })])];
  const deck = fakeDeck(slides);
  const [issue] = checkConsistency(slides).issues;
  fixIssue(deck, issue);
  assert.deepEqual(deck.calls, [["setFont", 2, 3, "프리텐다드"]]);
  assert.equal(checkConsistency(slides).issues.length, 0);
});

test("모두 맞추기는 한 번의 batch(⌘Z 한 번) 안에서 전부 고친다", () => {
  const slides = [
    slide(0, [text(1)]),
    slide(1, [text(2)]),
    slide(2, [text(3, { paras: para([run({ font: "굴림", size: 16 })]) })]),
  ];
  const deck = fakeDeck(slides);
  const issues = checkConsistency(slides).issues;
  assert.equal(issues.length, 2);
  fixAll(deck, issues);
  assert.equal(deck.batches, 1, "한 묶음이어야 해요");
  assert.equal(checkConsistency(slides).issues.length, 0);
});

test("여백 맞추기는 도형을 기준 위치로 옮기고 크기는 그대로 둔다", () => {
  const slides = [slide(0, [text(1)]), slide(1, [text(2)]), slide(2, [text(3, { x: 300 * PT, y: 30 * PT })])];
  const deck = fakeDeck(slides);
  const [issue] = checkConsistency(slides).issues.filter((i) => i.dim === "margin");
  fixIssue(deck, issue);
  const moved = slides[2].shapes[0];
  assert.equal(moved.x, 24 * PT);
  assert.equal(moved.w, 100 * PT);
  assert.equal(checkConsistency(slides).issues.length, 0);
});
