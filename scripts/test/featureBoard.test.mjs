// 팀 탭 날짜 칸반의 기능 카드 묶기와 날짜 칸.  node --test scripts/test/*.test.mjs   (pnpm test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { columns, features, since } from "../../src/lib/featureBoard.ts";

const at = (m, d, h = 12, y = 2026) => new Date(y, m - 1, d, h).getTime();
const card = (id, title, when, stage = "done", followOf = null) => ({ id, title, createdAt: when, updatedAt: when, stage, followOf });
const NOW = at(11, 30, 18);
const group = (cards) => {
  const byId = new Map(cards.map((t) => [t.id, t]));
  const rootOf = (t) => (t.followOf && byId.has(t.followOf) ? rootOf(byId.get(t.followOf)) : t);
  return features(cards, rootOf);
};

test("이어서 한 카드는 첫 카드 제목의 기능 카드 한 장", () => {
  const [f, ...others] = group([card("T-1", "슬랙 연결", at(11, 27)), card("T-2", "문구 고치기", at(11, 29), "done", "T-1"), card("T-3", "한 번 더", at(11, 30), "done", "T-2")]);
  assert.equal(others.length, 0);
  assert.equal(f.title, "슬랙 연결");
  assert.deepEqual(f.cards.map((t) => t.id), ["T-1", "T-2", "T-3"]);
  assert.equal(since(f), "11/27부터 이어짐");
  assert.deepEqual(columns([f], NOW).map((c) => c.label), ["오늘"]);
});

test("제목이 같은 카드는 한 장, 다르면 따로. 하루 안의 일에는 이어짐 표시가 없다", () => {
  const list = group([card("T-1", "보고 묶기", at(11, 30, 9)), card("T-2", "보고  묶기 ", at(11, 30, 10)), card("T-3", "탭 정리", at(11, 30, 11))]);
  assert.deepEqual(list.map((f) => f.cards.length), [1, 2]);
  assert.equal(since(list[1]), null);
});

test("날짜 칸은 최신이 앞: 오늘, 어제, 날짜", () => {
  const list = group([card("T-1", "가", at(11, 27)), card("T-2", "나", at(11, 29, 23)), card("T-3", "다", at(11, 30, 0)), card("T-4", "라", at(12, 31, 12, 2025))]);
  assert.deepEqual(columns(list, NOW).map((c) => [c.label, c.features.length]), [["오늘", 1], ["어제", 1], ["11월 27일", 1], ["2025년 12월 31일", 1]]);
});

test("진행 중·적용 대기가 있거나 마지막이 실패면 '지금', 실패 뒤에 다시 해서 끝냈으면 끝난 일", () => {
  const now = (...cards) => group(cards)[0].now;
  assert.equal(now(card("T-1", "가", at(11, 29)), card("T-2", "나", at(11, 30), "running", "T-1")), true);
  assert.equal(now(card("T-1", "가", at(11, 29), "review")), true);
  assert.equal(now(card("T-1", "가", at(11, 29), "failed")), true);
  assert.equal(now(card("T-1", "가", at(11, 29), "failed"), card("T-2", "나", at(11, 30), "done", "T-1")), false);
});
