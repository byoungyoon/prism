// 서식 복사(붓)의 읽기·입히기: 채우기와 글자 모양이 옮겨지고, 한 번의 입히기가 ⌘Z 한 번으로 되돌려진다.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import { applyFormat, readFormat } from "../../src/engines/pptx/formatPainter.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

test("도형의 서식을 읽어 다른 도형에 입히고, 한 번에 되돌린다", () => {
  const deck = Deck.open(buildPptx());
  const src = deck.addShape(0, "rect", { x: 100000, y: 100000, w: 900000, h: 500000 }, "원본");
  deck.setFill(0, src, "#FF8800");
  deck.setTextStyle(0, src, { size: 30, color: "#112233", bold: true, italic: true, align: "ctr" });
  deck.setLine(0, src, { color: "#0000FF", width: 25400 });
  deck.setEffects(0, src, `<a:effectLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:outerShdw blurRad="50800" dist="38100" dir="2700000" algn="tl"><a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw></a:effectLst>`);
  deck.setFontFace(0, src, "Arial");
  const dst = deck.addShape(0, "rect", { x: 2000000, y: 2000000, w: 900000, h: 500000 }, "대상");

  const fmt = readFormat(deck.slides()[0].shapes.find((s) => s.id === src));
  assert.ok(fmt);
  assert.equal(fmt.fill?.replace("#", "").toUpperCase(), "FF8800");
  assert.equal(fmt.text?.size, 30);
  assert.equal(fmt.text?.bold, true);
  assert.equal(fmt.text?.font, "Arial");
  assert.equal(fmt.line?.width, 25400);
  assert.match(fmt.effects ?? "", /outerShdw/);

  const n = applyFormat(deck, 0, [dst], fmt);
  assert.equal(n, 1);
  const after = deck.slides()[0].shapes.find((s) => s.id === dst);
  assert.equal(after.fill?.replace("#", "").toUpperCase(), "FF8800");
  const run = after.paras[0].runs[0];
  assert.equal(run.size, 30);
  assert.equal(run.bold, true);
  assert.equal(run.italic, true);
  assert.equal(after.paras[0].align, "ctr");
  assert.equal(after.fontFace, "Arial");
  assert.equal(after.line?.color.replace("#", "").toUpperCase(), "0000FF");
  assert.equal(after.line?.width, 25400);
  assert.match(after.effects ?? "", /outerShdw/);
  assert.equal(after.text, "대상");

  deck.undo();
  const reverted = deck.slides()[0].shapes.find((s) => s.id === dst);
  assert.notEqual(reverted.fill?.replace("#", "").toUpperCase(), "FF8800");
  assert.equal(reverted.paras[0].runs[0].size === 30, false);
});

test("그림은 서식을 읽지도 입히지도 않는다", () => {
  const deck = Deck.open(buildPptx());
  const pic = deck.slides()[0].shapes.find((s) => s.kind === "pic");
  if (pic) assert.equal(readFormat(pic), null);
  const rect = deck.addShape(0, "rect", { x: 0, y: 0, w: 500000, h: 500000 }, "x");
  assert.equal(applyFormat(deck, 0, pic ? [pic.id] : [], { fill: "#000000", text: null }), 0);
  assert.ok(rect);
});
