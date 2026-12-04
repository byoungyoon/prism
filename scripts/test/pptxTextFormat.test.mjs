// PPTX 글자 서식: 글꼴·밑줄·취소선·글머리/번호·줄 간격·세로 위치를 바꾸기 → 저장 → 다시 열기,
// 파워포인트가 여는 요소 순서, 다른 프로그램이 만든 pptx의 글머리/줄 간격 읽기.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import { autoNumLabel, PPR_SCHEMA_ORDER, RPR_SCHEMA_ORDER, setTextFormat, textFormatOf } from "../../src/engines/pptx/textFormat.ts";
import { actionFor } from "../../src/engines/pptx/keymap.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const SLIDE1 = "ppt/slides/slide1.xml";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const partOf = (bytes, name) => strFromU8(unzipSync(bytes)[name]);
const shapeOf = (deck, i, id) => deck.slides()[i].shapes.find((s) => s.id === id);
/** every element's child names, for the given local name */
const childOrders = (xml, local) =>
  Array.from(new DOMParser().parseFromString(xml, "application/xml").getElementsByTagNameNS(A, local)).map((e) => Array.from(e.children).map((c) => c.localName));
/** the child names follow the schema order (slots may be skipped, never go backwards) */
const inOrder = (names, order) => {
  const slot = (n) => order.findIndex((s) => s.split("|").includes(n));
  const idx = names.map(slot);
  assert.ok(idx.every((v) => v >= 0), `모르는 요소: ${names}`);
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i] > idx[i - 1], `순서가 틀림: ${names.join(", ")}`);
};

test("각 서식을 바꾸고 저장했다가 다시 열면 그대로다", () => {
  const deck = Deck.open(buildPptx());
  setTextFormat(deck, 0, [3], { font: "맑은 고딕", underline: true, strike: true, list: "number", lineSpacing: 1.5, anchor: "ctr" });
  const again = Deck.open(deck.save());
  const s = shapeOf(again, 0, 3);
  const f = textFormatOf(again, 0, s);
  assert.deepEqual(f, { font: "맑은 고딕", underline: true, strike: true, list: "number", lineSpacing: 1.5, anchor: "ctr" });
  assert.equal(s.anchor, "ctr");
  assert.deepEqual(s.paras.map((p) => p.bullet), ["1.", "2."], "번호가 1. 2.로 매겨진다");
  assert.ok(s.paras.every((p) => p.lineSpacing === 1.5 && p.numbered));
  assert.ok(s.paras.flatMap((p) => p.runs).every((r) => r.underline && r.strike && r.font.startsWith('"맑은 고딕"')));
  assert.equal(shapeOf(again, 0, 2).paras[0].bullet, null, "다른 도형은 그대로");

  const xml = partOf(again.save(), SLIDE1);
  assert.match(xml, /<a:bodyPr anchor="ctr"\/>/);
  assert.match(xml, /<a:pPr marL="342900" indent="-342900"><a:lnSpc><a:spcPct val="150000"\/><\/a:lnSpc><a:buFont typeface="\+mj-lt"\/><a:buAutoNum type="arabicPeriod"\/><\/a:pPr>/);
  assert.match(xml, /<a:rPr lang="ko-KR" sz="2000" u="sng" strike="sngStrike"><a:latin typeface="맑은 고딕"\/><a:ea typeface="맑은 고딕"\/><\/a:rPr>/);

  // 글머리 기호 → 없음, 서식 끄기, 테마 글꼴로
  setTextFormat(again, 0, [3], { list: "bullet" });
  assert.deepEqual(shapeOf(again, 0, 3).paras.map((p) => p.bullet), ["•", "•"]);
  assert.match(partOf(again.save(), SLIDE1), /<a:buFont typeface="Arial" panose="020B0604020202020204"\/><a:buChar char="•"\/>/);
  setTextFormat(again, 0, [3], { list: "none", underline: false, strike: false, font: "", lineSpacing: 1, anchor: "b" });
  const third = Deck.open(again.save());
  assert.deepEqual(textFormatOf(third, 0, shapeOf(third, 0, 3)), { font: "", underline: false, strike: false, list: "none", lineSpacing: 1, anchor: "b" });
  const x3 = partOf(third.save(), SLIDE1);
  assert.doesNotMatch(x3, /buChar|buAutoNum|u="sng"|strike=|<a:latin|<a:ea /);
  assert.match(x3, /<a:buNone\/>/);
});

test("서식 하나 바꾸기가 되돌리기 한 번이다", () => {
  const deck = Deck.open(buildPptx());
  setTextFormat(deck, 0, [2, 3], { underline: true });
  assert.ok(shapeOf(deck, 0, 2).paras[0].runs[0].underline && shapeOf(deck, 0, 3).paras[0].runs[0].underline);
  deck.undo();
  assert.ok(!shapeOf(deck, 0, 2).paras[0].runs[0].underline && !shapeOf(deck, 0, 3).paras[0].runs[0].underline);
});

