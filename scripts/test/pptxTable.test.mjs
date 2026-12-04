// PPTX 표: 만들기·칸 글·행/열 추가·삭제가 저장→다시 열기 뒤에도 남는지, 다른 프로그램이 만든 표(칸 채우기·
// 테두리·병합)를 읽는지, 그리기 함수가 오류 없이 도는지.  node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { strFromU8, unzipSync } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import { deleteCol, deleteRow, insertCol, insertRow, insertTable, nextCell, setCellText, DEFAULT_TABLE_STYLE } from "../../src/engines/pptx/tableEdit.ts";
import { cellAt, drawTable, tableGeom } from "../../src/engines/pptx/tableDraw.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const reopen = (deck) => Deck.open(deck.save());
const tableOf = (deck, id) => deck.slides()[0].shapes.find((s) => s.id === id);
const texts = (t) => t.tableInfo.cells.map((row) => row.map((c) => c.text));

test("표를 만들면 행·열·격자·기본 모양(머리 행·줄무늬)이 생기고 저장 뒤에도 그대로다", () => {
  const deck = Deck.open(buildPptx());
  const id = insertTable(deck, 0, 3, 4);
  const again = reopen(deck);
  const t = tableOf(again, id);
  assert.equal(t.kind, "table");
  assert.equal(t.tableInfo.rows.length, 3);
  assert.equal(t.tableInfo.cols.length, 4);
  assert.equal(t.tableInfo.styleId, DEFAULT_TABLE_STYLE);
  assert.ok(t.tableInfo.firstRow && t.tableInfo.bandRow);
  // 머리 행은 진한 색·흰 굵은 글, 아래 행은 줄무늬 (서로 다른 연한 색)
  const [head, r1, r2] = t.tableInfo.cells.map((row) => row[0]);
  assert.ok(head.fill && head.bold);
  assert.equal(head.color.toUpperCase(), "#FFFFFF");
  assert.ok(r1.fill && r2.fill && r1.fill !== r2.fill && r1.fill !== head.fill);
  // 틀 크기 = 열 폭 합 × 행 높이 합
  assert.equal(t.w, t.tableInfo.cols.reduce((a, b) => a + b, 0));
  assert.equal(t.h, t.tableInfo.rows.reduce((a, b) => a + b, 0));
  // 슬라이드 XML에 표 구조가 들어 있다
  const xml = strFromU8(unzipSync(again.save())["ppt/slides/slide1.xml"]);
  assert.match(xml, /<a:graphicData uri="http:\/\/schemas\.openxmlformats\.org\/drawingml\/2006\/table">/);
  assert.match(xml, /<a:tblPr firstRow="1" bandRow="1">/);
  assert.equal((xml.match(/<a:gridCol /g) ?? []).length, 4);
  // 되돌리기 한 번에 표가 사라진다
  deck.undo();
  assert.equal(tableOf(deck, id), undefined);
});

test("칸 글을 바꾸면 저장→다시 열기 뒤에도 남는다 (여러 줄·한글)", () => {
  const deck = Deck.open(buildPptx());
  const id = insertTable(deck, 0, 2, 2);
  setCellText(deck, 0, id, 0, 0, "항목");
  setCellText(deck, 0, id, 0, 1, "값");
  setCellText(deck, 0, id, 1, 1, "첫 줄\n둘째 줄");
  const t = tableOf(reopen(deck), id);
  assert.deepEqual(texts(t), [
    ["항목", "값"],
    ["", "첫 줄\n둘째 줄"],
  ]);
  assert.deepEqual(t.table, texts(t));
});

