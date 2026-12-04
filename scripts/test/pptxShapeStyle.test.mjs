// PPTX 도형 선·채우기 서식: 선 색·두께·점선·화살표 끝, 채우기 투명도·없음, 선 없음, 그림자.
// 바꾸기 → 저장 → 다시 열기, 파워포인트가 여는 요소 순서(spPr·a:ln), 다른 프로그램이 만든 값 읽기.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck, EMU_PT } from "../../src/engines/pptx/model.ts";
import {
  arrowHead,
  dashArray,
  readLineStyle,
  setFillStyle,
  setLineStyle,
  setShadow,
  splitColor,
} from "../../src/engines/pptx/shapeStyle.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const SLIDE1 = "ppt/slides/slide1.xml";
const SLIDE3 = "ppt/slides/slide3.xml";
const partOf = (bytes, name) => strFromU8(unzipSync(bytes)[name]);
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
/** a shape's spPr / a:ln child names in order */
function orderOf(xml, id, ...path) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const pr = Array.from(doc.getElementsByTagNameNS("http://schemas.openxmlformats.org/presentationml/2006/main", "cNvPr")).find((e) => e.getAttribute("id") === String(id));
  let el = pr.parentElement.parentElement;
  for (const l of ["spPr", ...path]) el = Array.from(el.children).find((c) => c.localName === l);
  return Array.from(el.children).map((c) => c.localName);
}
const shapeOf = (deck, slide, id) => deck.slides()[slide].shapes.find((s) => s.id === id);

test("선 색·두께·점선을 바꾸고 저장했다가 다시 열면 그대로다, a:ln 자식 순서도 스키마대로", () => {
  const deck = Deck.open(buildPptx());
  setLineStyle(deck, 0, [4], { color: "#c0392b", width: 3 * EMU_PT });
  setLineStyle(deck, 0, [4], { dash: "sysDash" });
  const again = Deck.open(deck.save());
  const s = shapeOf(again, 0, 4);
  assert.equal(s.line.color.toLowerCase(), "#c0392b");
  assert.equal(s.line.width, 3 * EMU_PT);
  assert.equal(s.line.dash, "sysDash");
  const xml = partOf(again.save(), SLIDE1);
  assert.deepEqual(orderOf(xml, 4), ["xfrm", "prstGeom", "solidFill", "ln"]);
  assert.deepEqual(orderOf(xml, 4, "ln"), ["solidFill", "prstDash"]);
});

test("선 없음·채우기 없음은 a:noFill로 저장되고, 다시 넣을 수 있다", () => {
  const deck = Deck.open(buildPptx());
  setLineStyle(deck, 0, [4], { color: "#000000" });
  setLineStyle(deck, 0, [4], { none: true });
  setFillStyle(deck, 0, [4], { none: true });
  let s = shapeOf(Deck.open(deck.save()), 0, 4);
  assert.equal(s.line, null);
  assert.equal(s.fill, null);
  const xml = partOf(deck.save(), SLIDE1);
  assert.match(xml, /<a:noFill\/><a:ln><a:noFill\/><\/a:ln><\/p:spPr>/);
  setFillStyle(deck, 0, [4], { color: "#00aa00" });
  setLineStyle(deck, 0, [4], { color: "#112233" });
  s = shapeOf(Deck.open(deck.save()), 0, 4);
  assert.equal(s.fill.toLowerCase(), "#00aa00");
  assert.equal(s.line.color.toLowerCase(), "#112233");
});

test("채우기 투명도는 solidFill 안 a:alpha로 저장되고, 색을 바꿔도 투명도는 남는다", () => {
  const deck = Deck.open(buildPptx());
  setFillStyle(deck, 0, [4], { alpha: 0.4 });
  let s = shapeOf(Deck.open(deck.save()), 0, 4);
  assert.deepEqual(splitColor(s.fill), { hex: "#f5b301", alpha: 0.4 });
  assert.match(partOf(deck.save(), SLIDE1), /<a:solidFill><a:srgbClr val="F5B301"><a:alpha val="40000"\/><\/a:srgbClr><\/a:solidFill>/);
  setFillStyle(deck, 0, [4], { color: "#336699" });
  s = shapeOf(Deck.open(deck.save()), 0, 4);
  assert.deepEqual(splitColor(s.fill), { hex: "#336699", alpha: 0.4 });
  setFillStyle(deck, 0, [4], { alpha: 1 });
  assert.equal(shapeOf(deck, 0, 4).fill.toLowerCase(), "#336699");
});

test("그림자를 켜면 effectLst/outerShdw가 ln 뒤에 생기고, 끄면 빈 effectLst만 남는다", () => {
  const deck = Deck.open(buildPptx());
  setShadow(deck, 0, [4], true);
  setLineStyle(deck, 0, [4], { color: "#000000" }); // ln은 effectLst 앞으로 들어가야 한다
  const again = Deck.open(deck.save());
  const s = shapeOf(again, 0, 4);
  assert.ok(s.shadow, "그림자가 읽혀야 해요");
  assert.equal(s.shadow.dist, 38100);
  assert.equal(Math.round(s.shadow.dir), 45);
  assert.match(s.shadow.color, /rgba\(0, 0, 0, 0\.40\)/);
  const xml = partOf(again.save(), SLIDE1);
  assert.deepEqual(orderOf(xml, 4), ["xfrm", "prstGeom", "solidFill", "ln", "effectLst"]);
  setShadow(again, 0, [4], false);
  assert.equal(shapeOf(again, 0, 4).shadow, null);
  assert.match(partOf(again.save(), SLIDE1), /<a:effectLst\/><\/p:spPr>/);
});

