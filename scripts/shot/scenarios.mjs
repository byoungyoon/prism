// 가짜 팀 데이터 시나리오. 실제 Prism 백엔드 없이 앱 화면을 채운다 (scripts/shot.mjs가 /api 응답으로 돌려준다).
// 형태는 src/lib/api.ts 의 Project · TeamSnapshot 을 따른다.

const CFG = {
  preset: "bal",
  lead: { agent: "claude", model: "opus", effort: "medium", max: 1 },
  managers: { agent: "claude", model: "sonnet", effort: "medium", max: 2 },
  workers: { agent: "claude", model: "haiku", effort: "medium", max: 4 },
  concurrent: 4,
  safe: true,
  isolate: true,
  permissionMode: "default",
};

/** 시나리오 하나: 팀 목록과 각 팀 스냅샷. now는 호출 시각 기준이라 "몇 분 전" 표시가 자연스럽다.
 *  대시보드 시나리오(dash-*)는 데모 팀 위에 대시보드 목(mock) 데이터(dash)를 얹는다. */
export function buildScenario(name) {
  const now = Date.now();
  const dash = DASH_SCENARIOS[name];
  const builder = dash ? SCENARIOS.demo : SCENARIOS[name];
  if (!builder) throw new Error(`알 수 없는 시나리오 "${name}" (사용 가능: ${SCENARIO_NAMES().join(", ")})`);
  return { ...builder(now), dash: dash ? dash(now) : null };
}

export const SCENARIO_NAMES = () => [...Object.keys(SCENARIOS), ...Object.keys(DASH_SCENARIOS)];

// ── 대시보드 목 데이터 (백엔드 없이 화면을 채운다. 실제 앱에는 들어가지 않는다) ─────────
const DASH_PATH = { inquiry: "/Users/demo/문의 목록.xlsx", sales: "/Users/demo/이번주 매출.xlsx" };
const SLACK_CH = { channelId: "C0123CS", channelName: "고객센터" };

/** 웹·엑셀·슬랙 칸 (보기 결과 없음) */
const plainWidgets = () => [
  { id: "web1", kind: "web", title: "고객센터 홈", x: 0, y: 0, w: 6, h: 7, config: { url: "https://support.example.com" } },
  { id: "sheet1", kind: "sheet", title: "문의 목록", x: 6, y: 0, w: 6, h: 7, config: { path: DASH_PATH.inquiry } },
  { id: "slack1", kind: "slack", title: "고객센터 채널", x: 0, y: 7, w: 4, h: 7, config: { ...SLACK_CH } },
  { id: "sheet2", kind: "sheet", title: "이번 주 매출", x: 4, y: 7, w: 8, h: 7, config: { path: DASH_PATH.sales } },
];

/** AI 보기 결과: 표 · 그래프 · 요약 (화면에 보이는 결과) */
const AI_VIEWS = {
  table: {
    type: "table",
    title: "답 안 단 문의 (3건)",
    columns: ["접수일", "고객", "문의 내용", "상태"],
    rows: [
      ["11/21", "김◯◯", "환불 절차가 궁금해요", "답 없음"],
      ["11/22", "이◯◯", "배송이 아직 안 왔어요", "답 없음"],
      ["11/24", "박◯◯", "쿠폰이 적용되지 않아요", "답 없음"],
    ],
  },
  chart: {
    type: "chart",
    title: "요일별 매출 합계",
    chart: {
      kind: "bar",
      labels: ["월", "화", "수", "목", "금", "토", "일"],
      series: [{ name: "매출(만 원)", values: [120, 95, 150, 180, 210, 240, 160] }],
    },
  },
  summary: {
    type: "summary",
    title: "중요한 메시지 요약",
    text: "환불 문의가 2건 들어왔어요. 배송 지연 안내가 필요해 보여요. 어제 공지한 쿠폰 오류는 아직 해결되지 않았어요.",
  },
  line: {
    type: "chart",
    title: "주간 추이",
    chart: {
      kind: "line",
      labels: ["1주", "2주", "3주", "4주"],
      series: [
        { name: "이번 달", values: [30, 48, 42, 61] },
        { name: "지난 달", values: [25, 33, 38, 40] },
      ],
    },
  },
};

const DASH_SCENARIOS = {
  // ① 빈 대시보드: 안내 + 세 가지 큰 카드
  "dash-empty": () => ({ widgets: [], slack: { connected: false, team: null } }),
  // ② 칸 여러 개 (웹·엑셀·슬랙), 보기 결과 없음
  "dash-multi": () => ({ widgets: plainWidgets(), slack: { connected: true, team: "고객센터팀" } }),
  // ③ AI 변형 결과: 표 · 그래프 · 요약 (원본 보기로 바꿀 수 있는 상태)
  "dash-ai": () => {
    const ws = plainWidgets();
    ws[1].view = { prompt: "답 안 단 문의만 표로", result: AI_VIEWS.table, showOriginal: false };
    ws[2].view = { prompt: "중요한 메시지만 요약", result: AI_VIEWS.summary, showOriginal: false };
    ws[3].view = { prompt: "이번 주 매출 합계 그래프로", result: AI_VIEWS.chart, showOriginal: false };
    return { widgets: ws, slack: { connected: true, team: "고객센터팀" } };
  },
  // 설계도 미리보기: 빈 대시보드에서 설명을 적으면 이런 초안이 나온다 (로그인 필요 칸 포함)
  "dash-draft": () => ({
    widgets: [],
    slack: { connected: false, team: null },
    draft: {
      version: 1,
      widgets: [
        { id: "d1", kind: "sheet", title: "문의 목록", x: 0, y: 0, w: 6, h: 7, config: { path: DASH_PATH.inquiry }, view: { prompt: "답 안 단 문의만 표로", showOriginal: true } },
        { id: "d2", kind: "slack", title: "고객센터 채널", x: 6, y: 0, w: 6, h: 7, config: { ...SLACK_CH } },
        { id: "d3", kind: "web", title: "고객센터 홈", x: 0, y: 7, w: 12, h: 7, config: { url: "https://support.example.com", login: "1" } },
      ],
    },
  }),
};

