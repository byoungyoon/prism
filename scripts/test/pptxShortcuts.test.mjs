// PPTX 단축키가 쓰는 모델 동작(복사·붙여넣기·묶기·풀기·선)과 키 해석(keymap). jsdom으로 XML을 다룬다.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import { actionFor } from "../../src/engines/pptx/keymap.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const key = (code, key, mods = {}) => ({ code, key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...mods });
const MOD = /Mac/.test(globalThis.navigator?.platform ?? "") ? { metaKey: true } : { ctrlKey: true };

test("한글 자판이어도 물리 키로 도구 키를 알아본다 (피그마식만)", () => {
  assert.deepEqual(actionFor(key("KeyR", "ㄱ"), "figma"), { do: "tool", tool: "rect" });
  assert.deepEqual(actionFor(key("KeyL", "ㅣ"), "figma"), { do: "tool", tool: "line" });
  assert.equal(actionFor(key("KeyR", "ㄱ"), "ppt"), null);
  assert.equal(actionFor(key("KeyR", "r", { isComposing: true }), "figma"), null);
});

test("기본 단축키와 파워포인트식 키", () => {
  assert.deepEqual(actionFor(key("KeyZ", "ㅋ", MOD), "figma"), { do: "undo" });
  assert.deepEqual(actionFor(key("KeyZ", "Z", { ...MOD, shiftKey: true }), "ppt"), { do: "redo" });
  assert.deepEqual(actionFor(key("KeyG", "g", MOD), "ppt"), { do: "group" });
  assert.deepEqual(actionFor(key("KeyG", "G", { ...MOD, shiftKey: true }), "ppt"), { do: "ungroup" });
  assert.deepEqual(actionFor(key("KeyG", "©", { ...MOD, altKey: true }), "figma"), { do: "group", frame: true });
  assert.deepEqual(actionFor(key("Period", ">", { ...MOD, shiftKey: true }), "ppt"), { do: "fontSize", step: 1 });
  assert.deepEqual(actionFor(key("KeyM", "m", MOD), "ppt"), { do: "newSlide" });
  assert.equal(actionFor(key("KeyM", "m", MOD), "figma"), null);
  assert.deepEqual(actionFor(key("Slash", "?", { shiftKey: true }), "figma"), { do: "help" });
  assert.deepEqual(actionFor(key("F5", "F5"), "figma"), { do: "present", fromHere: false });
});

test("복사한 도형을 다른 장에 붙여넣으면 같은 자리에 새 id로 들어간다", () => {
  const deck = Deck.open(buildPptx());
  const src = deck.slides()[0].shapes[0];
  const clip = deck.copyShapes(0, [src.id]);
  assert.ok(clip);
  const before = deck.slides()[1].shapes.length;
  const [id] = deck.pasteShapes(1, clip, 0);
  const pasted = deck.slides()[1].shapes.find((s) => s.id === id);
  assert.equal(deck.slides()[1].shapes.length, before + 1);
  assert.equal(pasted.text, src.text);
  deck.undo();
  assert.equal(deck.slides()[1].shapes.length, before);
});

test("두 도형을 묶었다 풀면 자리가 그대로다", () => {
  const deck = Deck.open(buildPptx());
  const a = deck.addShape(0, "rect", { x: 100000, y: 200000, w: 500000, h: 300000 });
  const b = deck.addShape(0, "ellipse", { x: 900000, y: 700000, w: 400000, h: 400000 });
  const g = deck.groupShapes(0, [a, b]);
  const grp = deck.slides()[0].shapes.find((s) => s.id === g);
  assert.equal(grp.kind, "group");
  assert.deepEqual([grp.x, grp.y, grp.w, grp.h], [100000, 200000, 1200000, 900000]);
  deck.setBox(0, g, { x: 200000, y: 200000, w: 1200000, h: 900000 });
  const out = deck.ungroupShapes(0, g);
  assert.deepEqual(out.sort(), [a, b].sort());
  const sa = deck.slides()[0].shapes.find((s) => s.id === a);
  assert.deepEqual([sa.x, sa.y, sa.w, sa.h], [200000, 200000, 500000, 300000]);
});

test("선 도구는 선(cxnSp)을 만든다", () => {
  const deck = Deck.open(buildPptx());
  const id = deck.addShape(0, "line", { x: 500000, y: 500000, w: -300000, h: 200000 });
  const s = deck.slides()[0].shapes.find((x) => x.id === id);
  assert.equal(s.kind, "line");
  assert.deepEqual([s.x, s.y, s.w, s.h, s.flipH], [200000, 500000, 300000, 200000, true]);
});
