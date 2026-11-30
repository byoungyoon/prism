// 팀 탭 날짜 칸반의 기능 카드 묶기와 날짜 칸.  node --test scripts/test/*.test.mjs   (pnpm test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { byUrgency, columns, doneLine, featureLine, features, leading, shortEnding, since, stateOf, steps } from "../../src/lib/featureBoard.ts";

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

const told = (summary, title = "알림 설정 화면") => doneLine({ title, summary });

test("한 줄 요약은 상투적인 문장을 빼고 바뀐 것만 짧게", () => {
  assert.equal(told("작업을 마쳤어요. 알림 설정 화면을 새로 만들었고, 글씨를 키웠어요. 결과를 확인해 주세요."), "알림 설정 화면을 새로 만들고, 글씨를 키움");
  assert.equal(told("## 요약\n- **버튼 색**을 고쳤습니다.\n- 테스트 68개 통과했어요."), "버튼 색을 고침");
  assert.equal(told("알림 설정 화면 작업을 마쳤어요. 화면에서 확인할 수 있어요."), "알림 설정 화면");
  assert.equal(told(null), "알림 설정 화면");
});

test("끝맺음 줄이기. 지난 일이 아니면 그대로", () => {
  const pairs = [["만들었어요", "만듦"], ["넣었습니다", "넣음"], ["고쳤어요", "고침"], ["추가했어요", "추가함"], ["눌렀어요", "누름"], ["바꿨어요", "바꿈"], ["할 수 있어요", "할 수 있음"], ["하겠어요", "하겠어요"]];
  for (const [from, to] of pairs) assert.equal(shortEnding(from), to);
});

test("흐름도는 바뀐 순서, 안 끝난 단계는 제목과 상태. 막힘·실패만 색", () => {
  const agents = [{ id: "w1", status: "block" }];
  const a = { ...card("T-1", "알림 설정 화면", at(11, 27)), summary: "알림 설정 화면을 만들었어요." };
  const b = { ...card("T-2", "알림 화면 고치기", at(11, 30), "running", "T-1"), assignee: "w1" };
  const [f] = group([a, b]);
  assert.deepEqual(steps(f, agents), [
    { id: "T-1", at: at(11, 27), text: "알림 설정 화면을 만듦" },
    { id: "T-2", at: at(11, 30), text: "알림 화면 고치기", state: { word: "막힘", problem: true } },
  ]);
  assert.equal(featureLine(f), "알림 설정 화면을 만듦");
  assert.deepEqual(stateOf({ stage: "running", assignee: null }, agents), { word: "하는 중", problem: false });
  assert.deepEqual(stateOf({ stage: "review", assignee: null }, agents), { word: "확인 기다림", problem: false });
});

test("'지금' 칸은 급한 순서: 실패, 하는 중, 확인 기다림", () => {
  const list = group([card("T-1", "가", at(11, 30, 11), "review"), card("T-2", "나", at(11, 30, 10), "running"), card("T-3", "다", at(11, 30, 9), "failed")]);
  assert.deepEqual(byUrgency(list, []).map((f) => f.title), ["다", "나", "가"]);
  assert.equal(leading(group([card("T-1", "가", at(11, 29), "review"), card("T-2", "나", at(11, 30), "running", "T-1")])[0], []).id, "T-2");
});
