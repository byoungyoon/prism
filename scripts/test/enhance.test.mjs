// 고양이 강화 (src/lib/enhance.ts): 칭호 21개가 모두 다르고, 단계별 장식 구성이 모두 다른지 확인한다.
// 실행: npm test (node --test scripts/test/*.test.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENHANCE_MAX, ENHANCE_TITLES, ENHANCE_DECOR, decorAt, enhanceTitle, clampEnhance } from "../../src/lib/enhance.ts";
import { setEnhanceLevels, enhanceLevelOf } from "../../src/components/critters/pixel/coats.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("강화는 +0 ~ +20, 칭호는 21개이고 모두 다르다", () => {
  assert.equal(ENHANCE_MAX, 20);
  assert.equal(ENHANCE_TITLES.length, 21);
  for (const t of ENHANCE_TITLES) assert.ok(t.trim().length > 0, "빈 칭호");
  assert.equal(new Set(ENHANCE_TITLES).size, 21, "같은 칭호가 있어요");
});

test("정해진 칭호가 정해진 단계에 붙는다", () => {
  assert.equal(enhanceTitle(0), "길거리의 방랑묘");
  assert.equal(enhanceTitle(5), "새벽의 수호묘");
  assert.equal(enhanceTitle(10), "심연을 걷는 자");
  assert.equal(enhanceTitle(15), "천공의 군주");
  assert.equal(enhanceTitle(20), "전설의 묘신");
});

test("범위 밖 단계는 가장 가까운 단계로 맞춘다", () => {
  assert.equal(clampEnhance(-3), 0);
  assert.equal(clampEnhance(99), 20);
  assert.equal(clampEnhance(NaN), 0);
  assert.equal(enhanceTitle(25), "전설의 묘신");
});

test("+0은 장식이 없고, 단계마다 장식 구성이 모두 다르다", () => {
  assert.equal(ENHANCE_DECOR.length, 21);
  assert.deepEqual(decorAt(0), []);
  for (let n = 1; n <= 20; n++) assert.ok(ENHANCE_DECOR[n].length > 0, `+${n}에 새 장식이 없어요`);
  const sets = Array.from({ length: 21 }, (_, n) => JSON.stringify(decorAt(n)));
  assert.equal(new Set(sets).size, 21, "장식 구성이 같은 단계가 있어요");
});

test("장식은 누적된다 (앞 단계 장식이 뒤 단계에도 남는다)", () => {
  for (let n = 1; n <= 20; n++) {
    const prev = decorAt(n - 1);
    const now = decorAt(n);
    assert.ok(prev.every((id) => now.includes(id)), `+${n}에서 앞 장식이 빠졌어요`);
  }
});

test("장식 목록의 모든 종류는 그리는 법(pixel/decor.ts)이 있다", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/components/critters/pixel/decor.ts"), "utf8");
  for (const id of new Set(ENHANCE_DECOR.flat())) {
    const key = /^[a-z]+$/.test(id) ? id : `"${id}"`;
    assert.ok(src.includes(`\n  ${key}: {`), `decor.ts에 "${id}" 그리는 법이 없어요`);
  }
});

test("털색별 강화 단계 (setEnhanceLevels / enhanceLevelOf)", () => {
  setEnhanceLevels({ ginger: 7, grey: 99 });
  assert.equal(enhanceLevelOf("ginger"), 7);
  assert.equal(enhanceLevelOf("grey"), 20);
  assert.equal(enhanceLevelOf("white"), 0);
  setEnhanceLevels({});
  assert.equal(enhanceLevelOf("ginger"), 0);
});
