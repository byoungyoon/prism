// 발표자 노트: setNotes → save → open 으로 남는지, .pptx 안에 진짜 notesSlide(+노트 마스터)로 들어가는지.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { strFromU8, unzipSync } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const NOTE = "인사하고 회사 소개 시작\n<숫자>는 & 강조하기";

test("노트를 쓰고 저장한 뒤 다시 열어도 남아 있고, notesSlide로 들어간다", () => {
  const deck = Deck.open(buildPptx());
  assert.equal(deck.notes(0), "");
  deck.setNotes(0, NOTE);
  assert.equal(deck.notes(0), NOTE);
  assert.equal(deck.notes(1), "", "다른 장에는 노트가 없어야 해요");

  const files = unzipSync(deck.save());
  const slideRels = strFromU8(files["ppt/slides/_rels/slide1.xml.rels"]);
  assert.match(slideRels, /relationships\/notesSlide" Target="\.\.\/notesSlides\/notesSlide1\.xml"/);
  const ns = strFromU8(files["ppt/notesSlides/notesSlide1.xml"]);
  assert.match(ns, /<p:notes /);
  assert.match(ns, /<p:ph type="body"/);
  assert.match(ns, /<a:t>인사하고 회사 소개 시작<\/a:t>/);
  assert.match(ns, /&lt;숫자&gt;는 &amp; 강조하기/);
  const nsRels = strFromU8(files["ppt/notesSlides/_rels/notesSlide1.xml.rels"]);
  assert.match(nsRels, /relationships\/notesMaster" Target="\.\.\/notesMasters\/notesMaster1\.xml"/);
  assert.match(nsRels, /relationships\/slide" Target="\.\.\/slides\/slide1\.xml"/);
  assert.ok(files["ppt/notesMasters/notesMaster1.xml"], "노트 마스터가 있어야 해요");
  assert.match(strFromU8(files["ppt/notesMasters/_rels/notesMaster1.xml.rels"]), /relationships\/theme"/);
  const ct = strFromU8(files["[Content_Types].xml"]);
  assert.match(ct, /PartName="\/ppt\/notesSlides\/notesSlide1\.xml" ContentType="[^"]+notesSlide\+xml"/);
  assert.match(ct, /PartName="\/ppt\/notesMasters\/notesMaster1\.xml" ContentType="[^"]+notesMaster\+xml"/);
  const pres = strFromU8(files["ppt/presentation.xml"]);
  assert.match(pres, /<p:notesMasterIdLst><p:notesMasterId r:id="rId\d+"\/><\/p:notesMasterIdLst><p:sldIdLst>/);

  const again = Deck.open(deck.save());
  assert.equal(again.notes(0), NOTE);
  // 고쳐 써도 같은 notesSlide를 쓴다
  again.setNotes(0, "짧게");
  again.setNotes(2, "마무리 인사");
  const f2 = unzipSync(again.save());
  assert.equal(Object.keys(f2).filter((n) => /^ppt\/notesMasters\/notesMaster\d+\.xml$/.test(n)).length, 1);
  const third = Deck.open(again.save());
  assert.deepEqual([third.notes(0), third.notes(1), third.notes(2)], ["짧게", "", "마무리 인사"]);
});

test("노트 고치기는 되돌릴 수 있고, 같은 글이면 바뀌지 않는다", () => {
  const deck = Deck.open(buildPptx());
  deck.setNotes(1, "첫 노트");
  const v = deck.version;
  deck.setNotes(1, "첫 노트");
  assert.equal(deck.version, v);
  deck.setNotes(1, "둘째 노트");
  deck.undo();
  assert.equal(deck.notes(1), "첫 노트");
  deck.undo();
  assert.equal(deck.notes(1), "");
});

test("슬라이드를 지우면 그 노트도 같이 지워진다", () => {
  const deck = Deck.open(buildPptx());
  deck.setNotes(0, "지워질 노트");
  deck.deleteSlide(0);
  const files = unzipSync(deck.save());
  assert.ok(!Object.keys(files).some((n) => n.startsWith("ppt/notesSlides/notesSlide")));
});