test("이미 있는 하위 요소 사이에 스키마 순서대로 들어간다", () => {
  const files = unzipSync(buildPptx());
  // a run with ln, fill, highlight and cs already, a paragraph with spcBef, buClr, buSzPct, tabLst and defRPr
  files[SLIDE1] = strToU8(
    strFromU8(files[SLIDE1]).replace(
      '<a:p><a:r><a:rPr lang="ko-KR" sz="2000"/><a:t>2026년',
      '<a:p><a:pPr><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buClr><a:srgbClr val="FF0000"/></a:buClr><a:buSzPct val="80000"/><a:tabLst/><a:defRPr/></a:pPr>' +
        '<a:r><a:rPr lang="ko-KR" sz="2000"><a:ln w="100"/><a:solidFill><a:srgbClr val="112233"/></a:solidFill><a:highlight><a:srgbClr val="FFFF00"/></a:highlight><a:cs typeface="Arial"/><a:hlinkClick r:id=""/></a:rPr><a:t>2026년',
    ),
  );
  const deck = Deck.open(zipSync(files));
  setTextFormat(deck, 0, [3], { font: "Pretendard", list: "bullet", lineSpacing: 1.15 });
  setTextFormat(deck, 0, [3], { font: "Arial", list: "number", lineSpacing: 2 }); // replacing keeps one of each
  const xml = partOf(deck.save(), SLIDE1);
  for (const names of childOrders(xml, "pPr")) inOrder(names, PPR_SCHEMA_ORDER);
  for (const names of childOrders(xml, "rPr")) inOrder(names, RPR_SCHEMA_ORDER);
  const ppr = childOrders(xml, "pPr").find((n) => n.includes("spcBef"));
  assert.deepEqual(ppr, ["lnSpc", "spcBef", "buClr", "buSzPct", "buFont", "buAutoNum", "tabLst", "defRPr"]);
  const rpr = childOrders(xml, "rPr").find((n) => n.includes("ln"));
  assert.deepEqual(rpr, ["ln", "solidFill", "highlight", "latin", "ea", "cs", "hlinkClick"]);
  assert.equal(shapeOf(deck, 0, 3).paras[0].lineSpacing, 2);
});

test("다른 프로그램이 만든 pptx의 글머리·번호·줄 간격을 읽는다", () => {
  const files = unzipSync(buildPptx());
  // Keynote/Google 슬라이드처럼: lstStyle에 글머리·줄 간격, 문단에 번호(startAt, alphaLcParenR), 고정 줄 간격(spcPts), "150%" 표기
  const s2 = strFromU8(files["ppt/slides/slide2.xml"])
    .replace(
      /<a:lstStyle\/>(<a:p><a:r><a:rPr lang="ko-KR" sz="2000"\/><a:t>매출)/,
      '<a:lstStyle><a:lvl1pPr><a:lnSpc><a:spcPct val="115000"/></a:lnSpc><a:buFont typeface="Arial"/><a:buChar char="▪"/></a:lvl1pPr></a:lstStyle>$1',
    )
    .replace('<a:p><a:r><a:rPr lang="ko-KR" sz="2000"/><a:t>신규', '<a:p><a:pPr><a:lnSpc><a:spcPts val="3000"/></a:lnSpc></a:pPr><a:r><a:rPr lang="ko-KR" sz="2000"/><a:t>신규')
    .replace('<a:p><a:r><a:rPr lang="ko-KR" sz="2000"/><a:t>해외', '<a:p><a:pPr><a:lnSpc><a:spcPct val="150%"/></a:lnSpc><a:buNone/></a:pPr><a:r><a:rPr lang="ko-KR" sz="2000" strike="dblStrike"/><a:t>해외');
  const s3 = strFromU8(files["ppt/slides/slide3.xml"]).replace(
    /<a:p>(<a:r><a:rPr lang="ko-KR" sz="2000"\/><a:t>[34]분기)/g,
    '<a:p><a:pPr marL="342900" indent="-342900"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="alphaLcParenR" startAt="3"/></a:pPr>$1',
  );
  files["ppt/slides/slide2.xml"] = strToU8(s2);
  files["ppt/slides/slide3.xml"] = strToU8(s3);
  const deck = Deck.open(zipSync(files));

  const body = shapeOf(deck, 1, 3);
  assert.deepEqual(body.paras.map((p) => p.bullet), ["▪", "▪", null]);
  assert.deepEqual(body.paras.map((p) => p.lineSpacing), [1.15, 1, 1.5]);
  assert.equal(body.paras[1].lineSpacingPt, 30);
  assert.equal(body.paras[2].runs[0].strike, true);
  assert.equal(textFormatOf(deck, 1, body).list, "bullet");

  const plan = shapeOf(deck, 2, 4);
  assert.deepEqual(plan.paras.map((p) => p.bullet), ["c)", "d)"]);
  assert.equal(textFormatOf(deck, 2, plan).list, "number");
});

test("번호 표시와 ⌘U 밑줄 단축키", () => {
  assert.equal(autoNumLabel("arabicPeriod", 3), "3.");
  assert.equal(autoNumLabel("arabicParenBoth", 2), "(2)");
  assert.equal(autoNumLabel("romanUcPeriod", 4), "IV.");
  assert.equal(autoNumLabel("alphaUcParenR", 28), "AB)");
  assert.equal(autoNumLabel("circleNumDbPlain", 1), "①");
  const key = (code, o = {}) => ({ code, key: "u", metaKey: true, ctrlKey: true, shiftKey: false, altKey: false, isComposing: false, ...o });
  for (const style of ["figma", "ppt"]) {
    assert.deepEqual(actionFor(key("KeyU"), style), { do: "underline" });
    assert.equal(actionFor(key("KeyU", { shiftKey: true }), style), null);
  }
});
