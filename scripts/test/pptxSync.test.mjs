// 발표자료 저장·외부 변경 합치기(sync.ts) 순수 로직. node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { planMerge, hasLocalChanges, retryDelay, addKind } from "../../src/engines/pptx/sync.ts";

const shape = (id, over = {}) => ({
  id,
  name: `도형 ${id}`,
  kind: "shape",
  geom: "rect",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  rot: 0,
  flipH: false,
  flipV: false,
  fill: null,
  line: null,
  paras: [{ runs: [{ text: "안녕" }], align: "l", level: 0, bullet: null }],
  text: "안녕",
  ...over,
});
const slide = (shapes, path = "ppt/slides/slide1.xml") => ({ path, background: "#fff", shapes });
const snap = (...slides) => slides;

test("로컬 변경이 없으면 파일 쪽 변경을 그대로 둔다 (합칠 것 없음)", () => {
  const base = snap(slide([shape(1), shape(2)]));
  const remote = snap(slide([shape(1), shape(2, { text: "바뀜" })]));
  const plan = planMerge(base, base, remote);
  assert.deepEqual(plan, { ops: [], conflicts: 0 });
  assert.equal(hasLocalChanges(base, base), false);
});

test("서로 다른 도형을 고쳤으면 둘 다 살아남는다", () => {
  const base = snap(slide([shape(1), shape(2)]));
  const local = snap(slide([shape(1, { x: 50 }), shape(2)]));
  const remote = snap(slide([shape(1), shape(2, { text: "파일에서 고침", paras: [{ runs: [{ text: "파일에서 고침" }], align: "l", level: 0, bullet: null }] })]));
  const plan = planMerge(base, local, remote);
  assert.equal(plan.conflicts, 0);
  assert.deepEqual(plan.ops, [{ op: "box", path: "ppt/slides/slide1.xml", id: 1, box: { x: 50, y: 0, w: 100, h: 100 } }]);
});

test("같은 도형을 양쪽이 다르게 고치면 충돌로 세고 내 것이 이긴다", () => {
  const base = snap(slide([shape(1)]));
  const local = snap(slide([shape(1, { x: 10, fill: "FF0000" })]));
  const remote = snap(slide([shape(1, { x: 20, rot: 15 })]));
  const plan = planMerge(base, local, remote);
  assert.equal(plan.conflicts, 1);
  const ops = plan.ops.map((o) => o.op).sort();
  // the local version of this shape is applied over the file's: box and fill (local) and rot (back to local's 0)
  assert.deepEqual(ops, ["box", "fill", "rot"]);
  assert.deepEqual(plan.ops.find((o) => o.op === "box").box, { x: 10, y: 0, w: 100, h: 100 });
  assert.equal(plan.ops.find((o) => o.op === "fill").fill, "FF0000");
});

test("내가 지운 도형은 삭제, 내가 넣은 도형은 다시 넣는다", () => {
  const base = snap(slide([shape(1), shape(2)]));
  const local = snap(slide([shape(1), shape(3, { name: "새 상자", kind: "text" })]));
  const remote = snap(slide([shape(1), shape(2), shape(4)]));
  const plan = planMerge(base, local, remote);
  assert.deepEqual(plan.ops.filter((o) => o.op === "delete"), [{ op: "delete", path: "ppt/slides/slide1.xml", id: 2 }]);
  const add = plan.ops.find((o) => o.op === "add");
  assert.equal(add.shape.id, 3);
  assert.equal(addKind(add.shape), "text");
});

test("파일에서 지운 도형을 내가 고쳤으면 내 것이 이겨서 되살린다 (충돌)", () => {
  const base = snap(slide([shape(1)]));
  const local = snap(slide([shape(1, { x: 5 })]));
  const remote = snap(slide([]));
  const plan = planMerge(base, local, remote);
  assert.equal(plan.conflicts, 1);
  assert.equal(plan.ops[0].op, "add");
});

test("슬라이드 추가·삭제는 파일 쪽 구조를 따른다 (합치지 않음)", () => {
  const base = snap(slide([shape(1)], "a"), slide([shape(2)], "b"));
  const local = snap(slide([shape(1, { x: 9 })], "a"));
  const remote = snap(slide([shape(1)], "a"), slide([shape(2)], "b"), slide([shape(5)], "c"));
  const plan = planMerge(base, local, remote);
  assert.deepEqual(plan.ops, [{ op: "box", path: "a", id: 1, box: { x: 9, y: 0, w: 100, h: 100 } }]);
});

test("저장 실패 재시도는 1초, 2초, 4초, 8초, 그다음부터 15초", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(retryDelay), [1000, 2000, 4000, 8000, 15000, 15000]);
});
