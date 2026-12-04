// 한글 시험 발표자료의 왕복: Deck.open → setText → save → open. DOMParser·XMLSerializer는 jsdom으로 넣는다.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { strFromU8, unzipSync } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";

// one window for the parser and serializer the model uses (it only needs XML parsing, not a page)
const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const KO = "한글 수정 ✓";
const titleOf = (deck) => deck.slides()[0].shapes.find((s) => s.text.includes("회사 소개 발표"));

test("한글 발표자료를 열고 글자를 고쳐 저장하면 다시 열었을 때 같은 글자다", () => {
  const first = Deck.open(buildPptx());
  const title = titleOf(first);
  assert.ok(title, "1쪽 제목을 찾아야 해요");
  first.setText(0, title.id, KO);

  const saved = first.save();
  assert.ok(saved instanceof Uint8Array && saved.length > 0);

  const again = Deck.open(saved);
  const found = again.slides()[0].shapes.find((s) => s.id === title.id);
  assert.ok(found, "같은 도형 id가 그대로 있어야 해요");
  assert.equal(found.text, KO);
  // 손대지 않은 2쪽 제목은 그대로다
  assert.match(again.slides()[1].shapes.map((s) => s.text).join("\n"), /사업 현황/);
});

test("글자를 고친 뒤 되돌리면 원래 글자가 나온다 (메모리 실행 취소)", () => {
  const deck = Deck.open(buildPptx());
  const title = titleOf(deck);
  deck.setText(0, title.id, KO);
  assert.equal(deck.canUndo, true);
  deck.undo();
  assert.equal(titleOf(deck).text, "회사 소개 발표");
});

// 1×1 빨간 점 png
const PNG = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"),
);

test("사진을 넣고 저장하면 다시 열었을 때 그림·미디어·관계·형식이 남아 있다", () => {
  const deck = Deck.open(buildPptx());
  const box = { x: 1000000, y: 800000, w: 2000000, h: 1500000 };
  const id = deck.addPicture(0, PNG, "png", box, "사진 테스트");
  const pic = deck.slides()[0].shapes.find((s) => s.id === id);
  assert.equal(pic?.kind, "pic");

  const saved = deck.save();
  const files = unzipSync(saved);
  const media = Object.keys(files).filter((n) => n.startsWith("ppt/media/"));
  assert.equal(media.length, 1);
  assert.deepEqual(Array.from(files[media[0]]), Array.from(PNG), "사진 바이트가 그대로여야 해요");
  assert.match(strFromU8(files["[Content_Types].xml"]), /<Default Extension="png" ContentType="image\/png"\/>/);
  assert.match(strFromU8(files["ppt/slides/_rels/slide1.xml.rels"]), /relationships\/image" Target="\.\.\/media\/image1\.png"/);
  assert.match(strFromU8(files["ppt/slides/slide1.xml"]), /<p:pic>.*<a:blip r:embed="rId\d+"\/>/s);

  const again = Deck.open(saved);
  const back = again.slides()[0].shapes.find((s) => s.id === id);
  assert.ok(back, "다시 열어도 사진이 있어야 해요");
  assert.equal(back.kind, "pic");
  assert.equal(back.name, "사진 테스트");
  assert.deepEqual({ x: back.x, y: back.y, w: back.w, h: back.h }, box);
  assert.ok(back.image, "사진을 보여줄 주소가 있어야 해요");

  // 이동·크기 조절·삭제·되돌리기
  again.setBox(0, id, { x: 0, y: 0, w: 500000, h: 400000 });
  assert.equal(again.slides()[0].shapes.find((s) => s.id === id).w, 500000);
  again.deleteShapes(0, [id]);
  assert.ok(!again.slides()[0].shapes.some((s) => s.id === id));
  again.undo();
  assert.ok(again.slides()[0].shapes.some((s) => s.id === id));
});

test("사진 넣기를 되돌리면 그림과 미디어가 함께 사라진다", () => {
  const deck = Deck.open(buildPptx());
  const id = deck.addPicture(1, PNG, "png", { x: 0, y: 0, w: 100, h: 100 });
  deck.addPicture(1, PNG, "jpg", { x: 0, y: 0, w: 100, h: 100 });
  deck.undo();
  deck.undo();
  assert.ok(!deck.slides()[1].shapes.some((s) => s.id === id));
  assert.ok(!Object.keys(unzipSync(deck.save())).some((n) => n.startsWith("ppt/media/")));
});

test("작업대(슬라이드 밖)에 둔 도형은 저장 후 다시 열어도 그 자리에 있다", () => {
  const d = Deck.open(buildPptx());
  const W = d.width;
  const out = d.addShape(0, "rect", { x: -3000000, y: -1000000, w: 2000000, h: 800000 });
  const edge = d.addShape(0, "ellipse", { x: W - 500000, y: 100000, w: 1500000, h: 900000 });
  const again = Deck.open(d.save());
  const shapes = again.slides()[0].shapes;
  const a = shapes.find((s) => s.id === out);
  const b = shapes.find((s) => s.id === edge);
  assert.deepEqual([a.x, a.y, a.w, a.h], [-3000000, -1000000, 2000000, 800000]);
  assert.deepEqual([b.x, b.y], [W - 500000, 100000]);
});
