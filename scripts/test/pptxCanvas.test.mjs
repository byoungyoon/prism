// PPTX 캔버스의 좌표·스냅·크기 조절 계산.  node --test scripts/test/*.test.mjs   (pnpm test)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boardToScreen,
  centerView,
  fitView,
  handlePoint,
  hitTop,
  layoutFrames,
  mapInto,
  placeOf,
  zoneAt,
  marqueeIds,
  resizeBox,
  screenToBoard,
  snapMove,
  zoomAt,
} from "../../src/engines/pptx/canvasMath.ts";

const W = 12192000;
const H = 6858000;
const box = (x, y, w, h, id = 0) => ({ id, x, y, w, h, kind: "shape" });
const slide = (shapes) => ({ width: W, height: H, shapes });

test("슬라이드 프레임은 세로로 간격을 두고 쌓인다", () => {
  const f = layoutFrames([{ width: W, height: H }, { width: W, height: H }]);
  assert.equal(f[0].y, 0);
  // the slide's work area below, the gap, the next slide's work area above
  assert.equal(f[1].y, H + H * 0.5 + 120 * 9525 + H * 0.5);
  assert.equal(f[1].x, 0);
  assert.equal(f[1].index, 1);
});

test("화면 ↔ 보드 좌표는 되돌릴 수 있다 (1 px = 9525 EMU, 100%)", () => {
  const v = { panX: 100, panY: 50, zoom: 2 };
  const p = boardToScreen(v, 9525 * 10, 9525 * 4);
  assert.deepEqual(p, { x: 100 + 20, y: 50 + 8 });
  const b = screenToBoard(v, p.x, p.y);
  assert.ok(Math.abs(b.x - 9525 * 10) < 1e-6 && Math.abs(b.y - 9525 * 4) < 1e-6);
});

test("확대·축소는 커서 아래 점을 그대로 둔다", () => {
  const v = { panX: 30, panY: -20, zoom: 1 };
  const before = screenToBoard(v, 200, 150);
  const v2 = zoomAt(v, 200, 150, 2.5);
  const after = screenToBoard(v2, 200, 150);
  assert.ok(Math.abs(before.x - after.x) < 1e-6 && Math.abs(before.y - after.y) < 1e-6);
  assert.equal(v2.zoom, 2.5);
});

test("확대율은 범위 안에서만 바뀐다", () => {
  assert.equal(zoomAt({ panX: 0, panY: 0, zoom: 1 }, 0, 0, 1000).zoom, 8);
  assert.equal(zoomAt({ panX: 0, panY: 0, zoom: 1 }, 0, 0, 0.0001).zoom, 0.05);
});

test("맞춤 보기는 모든 프레임을 가운데 두고 화면 안에 넣는다", () => {
  const frames = layoutFrames([{ width: W, height: H }, { width: W, height: H }]);
  const v = fitView(frames, 1200, 800);
  const top = boardToScreen(v, 0, 0);
  const bottom = boardToScreen(v, 0, frames[1].y + H);
  assert.ok(top.y >= 0 && bottom.y <= 800);
  assert.ok(Math.abs((top.y + bottom.y) / 2 - 400) < 1);
});

test("한 프레임을 가운데로 옮겨도 확대율은 그대로다", () => {
  const v = centerView({ panX: 0, panY: 0, zoom: 0.5 }, { x: 0, y: H, w: W, h: H }, 800, 600);
  assert.equal(v.zoom, 0.5);
  const c = boardToScreen(v, W / 2, H + H / 2);
  assert.ok(Math.abs(c.x - 400) < 1 && Math.abs(c.y - 300) < 1);
});

test("크기 조절: 오른쪽·아래 손잡이는 넓이·높이만 바꾼다", () => {
  // EMU: a 1 px (9525) floor applies, so the fixtures are in real-size units
  const b = box(100000, 200000, 300000, 400000);
  assert.deepEqual(resizeBox(b, "se", 50000, 20000), { x: 100000, y: 200000, w: 350000, h: 420000 });
});

test("크기 조절: 왼쪽·위 손잡이는 시작점을 옮기고 반대쪽 모서리는 그대로 둔다", () => {
  const b = box(100000, 200000, 300000, 400000);
  assert.deepEqual(resizeBox(b, "nw", 30000, -10000), { x: 130000, y: 190000, w: 270000, h: 410000 });
});