test("행 위/아래 추가·삭제, 열 왼쪽/오른쪽 추가·삭제가 저장 뒤에도 맞다 (표 폭은 그대로)", () => {
  const deck = Deck.open(buildPptx());
  const id = insertTable(deck, 0, 2, 2);
  setCellText(deck, 0, id, 0, 0, "A");
  setCellText(deck, 0, id, 1, 0, "B");
  const width = tableOf(deck, id).w;
  insertRow(deck, 0, id, 0, false); // 맨 위에
  insertRow(deck, 0, id, 2, true); // 맨 아래에
  let t = tableOf(deck, id);
  assert.deepEqual(texts(t).map((r) => r[0]), ["", "A", "B", ""]);
  assert.equal(t.h, t.tableInfo.rows.reduce((a, b) => a + b, 0));
  deleteRow(deck, 0, id, 0);
  insertCol(deck, 0, id, 0, false); // 왼쪽에
  insertCol(deck, 0, id, 2, true); // 오른쪽 끝에
  t = tableOf(reopen(deck), id);
  assert.deepEqual(texts(t), [
    ["", "A", "", ""],
    ["", "B", "", ""],
    ["", "", "", ""],
  ]);
  assert.equal(t.tableInfo.cols.length, 4);
  assert.ok(Math.abs(t.w - width) <= 4, "열을 더해도 표 폭은 그대로");
  deleteCol(deck, 0, id, 0);
  deleteCol(deck, 0, id, 2);
  deleteRow(deck, 0, id, 2);
  t = tableOf(reopen(deck), id);
  assert.deepEqual(texts(t), [
    ["A", ""],
    ["B", ""],
  ]);
  assert.ok(Math.abs(t.w - width) <= 4);
  // 마지막 행·열은 지우지 않는다
  deleteRow(deck, 0, id, 1);
  deleteCol(deck, 0, id, 1);
  assert.throws(() => deleteRow(deck, 0, id, 0), /마지막 행/);
  assert.throws(() => deleteCol(deck, 0, id, 0), /마지막 열/);
});

// 다른 프로그램이 만든 표: 스타일 id 없음, 칸 채우기·테두리·병합(가로 gridSpan/hMerge, 세로 rowSpan/vMerge)
const tc = (text, attrs = "", tcPr = "<a:tcPr/>") =>
  `<a:tc${attrs}><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${text ? `<a:r><a:rPr lang="ko-KR" sz="1200"/><a:t>${text}</a:t></a:r>` : '<a:endParaRPr lang="ko-KR"/>'}</a:p></a:txBody>${tcPr}</a:tc>`;
