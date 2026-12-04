// PPTX 슬라이드 배경색 · 화면 전환: 바꾸기 → 저장 → 다시 열기, 그리고 파워포인트가 여는 요소 순서.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import { ownBackground, readTransition, setBackground, setTransition } from "../../src/engines/pptx/slideStyle.ts";
import { transitionPlay } from "../../src/engines/pptx/transitionPlay.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const SLIDE1 = "ppt/slides/slide1.xml";
const SLIDE2 = "ppt/slides/slide2.xml";
const partOf = (bytes, name) => strFromU8(unzipSync(bytes)[name]);
/** the slide root's child element names, in order */
const order = (xml) => {
  const root = new DOMParser().parseFromString(xml, "application/xml").documentElement;
  return Array.from(root.children).map((c) => c.localName);
};

/** the fixture with slide 1 carrying animations (p:timing, p:extLst) and slide 2 a PowerPoint 2010 style transition */
function richPptx() {
  const files = unzipSync(buildPptx());
  const s1 = strFromU8(files[SLIDE1]).replace(
    "</p:sld>",
    '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"/></p:par></p:tnLst></p:timing><p:extLst/></p:sld>',
  );
  const s2 = strFromU8(files[SLIDE2]).replace(
    "</p:clrMapOvr>",
    '</p:clrMapOvr><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      '<mc:Choice xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p14">' +
      '<p:transition spd="slow" p14:dur="1600"><p14:vortex dir="r"/></p:transition></mc:Choice>' +
      '<mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>',
  );
  files[SLIDE1] = strToU8(s1);
  files[SLIDE2] = strToU8(s2);
  return zipSync(files);
}

test("배경색을 넣고 저장했다가 다시 열면 그 색이다, 지우면 레이아웃 배경으로 돌아간다", () => {
  const deck = Deck.open(buildPptx());
  const before = deck.slides()[0].background;
  setBackground(deck, 0, "#1f2a44");
  assert.equal(deck.slides()[0].background.toLowerCase(), "#1f2a44");
  assert.equal(ownBackground(deck, 0), "#1F2A44");

  const again = Deck.open(deck.save());
  assert.equal(again.slides()[0].background.toLowerCase(), "#1f2a44");
  assert.equal(again.slides()[1].background, before, "다른 슬라이드는 그대로");
  const xml = partOf(again.save(), SLIDE1);
  assert.match(xml, /<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="1F2A44"\/><\/a:solidFill><a:effectLst\/><\/p:bgPr><\/p:bg><p:spTree>/);

  setBackground(again, 0, null);
  assert.equal(ownBackground(again, 0), null);
  assert.equal(again.slides()[0].background, before);
  assert.doesNotMatch(partOf(again.save(), SLIDE1), /<p:bg>/);
});

test("배경색 '모든 슬라이드에 적용'은 한 번에 되돌릴 수 있다", () => {
  const deck = Deck.open(buildPptx());
  const n = deck.slides().length;
  setBackground(deck, "all", "#FFF4D6");
  assert.deepEqual(deck.slides().map((s) => s.background.toLowerCase()), Array(n).fill("#fff4d6"));
  deck.undo();
  assert.ok(deck.slides().every((s) => s.background.toLowerCase() !== "#fff4d6"));
});

test("전환 효과를 넣고 저장했다가 다시 열면 종류·방향·속도가 그대로다", () => {
  const deck = Deck.open(buildPptx());
  assert.equal(deck.slides()[0].transition, null);
  setTransition(deck, 0, { kind: "push", dir: "u", speed: "fast" });
  setTransition(deck, 1, { kind: "wipe", dir: "r", speed: "slow" });
  setTransition(deck, 2, { kind: "fade", dir: "l", speed: "med" });

  const again = Deck.open(deck.save());
  const [a, b, c] = again.slides().map((s) => s.transition);
  assert.deepEqual(a, { kind: "push", dir: "u", speed: "fast", ms: 500 });
  assert.deepEqual(b, { kind: "wipe", dir: "r", speed: "slow", ms: 1000 });
  assert.equal(c.kind, "fade");
  assert.match(partOf(again.save(), SLIDE1), /<p:transition spd="fast"><p:push dir="u"\/><\/p:transition>/);

  setTransition(again, 0, { kind: "none", dir: "l", speed: "med" });
  assert.equal(again.slides()[0].transition, null);
  assert.doesNotMatch(partOf(again.save(), SLIDE1), /transition/);
});