test("크기 조절: 너무 작아지면 최소 크기에서 멈춘다", () => {
  const r = resizeBox(box(100000, 200000, 300000, 400000), "w", 10000000, 0);
  assert.equal(r.w, 9525);
  assert.equal(r.x, 100000 + 300000 - 9525);
});

test("크기 조절: shift(비율 유지) 모서리는 가로·세로 비율을 지킨다", () => {
  const r = resizeBox(box(0, 0, 400000, 200000), "se", 100000, 10000, true);
  assert.equal(r.w, 500000);
  assert.equal(r.h, 250000);
  assert.equal(r.x, 0);
  assert.equal(r.y, 0);
});

test("손잡이 위치: 모서리와 변 가운데", () => {
  const b = box(10, 20, 100, 50);
  assert.deepEqual(handlePoint(b, "nw"), { x: 10, y: 20 });
  assert.deepEqual(handlePoint(b, "s"), { x: 60, y: 70 });
  assert.deepEqual(handlePoint(b, "e"), { x: 110, y: 45 });
});

test("그룹 크기가 바뀌면 안의 요소도 같은 비율로 따라간다", () => {
  const from = box(0, 0, 100, 100);
  const to = box(0, 0, 200, 50);
  assert.deepEqual(mapInto(from, to, box(10, 20, 30, 40)), { x: 20, y: 10, w: 60, h: 20 });
});

test("스냅: 가까운 가운데선·가장자리에 붙고 안내선을 돌려준다", () => {
  const slideSize = { width: 1000, height: 800 };
  // 가로 가운데(500)에서 3만큼 떨어진 상자
  const s = snapMove({ x: 297, y: 100, w: 200, h: 50 }, [], slideSize, 6);
  assert.equal(s.dx, 3);
  assert.equal(s.dy, 0);
  assert.deepEqual(s.guides, [{ axis: "x", at: 500 }]);
});

test("스냅: 다른 요소의 가장자리에도 붙는다", () => {
  const s = snapMove({ x: 412, y: 300, w: 50, h: 50 }, [box(400, 0, 100, 100)], { width: 1000, height: 800 }, 20);
  assert.equal(s.dx, -12);
  assert.ok(s.guides.some((g) => g.axis === "x" && g.at === 400));
});

test("스냅: 허용 범위 밖이면 붙지 않는다", () => {
  const s = snapMove({ x: 100, y: 100, w: 50, h: 50 }, [], { width: 1000, height: 800 }, 6);
  assert.deepEqual(s, { dx: 0, dy: 0, guides: [] });
});

test("가장 위에 있는 요소가 눌린다", () => {
  const sl = { ...slide([box(0, 0, 100, 100, 1), box(50, 50, 100, 100, 2)]) };
  assert.equal(hitTop(sl, 60, 60)?.id, 2);
  assert.equal(hitTop(sl, 10, 10)?.id, 1);
  assert.equal(hitTop(sl, 500, 500), null);
});

test("영역 선택은 걸치기만 해도 고른다", () => {
  const shapes = [box(0, 0, 100, 100, 1), box(200, 200, 100, 100, 2), box(400, 400, 10, 10, 3)];
  assert.deepEqual(marqueeIds(shapes, { x: 90, y: 90, w: 150, h: 150 }), [1, 2]);
  assert.deepEqual(marqueeIds(shapes, { x: 500, y: 0, w: 10, h: 10 }), []);
});

test("작업대: 슬라이드 둘레 절반 크기까지 그 슬라이드 자리로 잡힌다", () => {
  const frames = layoutFrames([{ width: W, height: H }, { width: W, height: H }]);
  assert.equal(zoneAt(frames, -W * 0.4, H / 2)?.index, 0);
  assert.equal(zoneAt(frames, W * 1.4, -H * 0.4)?.index, 0);
  assert.equal(zoneAt(frames, W / 2, frames[1].y - H * 0.4)?.index, 1);
  assert.equal(zoneAt(frames, -W * 0.6, H / 2), undefined);
});

test("작업대: 슬라이드 안·걸침·밖을 가른다", () => {
  const s = { width: W, height: H };
  assert.equal(placeOf(box(0, 0, W, H), s), "in");
  assert.equal(placeOf(box(-100, 0, 1000, 1000), s), "edge");
  assert.equal(placeOf(box(W, 0, 1000, 1000), s), "out");
  assert.equal(placeOf(box(-2000, -2000, 1000, 1000), s), "out");
});
