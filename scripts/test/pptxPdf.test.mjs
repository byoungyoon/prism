// PPTX → PDF 작성기(buildPdf): 페이지 수·크기, 상호 참조표 위치가 맞는지.  node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPdf } from "../../src/engines/pptx/pdf.ts";

const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const page = { jpeg: fakeJpeg, px: { w: 2000, h: 1125 }, pt: { w: 960, h: 540 } };
const latin1 = (u) => Buffer.from(u).toString("latin1");

test("슬라이드마다 한 페이지, 페이지 크기는 슬라이드 크기(pt)", () => {
  const text = latin1(buildPdf([page, page, page], "발표자료"));
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.match(text, /\/Count 3 /);
  assert.equal(text.match(/\/Type \/Page /g).length, 3);
  assert.equal(text.match(/\/MediaBox \[0 0 960 540\]/g).length, 3);
  assert.match(text, /\/Width 2000 \/Height 1125 .*\/Filter \/DCTDecode \/Length 9 /);
  assert.ok(text.trimEnd().endsWith("%%EOF"));
});

test("xref 위치가 실제 객체 위치와 맞는다", () => {
  const text = latin1(buildPdf([page, page]));
  const start = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.startsWith("xref", start));
  const rows = text.slice(start).split("\n").slice(3).filter((l) => /^\d{10} 00000 n/.test(l));
  assert.equal(rows.length, 3 + 2 * 3);
  rows.forEach((r, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, Number(r.slice(0, 10))), `객체 ${i + 1}`));
});

test("한글 제목은 UTF-16으로 들어간다", () => {
  const text = latin1(buildPdf([page], "발표"));
  assert.match(text, /\/Title <FEFFBC1CD45C>/);
});

test("빈 덱은 거절한다", () => {
  assert.throws(() => buildPdf([]));
});
