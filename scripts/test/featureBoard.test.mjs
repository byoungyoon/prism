// 팀 탭 날짜 칸반의 기능 카드 묶기와 날짜 칸.  node --test scripts/test/*.test.mjs   (pnpm test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { byUrgency, columns, doneLine, eta, featureLine, features, leading, leftWords, shortEnding, since, stateOf, steps, typicalTime } from "../../src/lib/featureBoard.ts";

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

// ── 진행률과 남은 시간 ──
const M = 60_000;
const T0 = at(11, 30, 9);
const run = (extra = {}) => ({ id: "T-9", title: "일", role: "worker", stage: "running", createdAt: T0, updatedAt: T0, startedAt: T0, ...extra });
const past = (id, minutes, stage = "done", role = "worker") => ({ id, role, stage, createdAt: T0 - 999 * M, startedAt: T0 - 500 * M, reportedAt: T0 - 500 * M + minutes * M });

test("팀원이 알린 퍼센트와 걸린 시간으로 남은 시간을 잰다", () => {
  // 6분에 60%라고 알림 → 전체 10분, 지금 7분째 → 약 3분 남음
  const e = eta(run({ progress: { percent: 60, note: "테스트 중", at: T0 + 6 * M } }), [], T0 + 7 * M);
  assert.deepEqual(e, { percent: 60, label: "60%", left: "약 3분 남음", note: "테스트 중", guess: false });
  // 100%는 팀원이 알렸을 때만
  assert.equal(eta(run({ progress: { percent: 100, note: null, at: T0 + M } }), [], T0 + 2 * M).label, "100%");
});

test("알린 게 없으면 지난 카드들이 보통 걸린 시간으로 짐작하고, 95%를 넘지 않는다", () => {
  const history = [past("T-1", 10), past("T-2", 12), past("T-3", 8), past("T-4", 90, "failed"), past("T-5", 0.1)];
  assert.equal(typicalTime({ role: "worker" }, history), 10 * M);
  const e = eta(run(), history, T0 + 4 * M);
  assert.deepEqual(e, { percent: 40, label: "약 40%", left: "약 6분 남음", note: null, guess: true });
  const late = eta(run(), history, T0 + 60 * M);
  assert.equal(late.percent, 95);
  assert.equal(late.left, "예상보다 길어지는 중");
  // 같은 역할이 3장 넘으면 그것만, 아니면 전부
  assert.equal(typicalTime({ role: "mgr" }, [...history, past("M-1", 40, "done", "mgr")]), 11 * M); // 8·10·12·40의 가운데
});

test("20%를 알리고 오래 지나면 막대는 천천히 오르고, '거의 다 됐어요'라고 하지 않는다", () => {
  const t = run({ progress: { percent: 20, note: null, at: T0 + 2 * M } }); // 전체 10분으로 어림
  assert.deepEqual(eta(t, [], T0 + 5 * M), { percent: 20, label: "20%", left: "약 5분 남음", note: null, guess: false });
  let before = 20;
  for (const m of [10, 11, 15, 20, 40, 120, 6000]) {
    const e = eta(t, [], T0 + m * M);
    assert.equal(e.left, "예상보다 길어지는 중");
    assert.ok(e.percent >= before && e.percent <= 95, `${m}분: ${e.percent}`);
    assert.equal(e.guess, e.percent > 20);
    assert.equal(e.label, e.guess ? `약 ${e.percent}%` : "20%");
    before = e.percent;
  }
  assert.equal(eta(t, [], T0 + 20 * M).percent, 58);
  assert.equal(before, 95);
  // 시작하자마자 알려도 막대가 확 뛰지 않는다
  const quick = run({ progress: { percent: 20, note: null, at: T0 } });
  assert.equal(eta(quick, [], T0 + 2 * M).percent, 20);
  // 지난 카드들이 보통 더 오래 걸렸으면 그만큼 천천히
  assert.equal(eta(t, [past("T-1", 60)], T0 + 30 * M).percent, 20);
  // 95%보다 크게 알린 값은 그대로
  const high = eta(run({ progress: { percent: 98, note: null, at: T0 + M } }), [], T0 + 60 * M);
  assert.deepEqual([high.percent, high.guess], [98, false]);
  // 0%만 알린 채 오래 지나도 막대가 오른다
  const zero = eta(run({ progress: { percent: 0, note: null, at: T0 } }), [past("T-1", 10)], T0 + 20 * M);
  assert.deepEqual([zero.percent, zero.label, zero.left, zero.guess], [48, "약 48%", "예상보다 길어지는 중", true]);
});

test("막대가 한참 남았으면 '곧 끝나요'라고 하지 않는다", () => {
  const t = run({ progress: { percent: 20, note: null, at: T0 + 20_000 } });
  assert.equal(eta(t, [], T0 + 30_000).left, "예상 중");
});

test("근거가 없으면 '예상 중', 진행 중이 아니면 아무것도", () => {
  assert.deepEqual(eta(run(), [], T0 + 3 * M), { percent: null, label: null, left: "예상 중", note: null, guess: true });
  assert.equal(eta(run({ stage: "review" }), [], T0), null);
  // 시작 시각이 없던 예전 카드는 만든 시각부터
  assert.equal(eta(run({ startedAt: undefined, progress: { percent: 50, note: null, at: T0 + 10 * M } }), [], T0 + 10 * M).left, "약 10분 남음");
});

test("남은 시간 말투", () => {
  assert.equal(leftWords(30_000), "곧 끝나요");
  assert.equal(leftWords(5 * M), "약 5분 남음");
  assert.equal(leftWords(62 * M), "약 1시간 남음");
  assert.equal(leftWords(80 * M), "약 1시간 20분 남음");
  assert.equal(leftWords(118 * M), "약 2시간 남음");
});
