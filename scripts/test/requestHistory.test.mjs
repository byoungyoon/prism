// 팀 탭의 '내가 시킨 일' 히스토리 (src/lib/requestHistory.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockOf, byDay, isStale, requests, split, statusOf, whenLabel } from "../../src/lib/requestHistory.ts";

const H = 3_600_000;
const NOW = new Date(2026, 11, 8, 15, 0).getTime();
let id = 0;
const msg = (kind, text, at, taskIds = [], extra = {}) => ({ id: ++id, kind, text, taskIds, at, escalation: null, permission: null, ...extra });
const task = (tid, title, stage, at, extra = {}) => ({
  id: tid, title, goal: "", files: [], doneWhen: [], requestedBy: "lead", assignee: null, role: "worker", model: null,
  stage, summary: null, branch: null, base: null, createdAt: at, updatedAt: at, followOf: null, ...extra,
});
const agents = [
  { id: "lead", role: "lead", taskId: null, status: "wait" },
  { id: "m1", role: "mgr", taskId: "T-1", status: "work" },
];

test("요청 하나가 한 줄: 나눠 맡긴 카드까지 묶이고, 보고 요약이 합쳐진다", () => {
  const chat = [
    msg("me", "가격표 새로 꾸며줘", NOW - 3 * H),
    msg("lead", "T-1 맡겼어요", NOW - 3 * H, ["T-1"]),
    msg("report", "표 디자인을 새로 바꿨어요.", NOW - 2 * H, ["T-2"]),
    msg("report", "요금 데이터를 정리했어요. 확인해 주세요.", NOW - H, ["T-3"]),
    msg("me", "로고 키워줘", NOW - 30 * 60_000),
    msg("lead", "T-4 맡겼어요", NOW - 30 * 60_000, ["T-4"]),
  ];
  const tasks = [
    task("T-1", "가격표 개편", "done", NOW - 3 * H, { role: "mgr" }),
    task("T-2", "표 만들기", "done", NOW - 2.5 * H, { requestedBy: "m1" }),
    task("T-3", "요금 데이터", "review", NOW - 2.5 * H, { requestedBy: "m1" }),
    task("T-4", "로고", "running", NOW - 30 * 60_000),
  ];
  const list = requests(chat, tasks, agents);
  assert.deepEqual(list.map((r) => r.said), ["로고 키워줘", "가격표 새로 꾸며줘"]);
  assert.equal(list[0].status, "run");
  assert.deepEqual(list[1].cards.map((t) => t.id), ["T-1", "T-2", "T-3"]);
  assert.equal(list[1].status, "need"); // 적용 기다리는 카드가 있다
  assert.equal(list[1].summary, "요금 데이터를 정리함"); // 조각을 이어 붙이지 않고 가장 새 한 문장
});

test("보고 묶음(batch)도 요약에 들어가고, 다 끝나면 적용됨", () => {
  const chat = [msg("me", "소개서 만들어줘", NOW - H), msg("lead", "T-7 T-8", NOW - H, ["T-7", "T-8"]), msg("report", "소개서 두 장을 만들었어요.", NOW, ["T-7"], { batch: ["T-7", "T-8"] })];
  const tasks = [task("T-7", "1장", "done", NOW - H), task("T-8", "2장", "done", NOW - H)];
  const [r] = requests(chat, tasks, agents);
  assert.equal(r.status, "done");
  assert.equal(r.summary, "소개서 두 장을 만듦");
});

test("채팅에서 요청을 못 찾는 옛 카드는 기능 단위로 아래에", () => {
  const tasks = [task("T-1", "옛 일", "done", NOW - 50 * H, { summary: "버튼 색을 바꿨어요." })];
  const [r] = requests([], tasks, agents);
  assert.equal(r.old, true);
  assert.equal(r.said, "옛 일");
  assert.equal(r.summary, "버튼 색을 바꿈");
});

test("방금 시킨 말은 총괄이 붙잡고 있으면 진행 중으로 먼저 보인다", () => {
  const chat = [msg("me", "이것 좀 해줘", NOW)];
  assert.equal(requests(chat, [], agents).length, 0);
  const busy = [{ id: "lead", role: "lead", taskId: null, status: "work" }];
  const [r] = requests(chat, [], busy);
  assert.equal(r.status, "run");
  assert.equal(r.cards.length, 0);
});

test("상태: 실패·막힘은 확인 필요", () => {
  assert.equal(statusOf([task("T-1", "a", "failed", NOW)], agents), "need");
  assert.equal(statusOf([task("T-1", "a", "running", NOW, { assignee: "m1" })], [{ id: "m1", role: "mgr", taskId: "T-1", status: "block" }]), "need");
});

test("날짜 구분: 오늘 · 어제 · 날짜", () => {
  const r = (at) => ({ at });
  const days = byDay([r(NOW), r(NOW - H), r(NOW - 24 * H), r(new Date(2026, 10, 3).getTime())], NOW);
  assert.deepEqual(days.map((d) => [d.label, d.items.length]), [["오늘", 2], ["어제", 1], ["11월 3일", 1]]);
});

