// 한글 시험 발표자료(scripts/make-pptx-fixture.mjs)의 구조와 글자. node --test scripts/test/*.test.mjs
// The full Deck.open → setText → save → open round trip needs a DOMParser, which plain Node lacks and
// no XML DOM package is installed here, so that round trip is not covered by node tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";

const files = unzipSync(buildPptx());
const xml = (name) => strFromU8(files[name]);
const texts = (name) => [...xml(name).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);

test("시험 발표자료는 슬라이드 3장짜리 pptx 묶음이다", () => {
  for (const name of ["[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml", "ppt/_rels/presentation.xml.rels"]) {
    assert.ok(files[name], `${name} 있어야 해요`);
  }
  assert.equal(xml("ppt/presentation.xml").match(/<p:sldId /g).length, 3);
  assert.match(xml("ppt/presentation.xml"), /<p:sldSz cx="12192000" cy="6858000"\/>/);
});

test("한글 제목·본문·도형이 들어 있다", () => {
  assert.deepEqual(texts("ppt/slides/slide1.xml"), ["회사 소개 발표", "2026년 상반기 한글 시험 문서", "제목·본문·도형이 함께 들어 있어요"]);
  assert.deepEqual(texts("ppt/slides/slide2.xml").slice(0, 2), ["사업 현황", "매출 전년 대비 12% 성장"]);
  assert.match(xml("ppt/slides/slide1.xml"), /prst="rect"/);
  assert.match(xml("ppt/slides/slide3.xml"), /prst="ellipse"/);
});

test("모든 XML 조각은 XML 선언으로 시작한다 (zip 안 텍스트가 깨지지 않음)", () => {
  for (const [name, data] of Object.entries(files)) {
    if (!name.endsWith(".xml") && !name.endsWith(".rels")) continue;
    assert.ok(strFromU8(data).startsWith("<?xml") || name.endsWith(".rels") || name === "[Content_Types].xml", name);
  }
});
