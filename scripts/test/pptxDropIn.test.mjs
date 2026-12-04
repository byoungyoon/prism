// 슬라이드 끌어놓기(dropIn.ts): 글 뽑기·파일 종류·글상자 자리, 놓기 한 번 = 되돌리기 한 번.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import { fileKind, htmlToText, isOutsideDrag, pickText, placeDrop, skippedNote, stuffFromRust, textBox, textTargetAt } from "../../src/engines/pptx/dropIn.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const pictureBox = (px, slide, at) => ({ x: Math.round(at.x - 50000), y: Math.round(at.y - 50000), w: 100000, h: 100000 });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test("HTML은 글만 남긴다 (줄바꿈·목록·엔티티)", () => {
  assert.equal(htmlToText("<p>안녕 <b>세상</b></p><p>둘째&nbsp;줄 &amp; &#x1F600;</p><script>x()</script>"), "안녕 세상\n둘째 줄 & 😀");
  assert.equal(htmlToText("<ul><li>하나</li><li>둘</li></ul>"), "• 하나\n• 둘");
  assert.equal(pickText("  ", "<div>가</div>"), "가");
  assert.equal(pickText("평문\r\n둘", "<b>무시</b>"), "평문\n둘");
});

test("파일 종류: 사진·글·그 밖", () => {
  assert.equal(fileKind("a.PNG"), "image");
  assert.equal(fileKind("x", "image/webp"), "image");
  assert.equal(fileKind("노트.md"), "text");
  assert.equal(fileKind("a.pdf", "application/pdf"), "other");
  assert.match(skippedNote(["a.pdf"]), /a\.pdf/);
  assert.equal(skippedNote([]), "");
});

test("바깥 끌기만 받는다 (장 순서 바꾸기 끌기는 아님)", () => {
  assert.equal(isOutsideDrag(["Files"]), true);
  assert.equal(isOutsideDrag(["text/plain"]), true);
  assert.equal(isOutsideDrag(["text/x-prism-slide", "text/plain"]), false);
  assert.equal(isOutsideDrag([]), false);
});

test("글상자는 놓은 자리에서 시작하고 슬라이드 안에 머문다", () => {
  const slide = { width: 12192000, height: 6858000 };
  const b = textBox("짧은 글", slide, { x: 1000000, y: 1000000 });
  assert.deepEqual([b.x, b.y], [1000000, 1000000]);
  const edge = textBox("오른쪽 끝", slide, { x: slide.width - 10, y: 100 });
  assert.ok(edge.x + edge.w <= slide.width);
  const long = textBox("가".repeat(300), slide, { x: 0, y: 0 });
  assert.ok(long.w <= slide.width * 0.7 + 1);
  assert.ok(long.h > textBox("가", slide, { x: 0, y: 0 }).h);
  // 작업대(슬라이드 밖)에 놓으면 그 자리 그대로
  assert.equal(textBox("밖", slide, { x: -2000000, y: 100 }).x, -2000000);
});

test("사진 여러 장과 글을 한 번에 놓으면 되돌리기 한 번에 모두 사라진다", () => {
  const deck = Deck.open(buildPptx());
  const before = deck.slides()[0].shapes.length;
  const pics = [
    { bytes: PNG, ext: "png", w: 10, h: 10 },
    { bytes: PNG, ext: "png", w: 10, h: 10 },
  ];
  const at = { x: 6000000, y: 3000000 };
  const ids = placeDrop(deck, 0, at, pics, ["끌어온 글"], pictureBox);
  assert.equal(ids.length, 3);
  const s = deck.slides()[0];
  assert.equal(s.shapes.length, before + 3);
  const pic = s.shapes.find((x) => x.id === ids[0]);
  assert.equal(pic.kind, "pic");
  assert.deepEqual([pic.x + 50000, pic.y + 50000], [at.x, at.y]);
  assert.equal(s.shapes.find((x) => x.id === ids[2]).text, "끌어온 글");
  deck.undo();
  assert.equal(deck.slides()[0].shapes.length, before);
});

test("글상자 위에 글을 놓으면 그 끝에 붙는다", () => {
  const deck = Deck.open(buildPptx());
  const id = deck.addShape(0, "text", { x: 1000000, y: 1000000, w: 3000000, h: 800000 }, "원래 글");
  const s = deck.slides()[0];
  const at = { x: 1500000, y: 1200000 };
  assert.equal(textTargetAt(s, at)?.id, id);
  const n = s.shapes.length;
  const ids = placeDrop(deck, 0, at, [], ["붙는 글"], pictureBox);
  assert.deepEqual(ids, [id]);
  assert.equal(deck.slides()[0].shapes.length, n);
  assert.equal(deck.slides()[0].shapes.find((x) => x.id === id).text, "원래 글\n붙는 글");
  deck.undo();
  assert.equal(deck.slides()[0].shapes.find((x) => x.id === id).text, "원래 글");
});

test("빈 곳에 글을 놓으면 새 글상자", () => {
  const deck = Deck.open(buildPptx());
  const s = deck.slides()[0];
  const at = { x: s.width - 100, y: s.height - 100 };
  if (textTargetAt(s, at)) return; // 픽스처 모양이 바뀌면 건너뜀
  const [id] = placeDrop(deck, 0, at, [], ["첫 줄\n둘째 줄"], pictureBox);
  const t = deck.slides()[0].shapes.find((x) => x.id === id);
  assert.equal(t.text, "첫 줄\n둘째 줄");
  assert.ok(t.x + t.w <= s.width && t.y + t.h <= s.height);
});

test("앱의 Rust 답을 넣을 것으로 바꾼다", () => {
  const b64 = Buffer.from(PNG).toString("base64");
  const st = stuffFromRust({
    items: [
      { kind: "image", name: "a.png", mime: "image/png", b64 },
      { kind: "text", name: "메모.md", text: "# 제목\n\n\n\n본문\n" },
      { kind: "skip", name: "a.zip" },
    ],
    text: null,
    html: null,
  });
  assert.equal(st.images.length, 1);
  assert.deepEqual([...st.images[0].bytes], [...PNG]);
  assert.deepEqual(st.texts, ["# 제목\n\n본문"]);
  assert.deepEqual(st.skipped, ["a.zip"]);
  // 파일이 아닌 끌기: 끌기 대지의 글 (HTML은 글만)
  assert.deepEqual(stuffFromRust({ items: [], text: null, html: "<p>웹 <i>글</i></p>" }).texts, ["웹 글"]);
  assert.deepEqual(stuffFromRust({ items: [], text: null, html: null }).texts, []);
});