test("선(연결선)의 화살표 끝: headEnd·tailEnd, 점선·채우기와 함께 순서대로", () => {
  const deck = Deck.open(buildPptx());
  const id = deck.addShape(2, "line", { x: 100000, y: 100000, w: 2000000, h: 0 });
  setLineStyle(deck, 2, [id], { tail: "triangle" });
  setLineStyle(deck, 2, [id], { head: "oval", dash: "dashDot", color: "#ff0000" });
  const again = Deck.open(deck.save());
  const s = shapeOf(again, 2, id);
  assert.equal(s.kind, "line");
  assert.equal(s.line.head, "oval");
  assert.equal(s.line.tail, "triangle");
  assert.equal(s.line.dash, "dashDot");
  assert.deepEqual(orderOf(partOf(again.save(), SLIDE3), id, "ln"), ["solidFill", "prstDash", "headEnd", "tailEnd"]);
  setLineStyle(again, 2, [id], { tail: "none" });
  assert.equal(shapeOf(again, 2, id).line.tail, "none");
  assert.doesNotMatch(partOf(again.save(), SLIDE3), /tailEnd/);
});

test("여러 개에 한 번에 적용하고, 실행 취소 한 번에 모두 돌아간다", () => {
  const deck = Deck.open(buildPptx());
  setLineStyle(deck, 0, [2, 3, 4], { color: "#123456", dash: "dash" });
  assert.ok([2, 3, 4].every((id) => shapeOf(deck, 0, id).line?.dash === "dash"));
  deck.undo();
  assert.ok([2, 3, 4].every((id) => !shapeOf(deck, 0, id).line));
});

test("다른 프로그램이 만든 pptx의 선·채우기·그림자 값을 읽는다 (schemeClr·round·custDash 섞임)", () => {
  const files = unzipSync(buildPptx());
  const s1 = strFromU8(files[SLIDE1]).replace(
    '<a:solidFill><a:srgbClr val="F5B301"/></a:solidFill></p:spPr>',
    '<a:solidFill><a:srgbClr val="F5B301"><a:alpha val="25000"/></a:srgbClr></a:solidFill>' +
      '<a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill><a:prstDash val="lgDashDot"/><a:round/>' +
      '<a:headEnd type="stealth" w="lg" len="lg"/><a:tailEnd type="diamond"/></a:ln>' +
      '<a:effectLst><a:outerShdw blurRad="76200" dist="25400" dir="5400000" algn="t" rotWithShape="0"><a:prstClr val="black"><a:alpha val="60000"/></a:prstClr></a:outerShdw></a:effectLst>' +
      "</p:spPr>",
  );
  files[SLIDE1] = strToU8(s1);
  const deck = Deck.open(zipSync(files));
  const s = shapeOf(deck, 0, 4);
  assert.deepEqual(splitColor(s.fill), { hex: "#f5b301", alpha: 0.25 });
  assert.equal(s.line.color.toLowerCase(), "#1f4e79");
  assert.equal(s.line.width, 28575);
  assert.equal(s.line.dash, "lgDashDot");
  assert.equal(s.line.head, "stealth");
  assert.equal(s.line.tail, "diamond");
  assert.deepEqual({ ...s.shadow, color: undefined }, { color: undefined, blur: 76200, dist: 25400, dir: 90 });
  assert.match(s.shadow.color, /rgba\(0, 0, 0, 0\.60\)/);

  // 점선을 바꿔도 a:round·화살표는 그대로, prstDash는 fill 바로 뒤 그 자리
  setLineStyle(deck, 0, [4], { dash: "sysDot" });
  const xml = partOf(deck.save(), SLIDE1);
  assert.deepEqual(orderOf(xml, 4, "ln"), ["solidFill", "prstDash", "round", "headEnd", "tailEnd"]);
  assert.match(xml, /cap="rnd"/);

  // custDash만 있는 선은 파선으로 읽는다
  const doc = new DOMParser().parseFromString(`<a:ln xmlns:a="${A}"><a:custDash><a:ds d="100000" sp="50000"/></a:custDash></a:ln>`, "application/xml");
  assert.equal(readLineStyle(doc.documentElement).dash, "dash");
});

test("그리기 도우미: 점선 길이는 선 두께에 비례하고, 화살표 모양은 유한한 좌표를 낸다", () => {
  assert.deepEqual(dashArray("solid", 2), []);
  assert.deepEqual(dashArray("sysDot", 2), [2, 2]);
  assert.deepEqual(dashArray("dash", 3), [12, 9]);
  assert.equal(arrowHead("none", 0, 0, 0, 2), null);
  for (const t of ["triangle", "arrow", "stealth", "oval", "diamond"]) {
    const h = arrowHead(t, 100, 50, Math.PI / 4, 2);
    assert.ok(h.cmds.length > 1, t);
    assert.ok(h.cmds.flatMap((c) => c.slice(1)).every(Number.isFinite), t);
    // the tip is at the given point
    assert.deepEqual(h.cmds[t === "arrow" ? 1 : 0].slice(1).map(Math.round), [100, 50]);
  }
});
