// 팀 탭 '한 일' 흐름도의 날짜 묶음과 이어서 한 카드 잇기.  node --test scripts/test/*.test.mjs   (pnpm test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { timeline } from "../../src/lib/timeline.ts";

const at = (m, d, h = 12, y = 2026) => new Date(y, m - 1, d, h).getTime();
const card = (id, title, when, followOf = null) => ({ id, title, createdAt: when, updatedAt: when, followOf });
const NOW = at(11, 30, 18);

test("날짜는 새것부터, 오늘·어제·날짜 이름으로 묶는다", () => {
  const days = timeline([card("T-1", "가", at(11, 27)), card("T-2", "나", at(11, 29, 23)), card("T-3", "다", at(11, 30, 0)), card("T-4", "라", at(12, 31, 12, 2025))], NOW);
  assert.deepEqual(days.map((d) => d.label), ["오늘", "어제", "11월 27일", "2025년 12월 31일"]);
  assert.deepEqual(days.map((d) => d.recent), [true, true, false, false]);
});

test("오늘·어제 일이 없어도 맨 위 날짜는 펼쳐 둔다", () => {
  const days = timeline([card("T-1", "가", at(11, 20)), card("T-2", "나", at(11, 25))], NOW);
  assert.deepEqual(days.map((d) => d.recent), [true, false]);
});

test("같은 날 이어서 한 카드는 한 줄기, 다른 날에서 이어진 것은 새 줄기", () => {
  const [today, old] = timeline(
    [card("T-1", "슬랙 연결", at(11, 27)), card("T-2", "문구 고치기", at(11, 30, 9), "T-1"), card("T-3", "한 번 더", at(11, 30, 10), "T-2"), card("T-4", "보고 묶기", at(11, 30, 11))],
    NOW,
  );
  assert.deepEqual(today.chains.map((c) => [c.head.id, c.rest.map((t) => t.id)]), [["T-4", []], ["T-2", ["T-3"]]]);
  assert.deepEqual(old.chains.map((c) => c.head.id), ["T-1"]);
});

test("이날 요약은 카드 제목을 이어 붙인다", () => {
  const one = timeline([card("T-1", "슬랙 연결", at(11, 30, 9))], NOW);
  assert.equal(one[0].summary, "이날: 슬랙 연결 1건");
  const three = timeline([card("T-1", "슬랙 연결", at(11, 30, 9)), card("T-2", "보고 묶기", at(11, 30, 10)), card("T-3", "아주 긴 제목을 가진 카드는 짧게 줄여서 보여 준다", at(11, 30, 11))], NOW);
  assert.equal(three[0].summary, "이날: 슬랙 연결, 보고 묶기 등 3건");
});