/** fakeApi 가 쓰는 목 응답 (대시보드 명령) */
export function dashMock(dash, cmd, args) {
  switch (cmd) {
    case "dashboard_load":
      return { version: 1, widgets: dash?.widgets ?? [] };
    case "dashboard_save":
      return null;
    case "sheet_read": {
      if (args.path === DASH_PATH.sales) {
        return {
          headers: ["요일", "매출(만 원)", "건수"],
          rows: [["월", 120, 14], ["화", 95, 11], ["수", 150, 18], ["목", 180, 21], ["금", 210, 26]],
          sheetName: "매출", truncated: false,
        };
      }
      return {
        headers: ["접수일", "고객", "문의 내용", "상태"],
        rows: [
          ["11/21", "김◯◯", "환불 절차가 궁금해요", "답 없음"],
          ["11/22", "이◯◯", "배송이 아직 안 왔어요", "답 없음"],
          ["11/23", "최◯◯", "영수증 재발행 부탁드려요", "답함"],
          ["11/24", "박◯◯", "쿠폰이 적용되지 않아요", "답 없음"],
        ],
        sheetName: "문의", truncated: false,
      };
    }
    case "sheet_watch":
    case "sheet_unwatch":
    case "web_open":
    case "web_bounds":
    case "web_show":
    case "web_hide":
    case "web_hide_all":
    case "web_close":
      return null;
    case "web_text":
      return "고객센터 홈 · 자주 묻는 질문 · 1:1 문의";
    case "slack_token_status":
      return dash?.slack ?? { connected: false, team: null };
    case "slack_oauth_config":
      return { clientId: "1234567890.1234567890", custom: false };
    case "slack_oauth_connect":
      return new Promise(() => {}); // 브라우저에서 허용을 기다리는 모습
    case "slack_oauth_reopen":
    case "slack_oauth_cancel":
      return null;
    case "slack_token_set":
      return { team: "고객센터팀", user: "demo" };
    case "slack_token_clear":
      return null;
    case "slack_channels":
      return [
        { id: "C0123CS", name: "고객센터", isPrivate: false },
        { id: "C0456OPS", name: "운영", isPrivate: false },
        { id: "G0789DM", name: "환불팀", isPrivate: true },
      ];
    case "slack_history":
      return [
        { ts: "1", user: "U1", userName: "김상담", time: "11:02", text: "환불 문의 두 건 들어왔어요. 확인 부탁드려요." },
        { ts: "2", user: "U2", userName: "박운영", time: "10:40", text: "배송 지연 안내 문구 초안 올렸어요." },
        { ts: "3", user: "U1", userName: "김상담", time: "09:15", text: "어제 쿠폰 오류 건은 아직 그대로예요." },
      ];
    case "ai_transform":
      return args.prompt?.includes("요약") ? AI_VIEWS.summary : args.prompt?.includes("그래프") ? AI_VIEWS.chart : AI_VIEWS.table;
    case "ai_dashboard_draft":
      return dash?.draft ?? { version: 1, widgets: [] };
    default:
      return undefined;
  }
}

/** 고양이 뽑기 정보 (Rust gacha_info 와 같다). 흰 고양이는 뽑기 대상이 아니다. */
export const GACHA_INFO = {
  price: 25,
  cats: [
    { id: "grey", tier: "흔함", percent: 9 },
    { id: "ginger", tier: "흔함", percent: 9 },
    { id: "cream", tier: "흔함", percent: 9 },
    { id: "bicolor", tier: "흔함", percent: 9 },
    { id: "gingerwhite", tier: "흔함", percent: 9 },
    { id: "cow", tier: "흔함", percent: 9 },
    { id: "pink", tier: "레어", percent: 6 },
    { id: "black", tier: "레어", percent: 6 },
    { id: "silver", tier: "레어", percent: 6 },
    { id: "russian", tier: "레어", percent: 6 },
    { id: "brown", tier: "에픽", percent: 4 },
    { id: "calico", tier: "에픽", percent: 4 },
    { id: "tortie", tier: "에픽", percent: 4 },
    { id: "tuxedo", tier: "유니크", percent: 3 },
    { id: "bengal", tier: "유니크", percent: 3 },
    { id: "siamese", tier: "레전더리", percent: 2 },
    { id: "ragdoll", tier: "레전더리", percent: 2 },
  ],
};