test("전환은 스키마 순서 — cSld, clrMapOvr 뒤, timing·extLst 앞 (파워포인트가 열 수 있게)", () => {
  const deck = Deck.open(richPptx());
  setTransition(deck, 0, { kind: "cut", dir: "l", speed: "med" });
  setBackground(deck, 0, "#E8F0FE");
  const xml = partOf(deck.save(), SLIDE1);
  assert.deepEqual(order(xml), ["cSld", "clrMapOvr", "transition", "timing", "extLst"]);
  // 두 번 넣어도 하나만
  setTransition(deck, 0, { kind: "fade", dir: "l", speed: "slow" });
  assert.deepEqual(order(partOf(deck.save(), SLIDE1)), ["cSld", "clrMapOvr", "transition", "timing", "extLst"]);
  // bg는 cSld의 첫 요소
  const cSld = new DOMParser().parseFromString(xml, "application/xml").documentElement.firstElementChild;
  assert.deepEqual(Array.from(cSld.children).map((c) => c.localName), ["bg", "spTree"]);
});

test("파워포인트 2010식(mc:AlternateContent) 전환을 읽고, 바꾸면 하나로 갈아 끼운다", () => {
  const deck = Deck.open(richPptx());
  const t = deck.slides()[1].transition;
  assert.equal(t.kind, "fade", "아는 효과(Fallback의 fade)를 고른다");
  assert.equal(t.ms, 1600, "p14:dur를 읽는다");
  setTransition(deck, 1, { kind: "push", dir: "l", speed: "med" });
  const xml = partOf(deck.save(), SLIDE2);
  assert.deepEqual(order(xml), ["cSld", "clrMapOvr", "transition"]);
  assert.doesNotMatch(xml, /AlternateContent/);
});

test("readTransition: 모르는 효과는 other, 효과 없는 transition은 none", () => {
  const root = (inner) =>
    new DOMParser().parseFromString(
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld/>${inner}</p:sld>`,
      "application/xml",
    ).documentElement;
  assert.equal(readTransition(root("")), null);
  assert.equal(readTransition(root('<p:transition spd="fast"/>')).kind, "none");
  assert.equal(readTransition(root("<p:transition><p:dissolve/></p:transition>")).kind, "other");
});

test("발표 재생: 밀어내기는 들어오고 나가는 두 장, 뒤로 가면 방향이 반대, 나타내기는 애니메이션 없음", () => {
  const push = transitionPlay({ kind: "push", dir: "l", speed: "fast", ms: 500 });
  assert.equal(push.ms, 500);
  assert.equal(push.enter["--tr-x"], "100%");
  assert.equal(push.leave["--tr-x"], "-100%");
  const back = transitionPlay({ kind: "push", dir: "l", speed: "fast", ms: 500 }, true);
  assert.equal(back.enter["--tr-x"], "-100%");
  assert.match(transitionPlay({ kind: "fade", dir: "l", speed: "med", ms: 750 }).enter.animation, /prism-tr-fade 750ms/);
  assert.match(transitionPlay({ kind: "wipe", dir: "u", speed: "med", ms: 750 }).enter["--tr-clip"], /inset\(100% 0 0 0\)/);
  assert.equal(transitionPlay({ kind: "cut", dir: "l", speed: "med", ms: 750 }), null);
  assert.equal(transitionPlay(null), null);
});
