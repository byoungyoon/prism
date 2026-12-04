// AI가 저장 전에 고친 발표자료를 편집 화면에 바로 보이게 하는 순수 로직(src/slides/liveDeck.ts).
// 실제 Deck으로: AI 복사본이 오면 바뀐 장·도형을 찾고, 사람이 고친 것은 합쳐도 남는지 본다.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck, EMU_PT } from "../../src/engines/pptx/model.ts";
import { planMerge, snapshot } from "../../src/engines/pptx/sync.ts";
import { acceptsLive, boxOnFrame, callTarget, changedShapes, liveFocus } from "../../src/slides/liveDeck.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const ev = (over = {}) => ({ projectId: "p1", agentId: "a1", lead: true, doc: "발표자료.pptx", slide: null, shapes: [], slides: null, at: 0, ...over });
const open = () => Deck.open(buildPptx());

test("같은 팀·총괄 폴더·같은 파일(또는 아직 저장 안 된 새 자료)의 복사본만 받는다", () => {
  assert.equal(acceptsLive(ev(), "p1", "발표자료.pptx"), true);
  assert.equal(acceptsLive(ev({ doc: null }), "p1", "발표자료.pptx"), true);
  assert.equal(acceptsLive(ev({ doc: "다른.pptx" }), "p1", "발표자료.pptx"), false);
  assert.equal(acceptsLive(ev({ projectId: "p2" }), "p1", "발표자료.pptx"), false);
  assert.equal(acceptsLive(ev({ lead: false }), "p1", "발표자료.pptx"), false);
  assert.equal(acceptsLive(ev(), null, "발표자료.pptx"), false);
});

test("AI가 도형을 더하면 그 장과 새 도형이 강조 대상이 된다", () => {
  const before = open();
  const prev = before.slides();
  const ai = Deck.open(before.save());
  const id = ai.addShape(1, "rect", { x: 100 * EMU_PT, y: 100 * EMU_PT, w: 200 * EMU_PT, h: 80 * EMU_PT }, "새 상자");
  const next = Deck.open(ai.save()).slides();
  assert.deepEqual(changedShapes(prev, next[1]), [id]);
  assert.deepEqual(changedShapes(prev, next[0]), []);
  assert.deepEqual(liveFocus(prev, next, ev()), { slide: 1, ids: [id] });
  // 아무것도 안 바뀌었으면 화면을 옮기지 않는다
  assert.equal(liveFocus(next, next, ev()), null);
});

test("AI가 새 장을 만들면 그 장으로 간다 (도형이 없어도)", () => {
  const before = open();
  const prev = before.slides();
  const ai = Deck.open(before.save());
  const at = ai.duplicateSlide(2, true);
  const next = Deck.open(ai.save()).slides();
  assert.equal(next.length, prev.length + 1);
  const spot = liveFocus(prev, next, ev({ slide: at }));
  assert.equal(spot?.slide, at);
});

test("사람이 고친 글은 AI 복사본을 합쳐도 남는다 (서로 다른 도형)", () => {
  const file = open();
  const base = snapshot(file.slides());
  // 사람: 1장 첫 도형 글을 고침
  const mine = Deck.open(file.save());
  const myId = mine.slides()[0].shapes.find((s) => s.text)?.id;
  mine.setText(0, myId, "사람이 고친 제목");
  // AI: 2장에 상자를 더함 (저장 전 복사본)
  const ai = Deck.open(file.save());
  const aiId = ai.addShape(1, "rect", { x: 0, y: 0, w: 100 * EMU_PT, h: 100 * EMU_PT }, "AI 상자");
  const live = Deck.open(ai.save());
  const plan = planMerge(base, snapshot(mine.slides()), snapshot(live.slides()));
  assert.equal(plan.conflicts, 0);
  assert.ok(plan.ops.some((o) => o.op === "text" && o.id === myId));
  for (const o of plan.ops) if (o.op === "text") live.setText(0, o.id, o.text);
  const out = live.slides();
  assert.equal(out[0].shapes.find((s) => s.id === myId)?.text, "사람이 고친 제목");
  assert.ok(out[1].shapes.some((s) => s.id === aiId));
});

test("커서: 호출의 장·도형, 없으면 AI가 마지막으로 있던 장, 새 장은 그다음", () => {
  const slides = open().slides();
  // 도형 번호는 장마다 겹칠 수 있어, 장이 주어지면 그 장을 쓴다
  const sid = slides[2].shapes[0].id;
  assert.deepEqual(callTarget({ tool: "run_command", input: { command: "shape.fill", params: { ids: [sid], slide: 2 } } }, slides, undefined), { slide: 2, id: sid, box: null });
  assert.equal(callTarget({ tool: "run_command", input: { command: "shape.fill", params: { ids: [sid] } } }, slides, undefined).id, sid);
  assert.equal(callTarget({ tool: "set_text", input: { text: "x" } }, slides, 1).slide, 1);
  assert.equal(callTarget({ tool: "add_slide", input: {} }, slides, 0).slide, 1);
  const t = callTarget({ tool: "add_shape", input: { x: 10, y: 20, w: 30, h: 40 } }, slides, 1);
  assert.deepEqual(t, { slide: 1, id: null, box: { x: 10 * EMU_PT, y: 20 * EMU_PT, w: 30 * EMU_PT, h: 40 * EMU_PT } });
  const b = boxOnFrame({ left: 100, top: 50, width: 960, height: 540 }, { width: 960 * EMU_PT, height: 540 * EMU_PT }, t.box);
  assert.deepEqual(b, { x: 110, y: 70, w: 30, h: 40 });
});