/** 고양이 강화표 (Rust ENHANCE_STEPS 와 같다, scripts/test/enhance.test.mjs가 확인): 단계마다 [가격, 성공%, 하락%, 초기화%], 나머지는 유지 */
const ENHANCE_ROWS = [
  [10, 98, 0, 0], [15, 95, 0, 0], [20, 90, 0, 0], [25, 85, 0, 0], [30, 80, 0, 0],
  [40, 70, 5, 0], [50, 65, 8, 0], [60, 60, 11, 0], [70, 55, 14, 0], [80, 50, 17, 0],
  [100, 46, 26, 2], [120, 42, 29, 3], [140, 38, 31, 4], [160, 34, 34, 5], [180, 30, 36, 6],
  [200, 26, 39, 8], [225, 22, 42, 10], [250, 19, 44, 12], [275, 17, 46, 14], [300, 15, 48, 16],
];
export const ENHANCE_INFO = {
  maxLevel: 20,
  steps: ENHANCE_ROWS.map(([price, success, drop, reset], level) => ({ level, price, success, keep: 100 - success - drop - reset, drop, reset })),
};

/** 강화 시연: 털색별 단계 (장식이 붙는 단계와 사이 단계가 고루 보이게). 강화 탭은 흰 고양이(+6)를 먼저 고른다 */
const ENHANCE_LEVELS = { white: 6, grey: 0, cream: 2, ginger: 10, silver: 14, cow: 20, russian: 12, bengal: 18 };

/** 뽑기 시연용: 고양이 탭에 일부만 가진 상태 (흰·회색·치즈·고등어·은색 고등어·젖소·러시안 블루·벵갈) */
const PARTIAL_OWNED = ["cat:white", "cat:grey", "cat:cream", "cat:ginger", "cat:silver", "cat:cow", "cat:russian", "cat:bengal"];

/** 상점 물건 전부 (src/lib/shop.ts 의 id와 같아야 한다). demo는 전부 보유 상태로 찍는다. */
const ALL_OWNED = [
  "cat:white", "cat:grey", "cat:cream", "cat:ginger", "cat:bicolor", "cat:silver", "cat:black", "cat:calico", "cat:brown", "cat:siamese", "cat:pink", "cat:tuxedo",
  "cat:gingerwhite", "cat:cow", "cat:russian", "cat:tortie", "cat:bengal", "cat:ragdoll",
  "item:소파", "item:책장", "item:액자", "item:스탠드", "item:햇살 자리", "item:숨숨집", "item:스크래처", "item:털실", "item:밥그릇", "item:러그", "item:러그·쿠션", "item:화분", "item:정수기", "item:캣타워", "item:캣휠", "item:캣 터널", "item:장난감 상자",
  "item:장난감 쥐", "item:담요 바구니", "item:캣 스텝 선반", "item:창문 해먹", "item:어항", "item:츄르 자판기",
];

/** 저장(prefs_get) 응답: 츄르 잔액과 산 물건. 시나리오가 따로 안 주면 새로 시작한 상태 (잔액 0, 흰 고양이만). */
const prefs = (churu = 0, owned = ["cat:white"]) => ({ providers: ["claude"], onboarded: true, lastTeams: [], autoResume: false, confirmQuit: true, askAlert: true, workAlert: true, autoAllowSafe: true, churu, owned, coats: {} });

// ── 조립 도우미 ─────────────────────────────────────────

const agent = (now, id, name, role, status, taskId, extra = {}) => ({
  id,
  name,
  role,
  kind: "claude",
  model: role === "lead" ? "opus" : role === "mgr" ? "sonnet" : "haiku",
  effort: "high",
  status,
  taskId,
  parentId: role === "lead" ? null : role === "mgr" ? "lead" : "m1",
  ptyId: null,
  cwd: "",
  branch: null,
  sessionId: "",
  costUsd: status === "off" ? 0.42 : 0.08,
  startedAt: now - 900_000,
  statusSince: now - 30_000,
  lastNote: null,
  structured: true,
  activity: status === "work" ? [{ at: now - 1500, text: "✏️ index.html 수정" }] : [],
  thought: null,
  lastActive: now,
  stuck: null,
  restSince: null,
  ...extra,
});

const task = (now, id, title, assignee, stage, requestedBy, extra = {}) => ({
  id,
  title,
  goal: "",
  files: [],
  doneWhen: [],
  requestedBy,
  assignee,
  role: "worker",
  model: null,
  stage,
  summary: stage === "review" || stage === "done" ? "끝냈어요. 결과를 확인해 주세요." : null,
  branch: null,
  base: null,
  createdAt: now - 600_000,
  updatedAt: now - 60_000,
  followOf: null,
  ...extra,
});

const msg = (id, kind, text, at, extra = {}) => ({ id, kind, text, taskIds: [], at, escalation: null, permission: null, ...extra });

const team = (now, projectId, projectName, agents, tasks, chat = []) => ({
  projectId,
  projectName,
  cwd: `/tmp/${projectId}`,
  branch: "main",
  home: "main",
  team: CFG,
  agents,
  tasks,
  chat,
  events: [
    { at: now - 60_000, text: "T-3 요금 데이터 정리를 끝냈다", tone: null },
    { at: now - 300_000, text: "팀이 출근했다", tone: null },
  ],
  costUsd: 0.58,
});

const project = (now, id, name) => ({
  path: `/tmp/${id}`,
  isGit: true,
  team: CFG,
  lastOpened: now,
  knowledge: "",
  id,
  name,
});

// ── 시나리오 ─────────────────────────────────────────────

