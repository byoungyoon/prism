// PPTX 정렬 · 배분 · 회전 · 뒤집기: 계산(arrange.ts)과 모델 적용 → 저장 → 다시 열기.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import { align, distribute, rotate, flip, seenBox, applyArrange } from "../../src/engines/pptx/arrange.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const it = (id, x, y, w, h, rot = 0, flipH = false, flipV = false) => ({ id, x, y, w, h, rot, flipH, flipV });
const SLIDE = { w: 1000, h: 600 };
const byId = (changes) => Object.fromEntries(changes.map((c) => [c.id, c]));

test("여러 개를 고르면 선택 영역 기준으로 6방향 맞춤", () => {
  const a = it(1, 100, 50, 100, 40);
  const b = it(2, 300, 200, 200, 100);
  const items = [a, b];
  assert.deepEqual(byId(align(items, "left", SLIDE)), { 1: { id: 1, x: 100 }, 2: { id: 2, x: 100 } });
  assert.deepEqual(byId(align(items, "right", SLIDE)), { 1: { id: 1, x: 400 }, 2: { id: 2, x: 300 } });
  assert.deepEqual(byId(align(items, "center", SLIDE)), { 1: { id: 1, x: 250 }, 2: { id: 2, x: 200 } });
  assert.deepEqual(byId(align(items, "top", SLIDE)), { 1: { id: 1, y: 50 }, 2: { id: 2, y: 50 } });
  assert.deepEqual(byId(align(items, "bottom", SLIDE)), { 1: { id: 1, y: 260 }, 2: { id: 2, y: 200 } });
  assert.deepEqual(byId(align(items, "middle", SLIDE)), { 1: { id: 1, y: 155 }, 2: { id: 2, y: 125 } });
});

test("하나만 고르면 슬라이드 기준으로 맞춤", () => {
  const a = [it(1, 100, 50, 100, 40)];
  assert.equal(align(a, "right", SLIDE)[0].x, 900);
  assert.equal(align(a, "center", SLIDE)[0].x, 450);
  assert.equal(align(a, "middle", SLIDE)[0].y, 280);
  assert.equal(align(a, "bottom", SLIDE)[0].y, 560);
});

test("90° 돌린 도형은 보이는 상자로 맞춘다", () => {
  // 200×100 rotated 90° at (0,0): seen as 100×200, centre (100,50) → seen x 50..150
  const s = it(1, 0, 0, 200, 100, 90);
  const b = seenBox(s);
  assert.deepEqual([Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)], [50, -50, 100, 200]);
  assert.equal(align([s], "left", SLIDE)[0].x, -50);
  assert.equal(align([s], "top", SLIDE)[0].y, 50);
});

test("같은 간격 배분: 양 끝은 그대로, 사이 간격이 같다 (3개 미만은 안 함)", () => {
  const items = [it(1, 0, 0, 100, 10), it(3, 700, 0, 100, 10), it(2, 150, 300, 50, 10)];
  const ch = byId(distribute(items, "h"));
  // span 0..800, sizes 250 → gap 275: 0, 375, 700
  assert.equal(ch[1].x, 0);
  assert.equal(ch[2].x, 375);
  assert.equal(ch[3].x, 700);
  const v = byId(distribute([it(1, 0, 0, 10, 100), it(2, 0, 120, 10, 20), it(3, 0, 400, 10, 100)], "v"));
  assert.deepEqual([v[1].y, v[2].y, v[3].y], [0, 240, 400]);
  assert.deepEqual(distribute(items.slice(0, 2), "h"), []);
});

test("회전·뒤집기 계산", () => {
  assert.deepEqual(rotate([it(1, 0, 0, 1, 1, 0)], 90), [{ id: 1, rot: 90 }]);
  assert.deepEqual(rotate([it(1, 0, 0, 1, 1, 0)], -90), [{ id: 1, rot: 270 }]);
  assert.deepEqual(rotate([it(1, 0, 0, 1, 1, 270)], 90), [{ id: 1, rot: 0 }]);
  assert.deepEqual(flip([it(1, 0, 0, 1, 1)], "h"), [{ id: 1, flipH: true }]);
  assert.deepEqual(flip([it(1, 0, 0, 1, 1, 30, false, true)], "v"), [{ id: 1, flipV: false, rot: 330 }]);
});

test("덱에 적용: 한 번에 되돌리기, 회전·뒤집기는 저장→다시 열기 뒤에도 남는다", () => {
  const deck = Deck.open(buildPptx());
  const a = deck.addShape(0, "rect", { x: 100000, y: 200000, w: 500000, h: 300000 });
  const b = deck.addShape(0, "ellipse", { x: 900000, y: 700000, w: 400000, h: 400000 });
  const c = deck.addShape(0, "rect", { x: 3000000, y: 100000, w: 200000, h: 200000 });
  const get = (d, id) => d.slides()[0].shapes.find((s) => s.id === id);

  assert.equal(applyArrange(deck, 0, [a, b, c], { do: "align", how: "top" }), true);
  assert.deepEqual([a, b, c].map((id) => get(deck, id).y), [100000, 100000, 100000]);
  deck.undo();
  assert.equal(get(deck, b).y, 700000, "맞춤은 한 단계로 되돌아가야 해요");

  applyArrange(deck, 0, [a, b, c], { do: "distribute", axis: "h" });
  // span 100000..3200000, sizes 1100000 → gap 1000000: b at 1600000
  assert.equal(get(deck, b).x, 1600000);

  applyArrange(deck, 0, [a], { do: "rotate", by: 90 });
  applyArrange(deck, 0, [b], { do: "flip", axis: "h" });
  applyArrange(deck, 0, [c], { do: "flip", axis: "v" });
  applyArrange(deck, 0, [c], { do: "rotate", by: -90 });

  const again = Deck.open(deck.save());
  assert.equal(get(again, a).rot, 90);
  assert.equal(get(again, b).flipH, true);
  assert.equal(get(again, c).flipV, true);
  assert.equal(get(again, c).rot, 270);
  assert.equal(get(again, b).x, 1600000);

  // 다시 뒤집으면 원래대로 (속성이 지워진다)
  applyArrange(again, 0, [b], { do: "flip", axis: "h" });
  assert.equal(Deck.open(again.save()).slides()[0].shapes.find((s) => s.id === b).flipH, false);
});