const RED = '<a:tcPr anchor="ctr"><a:lnL w="25400"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:lnL><a:lnR><a:noFill/></a:lnR><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:tcPr>';
const EXTERNAL =
  `<p:graphicFrame xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
  `<p:nvGraphicFramePr><p:cNvPr id="900" name="Table 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="100000" y="100000"/><a:ext cx="3000000" cy="1200000"/></p:xfrm>` +
  `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/>` +
  `<a:tblGrid><a:gridCol w="1000000"/><a:gridCol w="1000000"/><a:gridCol w="1000000"/></a:tblGrid>` +
  `<a:tr h="400000">${tc("합친 머리", ' gridSpan="2"')}${tc("", ' hMerge="1"')}${tc("셋")}</a:tr>` +
  `<a:tr h="400000">${tc("세로", ' rowSpan="2"')}${tc("빨강", "", RED)}${tc("x")}</a:tr>` +
  `<a:tr h="400000">${tc("", ' vMerge="1"')}${tc("y")}${tc("z")}</a:tr>` +
  `</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;

function withExternal() {
  const deck = Deck.open(buildPptx());
  deck._editSlide(0, (doc) => {
    const tree = doc.getElementsByTagNameNS("http://schemas.openxmlformats.org/presentationml/2006/main", "spTree")[0];
    tree.appendChild(doc.importNode(new DOMParser().parseFromString(EXTERNAL, "application/xml").documentElement, true));
  });
  return reopen(deck);
}

test("다른 프로그램의 표: 병합·칸 채우기·테두리·글 크기를 읽는다", () => {
  const t = tableOf(withExternal(), 900);
  const info = t.tableInfo;
  assert.equal(info.cells[0][0].gridSpan, 2);
  assert.equal(info.cells[0][1].hMerge, true);
  assert.equal(info.cells[1][0].rowSpan, 2);
  assert.equal(info.cells[2][0].vMerge, true);
  const red = info.cells[1][1];
  assert.equal(red.fill.toUpperCase(), "#FF0000");
  assert.equal(red.anchor, "ctr");
  assert.equal(red.border.l.color.toUpperCase(), "#00FF00");
  assert.equal(red.border.l.width, 25400);
  assert.equal(red.border.r, null);
  assert.equal(red.size, 12);
  // 스타일 id가 없어도 기본 모양(머리 행 진한 색)을 흉내 낸다
  assert.ok(info.cells[0][0].fill && info.cells[0][0].bold);
  // 병합된 칸을 누르면 병합의 첫 칸이 잡힌다
  const g = tableGeom(info, (n) => n / 10000);
  assert.deepEqual(cellAt(info, g, 150, 10), { r: 0, c: 0 });
  assert.deepEqual(cellAt(info, g, 10, 100), { r: 1, c: 0 });
  // Tab은 덮인 칸을 건너뛴다
  assert.deepEqual(nextCell(info, 0, 0), { r: 0, c: 2 });
  assert.deepEqual(nextCell(info, 1, 2), { r: 2, c: 1 });
  assert.equal(nextCell(info, 2, 2), null);
});

test("병합된 표에 행·열을 더하고 지워도 병합이 맞게 늘고 준다", () => {
  const deck = withExternal();
  insertRow(deck, 0, 900, 1, true); // 세로 병합 가운데에
  let info = tableOf(deck, 900).tableInfo;
  assert.equal(info.cells[1][0].rowSpan, 3);
  assert.equal(info.cells[2][0].vMerge, true);
  insertCol(deck, 0, 900, 0, true); // 가로 병합 가운데에
  info = tableOf(deck, 900).tableInfo;
  assert.equal(info.cells[0][0].gridSpan, 3);
  assert.equal(info.cells[0][1].hMerge, true);
  deleteRow(deck, 0, 900, 1); // 세로 병합의 첫 칸을 지우면 아래 칸이 이어받는다
  info = tableOf(reopen(deck), 900).tableInfo;
  assert.equal(info.cells[1][0].text, "세로");
  assert.equal(info.cells[1][0].rowSpan, 2);
  assert.equal(info.cells[1][0].vMerge, false);
  deleteCol(deck, 0, 900, 0);
  info = tableOf(reopen(deck), 900).tableInfo;
  assert.equal(info.cells[0][0].text, "합친 머리");
  assert.equal(info.cells[0][0].gridSpan, 2);
  assert.equal(info.cols.length, 3);
});

/** canvas 2D 흉내: 부른 것만 센다 */
function fakeCtx() {
  const calls = { fillRect: 0, stroke: 0, fillText: [] };
  return {
    calls,
    ctx: new Proxy(
      {},
      {
        get(t, k) {
          if (k in t) return t[k];
          if (k === "measureText") return (s) => ({ width: s.length * 7 });
          if (k === "fillRect") return () => calls.fillRect++;
          if (k === "stroke") return () => calls.stroke++;
          if (k === "fillText") return (s) => calls.fillText.push(s);
          return () => {};
        },
        set(t, k, v) {
          t[k] = v;
          return true;
        },
      },
    ),
  };
}

test("그리기: 표를 칸 채우기·선·글자로 오류 없이 그린다 (병합 칸은 한 번만)", () => {
  const t = tableOf(withExternal(), 900);
  const { ctx, calls } = fakeCtx();
  drawTable(ctx, t.tableInfo, (n) => n / 9525);
  // 칸 7개 (9칸 중 덮인 2칸 빼고)가 채워지고, 글자 7개가 그려진다
  assert.equal(calls.fillRect, 7);
  assert.ok(calls.stroke > 0);
  assert.deepEqual(calls.fillText.sort(), ["x", "y", "z", "빨강", "세로", "셋", "합친 머리"].sort());
  // 새 표(글 없음)도 오류 없이
  const deck = Deck.open(buildPptx());
  const id = insertTable(deck, 0, 3, 3);
  const f = fakeCtx();
  drawTable(f.ctx, tableOf(deck, id).tableInfo, (n) => n / 9525);
  assert.equal(f.calls.fillRect, 9);
});