const SCENARIOS = {
  // 기본: 여러 팀이 한 화면에 — 총괄·팀장·작업자, 허락 요청, 휴게실 고양이, 끝난 세션
  demo: (now) => {
    const demoAgents = [
      agent(now, "lead", "총괄", "lead", "work", null),
      agent(now, "m1", "팀장 A", "mgr", "work", "T-1"),
      agent(now, "w1", "W1", "worker", "work", "T-2"),
      agent(now, "w2", "W2", "worker", "block", "T-4"),
      agent(now, "w3", "W3", "worker", "done", "T-3"),
      agent(now, "w4", "W4", "worker", "wait", null, { restSince: now - 120_000 }), // 휴게실에서 쉬는 중
      agent(now, "w5", "W5", "worker", "off", null), // 끝난 세션 (자리를 떠남)
    ];
    const demoTasks = [
      // 진행률: 팀장 A·W1은 스스로 알렸고, W2는 아직이라 지난 카드들로 짐작한다
      task(now, "T-1", "가격표 페이지 개편", "m1", "running", "lead", { role: "mgr", startedAt: now - 900_000, progress: { percent: 35, note: "작업자들 결과 모으는 중", at: now - 120_000 } }),
      task(now, "T-2", "표 컴포넌트 만들기", "w1", "running", "m1", { startedAt: now - 540_000, progress: { percent: 60, note: "화면 고치는 중", at: now - 60_000 } }),
      task(now, "T-3", "요금 데이터 정리", "w3", "review", "m1", { updatedAt: now - 20_000, startedAt: now - 700_000, reportedAt: now - 20_000 }),
      task(now, "T-4", "결제 모듈 설치", "w2", "running", "m1", { startedAt: now - 240_000 }),
      task(now, "T-5", "약관 링크 고치기", "w5", "done", "m1", { startedAt: now - 7_200_000, reportedAt: now - 6_600_000 }),
      task(now, "T-6", "로고 정리", "w4", "done", "m1", { startedAt: now - 5_000_000, reportedAt: now - 4_400_000 }),
    ];
    const demoChat = [
      msg(1, "me", "가격표 페이지 새로 꾸며줘. 표도 예쁘게.", now - 900_000),
      msg(2, "lead", "네, 팀장 A에게 맡길게요. 표 부분과 데이터 정리는 나눠서 진행할게요.", now - 890_000),
      msg(3, "report", "요금 데이터 정리 끝났어요. 한 번 봐 주세요.", now - 60_000, { taskIds: ["T-3"] }),
      msg(4, "permission", "", now - 30_000, {
        permission: { agentId: "w2", tool: "Bash", detail: "npm install stripe", answer: null, decider: null },
      }),
    ];
    // 디자인팀: 총괄은 쉬는 중, 작업자 한 명이 일하는 중
    const designAgents = [
      agent(now, "dlead", "총괄", "lead", "wait", null),
      agent(now, "dw1", "W1", "worker", "work", "D-1"),
      agent(now, "dw2", "W2", "worker", "wait", null, { restSince: now - 600_000 }),
    ];
    const designTasks = [task(now, "D-1", "배너 그리기", "dw1", "running", "dlead"), task(now, "D-2", "아이콘 정리", "dw2", "done", "dlead")];
    return {
      prefs: prefs(99999, ALL_OWNED), // 츄르 넉넉히, 물건 전부 보유 (꾸민 휴게실)
      projects: [project(now, "demo", "데모팀"), project(now, "design", "디자인팀"), project(now, "bank", "bank")],
      teams: {
        demo: team(now, "demo", "데모팀", demoAgents, demoTasks, demoChat),
        design: team(now, "design", "디자인팀", designAgents, designTasks, [msg(1, "lead", "배너 시안 먼저 잡아 볼게요.", now - 120_000)]),
        bank: team(now, "bank", "bank", [agent(now, "bank-l", "총괄", "lead", "wait", null)], []),
      },
      focus: "demo",
      // 편집 화면용: 엔진(figcraft 등)이 설치돼 있지 않으면 "설치 필요" 안내가 보인다
      edit: { projectId: "demo", taskId: "T-3", path: "가격표.figcraft" },
    };
  },

  // 고장 난 작업자: 하나는 프로그램이 꺼졌고(off), 하나는 사용량 한도 오류로 멈췄다. 작업 보드·사무실에 '고장'과 다시 시작.
  broken: (now) => {
    const agents = [
      agent(now, "lead", "총괄", "lead", "wait", null),
      agent(now, "m1", "팀장 A", "mgr", "wait", "T-1"),
      agent(now, "w1", "W1", "worker", "work", "T-2"),
      agent(now, "w2", "W2", "worker", "off", "T-3", { stuck: "프로그램이 꺼졌는데 일하는 중으로 남아 있었어요" }),
      agent(now, "w3", "W3", "worker", "wait", "T-4", { parentId: "lead", stuck: "You've hit your usage limit · resets 6pm" }),
    ];
    const tasks = [
      task(now, "T-1", "가격표 페이지 개편", "m1", "running", "lead"),
      task(now, "T-2", "표 컴포넌트 만들기", "w1", "running", "m1"),
      task(now, "T-3", "요금 데이터 정리", "w2", "running", "m1"),
      task(now, "T-4", "결제 모듈 설치", "w3", "running", "lead"),
    ];
    return { prefs: prefs(), projects: [project(now, "demo", "데모팀")], teams: { demo: team(now, "demo", "데모팀", agents, tasks) }, focus: "demo", edit: null };
  },

  // 팀이 많을 때: 팀 요약 탭이 가로로 넘치는 경우
  // 오늘 탭 확인용: 팀 5개, 오늘 끝난 카드 70개(팀원마다 줄이 나뉘게), 전날부터 이어진 카드 1개,
  // 진행 중 4 · 검토 대기 6 · 대기 5 카드. 시간은 호출 시각 기준 오늘 아침~지금.
  "today-many": (now) => {
    const H = 3_600_000;
    const MIN = 60_000;
    const dayStart = (() => {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    })();
    const end = now - 10 * MIN;
    const t0 = Math.max(dayStart, Math.min(dayStart + 8 * H, end - 9 * H));
    const names = ["데모팀", "디자인팀", "bank", "portfolio-site", "TeamSystem-UI"];
    const people = ["민지", "준호", "서연", "현우"];
    const TITLES = ["가격표 페이지 개편", "표 컴포넌트 만들기", "요금 데이터 정리", "결제 모듈 설치", "약관 링크 고치기", "로고 정리", "로그인 화면 다듬기", "검색 결과 정렬", "알림 문구 고치기", "차트 색 맞추기", "엑셀 내보내기 버그", "빌드 스크립트 정리", "다크 테마 대비 올리기", "도움말 링크 연결", "설정 저장 확인"];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const projects = names.map((n, i) => project(now, `p${i}`, n));
    const agents = names.map((_, ti) => [agent(now, `p${ti}-l`, "총괄", "lead", "work", null), ...people.map((p, wi) => agent(now, `p${ti}-w${wi}`, p, "worker", "wait", null))]);
    const tasks = names.map(() => []);
    const who = (ti, wi) => people[wi];
    for (let k = 0; k < 70; k++) {
      const ti = k % 5;
      const wi = Math.floor(k / 5) % 4;
      const reported = t0 + rnd() * (end - t0);
      const dur = (5 + rnd() * 35) * MIN;
      const title = `${TITLES[k % TITLES.length]}${k >= TITLES.length ? ` ${Math.floor(k / TITLES.length) + 1}` : ""}`;
      tasks[ti].push(task(now, `d${k}`, title, `p${ti}-w${wi}`, "done", `p${ti}-l`, { who: who(ti, wi), startedAt: reported - dur, reportedAt: reported, updatedAt: reported }));
    }
    // 전날 밤에 시작해 오늘 아침에 끝난 카드 (막대는 그날 첫 활동부터 ◀ 표시)
    tasks[0].push(task(now, "prev", "어제부터 한 이관 작업", "p0-w0", "done", "p0-l", { who: "민지", startedAt: dayStart - 3 * H, reportedAt: Math.min(t0 + 1.5 * H, end), updatedAt: Math.min(t0 + 1.5 * H, end) }));
    for (let k = 0; k < 4; k++) tasks[k].push(task(now, `r${k}`, `지금 하는 일 ${k + 1}`, `p${k}-w${k % 4}`, "running", `p${k}-l`, { who: people[k % 4], startedAt: Math.max(dayStart, now - (12 + k * 9) * MIN) }));
    for (let k = 0; k < 6; k++) tasks[k % 5].push(task(now, `v${k}`, `검토 기다리는 카드 ${k + 1}`, `p${k % 5}-w${k % 4}`, "review", `p${k % 5}-l`, { who: people[k % 4], startedAt: Math.max(dayStart, now - 60 * MIN), reportedAt: now - 20 * MIN, updatedAt: now - 20 * MIN }));
    for (let k = 0; k < 5; k++) tasks[k].push(task(now, `q${k}`, `곧 할 카드 ${k + 1}`, null, "queued", `p${k}-l`, { who: null }));
    const teams = {};
    names.forEach((_, ti) => {
      teams[`p${ti}`] = team(now, `p${ti}`, names[ti], agents[ti], tasks[ti]);
    });
    return { prefs: prefs(), projects, teams, focus: "p0", edit: null };
  },
  multi: (now) => {
    const names = ["데모팀", "디자인팀", "bank", "portfolio-site", "TeamSystem-UI", "re-qu-test"];
    const projects = names.map((n, i) => project(now, `p${i}`, n));
    const teams = {};
    projects.forEach((p, i) => {
      const agents = [
        agent(now, `p${i}-l`, "총괄", "lead", i % 2 ? "wait" : "work", null),
        agent(now, `p${i}-w1`, "W1", "worker", "work", `${i}-1`),
        agent(now, `p${i}-w2`, "W2", "worker", i % 3 === 0 ? "block" : "wait", null),
      ];
      const tasks = [
        task(now, `${i}-1`, `작업 ${i}-1 진행 중`, `p${i}-w1`, "running", `p${i}-l`),
        task(now, `${i}-2`, `작업 ${i}-2 검토 대기`, `p${i}-w2`, "review", `p${i}-l`),
        task(now, `${i}-3`, `작업 ${i}-3 완료`, `p${i}-w2`, "done", `p${i}-l`),
      ];
      teams[p.id] = team(now, p.id, p.name, agents, tasks);
    });
    return { projects, teams, focus: "p0", edit: null };
  },

  // 일 있는 팀과 없는 팀이 섞였을 때: 총괄이 켜진 팀은 일이 없어도 가운데 탭에 뜬다
  quiet: (now) => {
    const rows = [["데모팀", "running"], ["디자인팀", "review"], ["bank", "done"], ["portfolio-site", null]];
    const projects = rows.map(([n], i) => project(now, `q${i}`, n));
    const teams = {};
    rows.forEach(([n, stage], i) => {
      const busy = stage === "running";
      const agents = [agent(now, `q${i}-l`, "총괄", "lead", "wait", null), ...(busy ? [agent(now, `q${i}-w1`, "W1", "worker", "work", `${i}-1`)] : [])];
      const tasks = stage ? [task(now, `${i}-1`, `${n} 작업`, `q${i}-w1`, stage, `q${i}-l`)] : [];
      teams[`q${i}`] = team(now, `q${i}`, n, agents, tasks);
    });
    return { prefs: prefs(), projects, teams, focus: "q0", edit: null };
  },

  // 팀 탭의 날짜 칸반: 오늘·어제·지난 날짜에 끝낸 일과 이어서 한 카드(여러 날 포함), '지금' 칸에는 진행 중·적용 대기
  history: (now) => {
    const day = 86_400_000;
    const done = (id, title, at, said, more = {}) => task(now, id, title, "w1", "done", "lead", { updatedAt: at, createdAt: at - 600_000, summary: `작업을 마쳤어요. ${said} 결과를 확인해 주세요.`, check: "passed", ...more });
    const agents = [agent(now, "lead", "총괄", "lead", "wait", null), agent(now, "w1", "W1", "worker", "work", "T-20")];
    const tasks = [
      done("T-1", "첫 화면 만들기", now - 9 * day, "첫 화면을 새로 만들었어요."),
      done("T-2", "로그인 붙이기", now - 9 * day + 60_000, "이메일로 로그인하는 화면을 붙였어요."),
      done("T-5", "알림 설정 화면", now - 3 * day, "알림 설정 화면을 새로 만들었고, 글씨를 키웠어요.", { check: "failed" }),
      done("T-8", "슬랙 연결", now - day, "슬랙 채널의 글을 앱에서 읽을 수 있게 연결했어요."),
      done("T-9", "슬랙 알림 문구 다듬기", now - day + 60_000, "슬랙 알림 문구를 쉬운 말로 바꿨어요.", { followOf: "T-8" }),
      done("T-10", "보고 묶기", now - day + 120_000, "비슷한 때에 온 보고를 한 번에 요약하게 했어요."),
      done("T-11", "가운데 탭 정리", now - 240_000, "가운데 탭에 일이 있는 팀만 나오게 했어요."),
      done("T-12", "탭 색 바꾸기", now - 180_000, "고른 탭이 잘 보이게 색을 바꿨어요.", { followOf: "T-11" }),
      done("T-13", "탭 간격 맞추기", now - 120_000, "탭 사이 간격을 똑같이 맞췄어요.", { followOf: "T-12" }),
      done("T-14", "알림 설정 화면 고치기", now - 60_000, "알림 화면의 겹쳐 보이던 버튼을 고쳤어요.", { followOf: "T-5" }),
      task(now, "T-20", "작업 보드에서 총괄 끄기", "w1", "running", "lead"),
      task(now, "T-21", "설정 화면 글씨 키우기", "w1", "review", "lead", { summary: "설정 화면 글씨를 키웠어요.", check: "passed", shots: ["docs/shot-samples/sample-office-1440-light.png", "docs/shot-samples/sample-board-390-dark.png"] }),
    ];
    // 작업 보드에서 여는 결과: 적용 대기(T-21)는 미리보기·바뀐 내용·편집 열기, 끝난 카드(T-14)는 미리보기·바뀐 내용
    const page = (title, body) => `<!doctype html><meta charset="utf-8"><body style="font:15px sans-serif;padding:24px;color:#2b2520"><h2>${title}</h2><p>${body}</p><button style="padding:8px 18px;border:0;border-radius:99px;background:#f2b544">저장</button>`;
    const results = {
      "T-21": { files: [{ path: "설정.html", added: 24, removed: 6 }, { path: "src/settings.css", added: 8, removed: 3 }], live: [{ path: "설정화면.figcraft", size: 4096 }], page: page("설정", "글씨를 키운 설정 화면이에요.") },
      "T-14": { files: [{ path: "알림.html", added: 12, removed: 9 }], live: [], page: page("알림 설정", "겹쳐 보이던 버튼을 고쳤어요.") },
    };
    return { prefs: prefs(), projects: [project(now, "demo", "데모팀")], teams: { demo: team(now, "demo", "데모팀", agents, tasks) }, focus: "demo", edit: null, results };
  },

  // 팀 탭 '내가 시킨 일': 진행 중 맨 위에 막힌 두 요청 (답해야 할 질문 / 멈춘 팀원), 아래 적용됨 한 건 (접힌 채)
  "history-blocked": (now) => {
    const agents = [
      agent(now, "lead", "총괄", "lead", "work", null),
      agent(now, "m1", "M1", "mgr", "block", "T-574", { stuck: null, lastNote: "GitLab 레지스트리 설정을 기다려요" }),
      agent(now, "w1", "W1", "worker", "block", "T-575", { stuck: "명령이 30분째 멈춰 있어요. 응답이 없어요.", structured: false }),
    ];
    const chat = [
      msg(1, "me", "GitLab 레지스트리 켜고 academy_page 이미지 자동 배포해줘", now - 1_200_000),
      msg(2, "lead", "T-574 맡겼어요", now - 1_200_000, { taskIds: ["T-574"] }),
      msg(3, "escalation", "GitLab 컨테이너 레지스트리를 켜야 해요. 켜도 될까요?", now - 300_000, {
        taskIds: ["T-574"],
        escalation: { agentId: "m1", taskId: "T-574", path: ["m1", "lead"], options: ["켜기", "나중에"], answer: null },
      }),
      msg(4, "me", "academy_page 이미지 자동 배포도 같이 붙여줘", now - 900_000),
      msg(5, "lead", "T-575 맡겼어요", now - 900_000, { taskIds: ["T-575"] }),
      msg(6, "me", "소개 페이지 색을 바꿔줘", now - 2 * 86_400_000),
      msg(7, "report", "소개 페이지 색을 바꿨어요.", now - 2 * 86_400_000 + 600_000, { taskIds: ["T-560"] }),
    ];
    const tasks = [
      task(now, "T-574", "GitLab 레지스트리 켜기", "m1", "running", "lead", { role: "mgr", updatedAt: now - 300_000 }),
      task(now, "T-575", "academy_page 이미지 자동 배포", "w1", "running", "lead", { updatedAt: now - 240_000 }),
      task(now, "T-560", "소개 페이지 색 바꾸기", "w2", "done", "lead", { summary: "소개 페이지 색을 바꿨어요.", updatedAt: now - 2 * 86_400_000 + 600_000 }),
    ];
    return { prefs: prefs(), projects: [project(now, "demo", "데모팀")], teams: { demo: team(now, "demo", "데모팀", agents, tasks, chat) }, focus: "demo", edit: null };
  },

  // 새로 시작한 상태: 고양이 1종(흰색), 츄르 0, 소품 없는 빈 휴게실. 상점 캡처에도 쓴다.
  fresh: (now) => {
    const agents = [agent(now, "lead", "총괄", "lead", "wait", null), agent(now, "w1", "W1", "worker", "wait", null, { restSince: now - 120_000 }), agent(now, "w2", "W2", "worker", "wait", null, { restSince: now - 300_000 })];
    return {
      prefs: prefs(0, ["cat:white"]),
      projects: [project(now, "demo", "데모팀")],
      teams: { demo: team(now, "demo", "데모팀", agents, []) },
      focus: "demo",
      edit: null,
    };
  },

  // 고양이 뽑기 시연 (fresh 사무실 위에): gacha = 츄르 넉넉, 새 고양이가 나옴 / gacha-dup = 같은 고양이가 나옴 / gacha-legend = 레전더리(샴)가 나옴 / gacha-poor = 츄르 부족
  // PPTX 모드: 데모팀의 적용 대기 카드(T-21)가 발표 자료(.pptx)를 가지고 있다 (미리보기 화면용)
  pptx: (now) => {
    const d = SCENARIOS.history(now);
    d.results["T-21"].live = [{ path: "shots/fixtures/발표자료.pptx", size: 52340 }];
    // 미리보기는 총괄 폴더의 발표자료.pptx를 본다 (있는 파일이 없으면 빈 상태 문구가 뜬다)
    d.leadFile = "shots/fixtures/발표자료.pptx";
    return d;
  },
  "gacha": (now) => ({ ...SCENARIOS.fresh(now), prefs: prefs(1000, PARTIAL_OWNED), gachaNext: "cat:calico" }),
  "gacha-dup": (now) => ({ ...SCENARIOS.fresh(now), prefs: prefs(1000, PARTIAL_OWNED), gachaNext: "cat:grey" }),
  "gacha-legend": (now) => ({ ...SCENARIOS.fresh(now), prefs: prefs(1000, PARTIAL_OWNED), gachaNext: "cat:siamese" }),
  // 고양이 강화 시연 (fresh 사무실 위에): enhanceNext = 다음 강화 결과 (success·keep·drop·reset)
  "enhance": (now) => ({ ...SCENARIOS.fresh(now), prefs: { ...prefs(2000, PARTIAL_OWNED), enhance: ENHANCE_LEVELS }, enhanceNext: "success" }),
  "enhance-fail": (now) => ({ ...SCENARIOS.fresh(now), prefs: { ...prefs(2000, PARTIAL_OWNED), enhance: ENHANCE_LEVELS }, enhanceNext: "drop" }),
  "enhance-reset": (now) => ({ ...SCENARIOS.fresh(now), prefs: { ...prefs(2000, PARTIAL_OWNED), enhance: { ...ENHANCE_LEVELS, white: 12 } }, enhanceNext: "reset" }),
  // 강화 단계가 사무실·휴게실 고양이 그림에 보이는 모습
  "enhance-office": (now) => ({ ...SCENARIOS.demo(now), prefs: { ...prefs(0, ALL_OWNED), enhance: { white: 3, grey: 7, cream: 11, ginger: 15, bicolor: 20, silver: 19, black: 9, calico: 13, brown: 5, siamese: 17, pink: 1, tuxedo: 16 } } }),
  "gacha-poor": (now) => ({ ...SCENARIOS.fresh(now), prefs: prefs(120, PARTIAL_OWNED), gachaNext: "cat:calico" }),

  // Prism Slides 팀 작업 화면: 총괄 대화(작업 카드 칩·보고) + 작업자 J1·J2가 각자 다른 장을 맡아 편집 중 (-s slides-team)
  // 발표 자료는 shots/fixtures/발표자료.pptx (node scripts/make-pptx-fixture.mjs 로 만든다, 3장). AI 고르기 카드 화면(slides-ai)도 같은 데이터를 쓴다.
  "slides-team": (now) => {
    const agents = [agent(now, "lead", "총괄", "lead", "work", null), agent(now, "j1", "J1", "worker", "work", "T-30"), agent(now, "j2", "J2", "worker", "work", "T-31")];
    const tasks = [task(now, "T-30", "1~2장 글과 도형 다듬기", "j1", "running", "lead", { slides: [1, 2] }), task(now, "T-31", "3장 제목 바꾸기", "j2", "running", "lead", { slides: [3] })];
    const chat = [
      msg(1, "me", "발표 자료 세 장을 둘이 나눠서 다듬어 줘.", now - 900_000),
      msg(2, "lead", "네, J1은 1~2장, J2는 3장을 맡을게요.", now - 890_000, { taskIds: ["T-30", "T-31"] }),
      msg(3, "report", "J2가 3장 제목을 바꾸는 중이에요.", now - 60_000, { taskIds: ["T-31"] }),
    ];
    return {
      prefs: { ...prefs(), slidesAi: { lead: { agent: "claude", model: "opus", effort: "high" }, workers: { agent: "claude", model: "haiku", effort: "medium" } } },
      projects: [project(now, "deck", "신제품 발표")],
      teams: { deck: team(now, "deck", "신제품 발표", agents, tasks, chat) },
      focus: "deck",
      edit: null,
      leadFile: "shots/fixtures/발표자료.pptx",
      results: {},
    };
  },

  // 긴 내용이 든 대화(가로 스크롤 검사용): 긴 경로·링크·영어 단어·코드 블록·표·작업 카드 여러 개 (-s longchat; 팀 둘이면 전체 대화)
  longchat: (now) => {
    const LONG_PATH = "/Users/demo/projects/very-long-project-name/src/components/dashboard/widgets/SpreadsheetPreviewWidgetWithFilters.tsx";
    const LONG_URL = "https://example.com/some/really/long/path/that/never/breaks/naturally?query=abcdefghijklmnopqrstuvwxyz0123456789&other=thing";
    const WORD = "Supercalifragilisticexpialidocious_ThisIsAnExtremelyLongIdentifierWithoutAnySpacesInIt";
    const CODE = "```\nconst result = await someVeryLongFunctionName(argumentNumberOne, argumentNumberTwo, argumentNumberThree, { option: true });\n```";
    const TABLE = "| 파일 | 바뀐 곳 | 설명 |\n|---|---|---|\n| " + LONG_PATH + " | 24줄 | 필터를 붙였어요 |";
    const build = (pid, name, base) => {
      const agents = [agent(now, `${pid}-l`, "총괄", "lead", "wait", null), agent(now, `${pid}-w1`, "W1", "worker", "work", `${base}1`)];
      const long = { goal: "", files: [LONG_PATH] };
      const tasks = [
        task(now, `T-${base}1`, `${LONG_PATH} 고치기`, `${pid}-w1`, "running", `${pid}-l`, long),
        task(now, `T-${base}2`, `${WORD} 이름 바꾸기`, `${pid}-w1`, "review", `${pid}-l`, { ...long, summary: `${LONG_PATH} 를 고쳤어요. ${WORD}`, check: "passed" }),
        task(now, `T-${base}3`, "링크 정리", `${pid}-w1`, "done", `${pid}-l`, { summary: `${LONG_URL} 정리 끝` }),
      ];
      const chat = [
        msg(1, "me", `@${name} ${LONG_PATH} 이 파일 좀 봐줘 ${WORD}`, now - 900_000 + base),
        msg(2, "lead", `네, 이렇게 나눌게요. 경로: \`${LONG_PATH}\`\n링크: ${LONG_URL}\n${WORD}\n\n${CODE}\n\n${TABLE}`, now - 890_000 + base, { taskIds: [`T-${base}1`, `T-${base}2`, `T-${base}3`] }),
        msg(3, "report", `T-${base}2 끝: ${LONG_PATH} ${WORD}`, now - 60_000 + base, { taskIds: [`T-${base}2`] }),
        msg(4, "me", `${LONG_URL} 도 확인해줘`, now - 50_000 + base),
        msg(5, "lead", `${WORD}${WORD}\n\n${CODE}`, now - 40_000 + base),
      ];
      return team(now, pid, name, agents, tasks, chat);
    };
    const projects = [project(now, "a", "데모팀"), project(now, "b", "a-really-long-team-name-without-spaces")];
    return { prefs: prefs(), projects, teams: { a: build("a", "데모팀", 1), b: build("b", projects[1].name, 2) }, focus: "a", edit: null };
  },

  // 같은 긴 대화를 팀 하나로(팀별 대화) · Slides 팀 화면에서 (--screen slides-team)
  "longchat-one": (now) => {
    const d = SCENARIOS.longchat(now);
    return { ...d, projects: [d.projects[0]], teams: { a: d.teams.a } };
  },
  "longchat-slides": (now) => {
    const d = SCENARIOS["slides-team"](now);
    const long = SCENARIOS.longchat(now).teams.a;
    d.teams.deck = { ...d.teams.deck, chat: long.chat, tasks: [...d.teams.deck.tasks, ...long.tasks] };
    return d;
  },

  // 팀이 없을 때: 홈 화면(프로젝트 목록만)
  empty: (now) => ({
    prefs: prefs(),
    projects: [project(now, "bank", "bank"), project(now, "portfolio-site", "portfolio-site")],
    teams: {},
    focus: null,
    edit: null,
  }),
};
