// 고양이 강화(+0~+20): 칭호·장식·확률 한 줄이 규칙대로인지, 화면 시연용 강화표가 Rust 표와 같은지 확인한다.
// 실행: npm test (node --test scripts/test/*.test.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENHANCE_MAX, ENHANCE_TITLES, clampEnhance, decorAt, lookAt, oddsLine, outcomeLine } from "../../src/lib/enhance.ts";
import { ENHANCE_INFO } from "../shot/scenarios.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("칭호는 +0 동네 고양이부터 +20 전설의 고양이신까지 21개, 모두 다르다", () => {
  assert.equal(ENHANCE_MAX, 20);
  assert.equal(ENHANCE_TITLES.length, 21);
  assert.equal(ENHANCE_TITLES[0], "동네 고양이");
  assert.equal(ENHANCE_TITLES[20], "전설의 고양이신");
  assert.equal(new Set(ENHANCE_TITLES).size, 21);
});

test("장식은 4단계마다 하나씩 늘고 줄지 않는다", () => {
  assert.deepEqual(decorAt(0), []);
  assert.deepEqual(decorAt(1), ["ribbon"]);
  assert.deepEqual(decorAt(4), ["ribbon"]);
  assert.deepEqual(decorAt(5), ["ribbon", "cape"]);
  assert.deepEqual(decorAt(9), ["ribbon", "cape", "crown"]);
  assert.deepEqual(decorAt(13), ["ribbon", "cape", "crown", "wings"]);
  assert.deepEqual(decorAt(17), ["ribbon", "cape", "crown", "wings", "halo"]);
  assert.deepEqual(decorAt(99), decorAt(20));
  for (let lv = 1; lv <= 20; lv++) assert.ok(decorAt(lv).length >= decorAt(lv - 1).length);
});

test("+1~+20 모습이 단계마다 모두 다르다 (사이 단계는 색·반짝이로 구분)", () => {
  const looks = new Set();
  for (let lv = 0; lv <= 20; lv++) looks.add(JSON.stringify(lookAt(lv)));
  assert.equal(looks.size, 21);
});

test("예전 저장값(+0~+5)은 그대로 읽히고, 범위 밖 값은 맞춰진다", () => {
  for (let lv = 0; lv <= 5; lv++) assert.equal(clampEnhance(lv), lv);
  assert.equal(clampEnhance(-3), 0);
  assert.equal(clampEnhance(25), 20);
  assert.equal(clampEnhance(Number.NaN), 0);
});

test("확률 한 줄과 결과 한 줄", () => {
  assert.equal(oddsLine({ price: 80, success: 60, keep: 30, drop: 10, reset: 0 }), "성공 60% · 유지 30% · 하락 10% · 초기화 0% · 80츄르");
  assert.equal(outcomeLine("success", 7), "성공! +7");
  assert.equal(outcomeLine("drop", 6), "하락… +6");
  assert.equal(outcomeLine("reset", 0), "초기화… +0");
  assert.equal(outcomeLine("keep", 6), "유지… +6");
});

test("시연용 강화표가 Rust ENHANCE_STEPS와 같다", () => {
  const src = fs.readFileSync(path.join(ROOT, "src-tauri/src/projects.rs"), "utf8");
  const block = src.match(/pub const ENHANCE_STEPS[^=]*= \[([\s\S]*?)\];/)[1];
  const rows = [...block.matchAll(/\((\d+), (\d+), (\d+), (\d+)\)/g)].map((m) => m.slice(1).map(Number));
  assert.equal(rows.length, 20);
  assert.equal(ENHANCE_INFO.maxLevel, 20);
  assert.deepEqual(
    ENHANCE_INFO.steps.map((s) => [s.price, s.success, s.drop, s.reset]),
    rows,
  );
  for (const s of ENHANCE_INFO.steps) assert.equal(s.success + s.keep + s.drop + s.reset, 100);
});