test("막힘: 답해야 할 질문이 이유고, 답하기 행동", () => {
  const chat = [msg("escalation", "GitLab 레지스트리를 켜도 될까요?", NOW, [], { escalation: { agentId: "m1", taskId: "T-574", path: ["m1"], options: ["예"], answer: null } })];
  const tasks = [task("T-574", "GitLab 레지스트리 켜기", "running", NOW, { assignee: "m1" })];
  const b = blockOf(tasks, chat, [{ id: "m1", name: "m1", role: "mgr", taskId: "T-574", status: "block", stuck: null }]);
  assert.equal(b.task.id, "T-574");
  assert.equal(b.ask, true);
  assert.equal(b.reason, "GitLab 레지스트리를 켜도 될까요?");
  assert.equal(b.stuckId, null);
});

test("막힘: 멈춘 팀원이면 이유는 고장 알림, 다시 시작 대상", () => {
  const tasks = [task("T-9", "배포 이미지", "running", NOW, { assignee: "w1" })];
  const b = blockOf(tasks, [], [{ id: "w1", name: "W1", role: "worker", taskId: "T-9", status: "block", stuck: "명령이 30분째 멈춰 있어요" }]);
  assert.equal(b.ask, false);
  assert.equal(b.reason, "명령이 30분째 멈춰 있어요");
  assert.equal(b.stuckId, "w1");
});

test("막힘: 사용량 한도 대기는 다시 시작 대상이 아니다", () => {
  const tasks = [task("T-9", "배포", "running", NOW, { assignee: "w1" })];
  const b = blockOf(tasks, [], [{ id: "w1", role: "worker", taskId: "T-9", status: "block", stuck: "한도", limitWait: true }]);
  assert.equal(b.stuckId, null);
});

test("진행 중과 적용됨을 나누고, 진행 중은 확인 필요가 맨 위", () => {
  const chat = [msg("me", "가", NOW - 3 * H), msg("me", "나", NOW - 2 * H), msg("me", "다", NOW - H)];
  const tasks = [
    task("T-1", "가", "done", NOW - 3 * H),
    task("T-2", "나", "failed", Date.now() - 2 * H), // 실패는 3일 안의 것만 나를 기다려요 (requests 는 실제 시각 기준)
    task("T-3", "다", "running", NOW - H, { assignee: "m1" }),
  ];
  const { waiting, live, done } = split(requests(chat, tasks, agents));
  assert.deepEqual(waiting.map((r) => r.said), ["나"]); // 실패한 일은 나를 기다려요
  assert.deepEqual(live.map((r) => r.said), ["다"]);
  assert.deepEqual(done.map((r) => r.said), ["가"]);
  assert.equal(waiting[0].waiting.kind, "result");
  assert.equal(waiting[0].block.task.id, "T-2");
});

test("나를 기다려요: 답해야 할 질문은 답하기, 검토 중인 카드는 적용하기", () => {
  const chat = [msg("me", "배너 만들어줘", NOW - H), msg("lead", "T-5 맡겼어요", NOW - H, ["T-5"]), msg("escalation", "색을 고를까요?", NOW, [], { escalation: { agentId: "m1", taskId: "T-5", path: ["m1"], options: ["파랑"], answer: null } })];
  const tasks = [task("T-5", "배너 만들기", "running", NOW - H, { assignee: "m1" })];
  const stuck = [{ id: "lead", role: "lead", taskId: null, status: "wait" }, { id: "m1", role: "mgr", taskId: "T-5", status: "block" }];
  const [r] = requests(chat, tasks, stuck);
  assert.equal(r.title, "배너 만들기");
  assert.equal(r.waiting.kind, "answer");
  assert.equal(r.waiting.task.id, "T-5");
  const review = requests([msg("me", "표 고쳐줘", NOW - H)], [task("T-6", "표", "review", NOW - H)], agents)[0];
  assert.equal(review.waiting.kind, "apply");
});

test("멈춘 일: 소식이 20분 넘게 없으면 멈춘 것 같아요", () => {
  const chat = [msg("me", "로고 키워줘", NOW - 2 * H), msg("lead", "T-4 맡겼어요", NOW - 2 * H, ["T-4"])];
  const tasks = [task("T-4", "로고", "running", NOW - 2 * H, { assignee: "m1" })];
  const [r] = requests(chat, tasks, agents);
  assert.equal(isStale(r, NOW), true);
  assert.equal(isStale(r, NOW - 2 * H + 60_000), false);
});

test("실제 날짜: 오늘 · 어제 · 날짜", () => {
  assert.equal(whenLabel(NOW, NOW), "오늘 15:00");
  assert.equal(whenLabel(NOW - 24 * H, NOW), "어제 15:00");
  assert.equal(whenLabel(new Date(2026, 11, 9, 14, 55).getTime(), NOW), "12/9");
});

test("오래 묵은 실패(3일 넘음)는 나를 기다려요에 남지 않고 끝남으로 간다", () => {
  const chat = [msg("me", "나", NOW - 9 * 24 * H)];
  const tasks = [task("T-2", "나", "failed", Date.now() - 4 * 24 * H)];
  const { waiting, live, done } = split(requests(chat, tasks, agents));
  assert.deepEqual(waiting.map((r) => r.said), []);
  assert.deepEqual(live.map((r) => r.said), []);
  assert.deepEqual(done.map((r) => r.said), ["나"]);
});
