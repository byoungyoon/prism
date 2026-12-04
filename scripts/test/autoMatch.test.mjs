// 디자인 맞추기(autoMatch.ts): 버튼 한 번으로 글꼴·크기·색·정렬만 맞추고 쉬운 결과 한 줄을 만든다. node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkConsistency } from "../../src/deckai/consistency.ts";
import { autoMatch, matchSummary, objectParticle } from "../../src/deckai/autoMatch.ts";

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


test("버튼 한 번: 글꼴·글자색·정렬은 한 번의 batch로 맞추고, 위치는 그대로 둔다", () => {
  const slides = [
    slide(0, [text(1)]),
    slide(1, [text(2)]),
    slide(2, [text(3, { x: 5 * PT, paras: para([run({ font: "굴림", color: "FF0000" })], "ctr") })]),
    slide(3, [text(4, { paras: para([run({ font: "굴림" })]) })]),
  ];
  const deck = fakeDeck(slides);
  const r = autoMatch(deck);
  assert.equal(deck.batches, 1);
  assert.equal(r.summary, "2장의 글꼴·글자색·정렬을 맞췄어요");
  assert.equal(r.left, 1);
  assert.ok(!deck.calls.some(([name]) => name === "setBox"));
  assert.deepEqual(checkConsistency(slides).issues.map((i) => i.dim), ["margin"]);
});

test("맞출 것이 없으면 이미 같다고 말하고 아무것도 고치지 않는다", () => {
  const deck = fakeDeck([slide(0, [text(1)]), slide(1, [text(2)])]);
  const r = autoMatch(deck);
  assert.equal(r.fixed.length, 0);
  assert.equal(deck.batches, 0);
  assert.equal(r.summary, "이미 모든 장의 글꼴·크기·색·정렬이 같아요");
});

test("결과 한 줄의 조사(을/를)", () => {
  assert.equal(objectParticle("글꼴"), "을");
  assert.equal(objectParticle("글자 크기"), "를");
  const issue = (slide, dim, dimLabel) => ({ slide, dim, dimLabel });
  assert.equal(matchSummary([issue(0, "size", "글자 크기"), issue(1, "size", "글자 크기"), issue(2, "size", "글자 크기")]), "3장의 글자 크기를 맞췄어요");
});
