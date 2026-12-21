#!/usr/bin/env node
// 화면 캡처 도구 (팀원용). 실제 앱 스타일(Tailwind 포함)로 vite 개발 서버를 띄우고, 가짜 팀 데이터를
// 넣어 화면을 PNG로 찍는다. 끝나면 서버와 브라우저를 모두 닫는다.
//
//   (pnpm 이 안 되는 환경이면 `node scripts/shot.mjs ...` 로 똑같이 쓴다)
//   pnpm shot                                  기본: 데모 시나리오 · 사무실 · 1440폭 · 밝은 테마
//   pnpm shot -- -s demo --screen office,board --width 390 --theme dark
//   pnpm shot -- --screen office --frames 6 --interval 300      연속 캡처 (애니메이션 확인)
//   pnpm shot -- --list                        시나리오와 화면 목록
//
// 브라우저는 Playwright 전용 Chromium을 쓴다 (시스템 크롬 미사용 → 사용자 크롬과 충돌·복사본 없음).
// 처음 한 번만 Chromium을 내려받는다.

import { createServer } from "vite";
import os from "node:os";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildScenario, SCENARIO_NAMES, GACHA_INFO, ENHANCE_INFO, dashMock } from "./shot/scenarios.mjs";
import { PERF_INIT, runPerf } from "./shot/perf.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** playwright-core 폴더. node_modules에 없으면(작업 폴더의 공유 node_modules 등) npx 캐시에서 찾는다. */
function findPlaywrightDir() {
  const req = createRequire(import.meta.url);
  try {
    return path.dirname(req.resolve("playwright-core/package.json"));
  } catch {}
  const npx = path.join(os.homedir(), ".npm", "_npx");
  try {
    for (const h of fs.readdirSync(npx)) {
      const d = path.join(npx, h, "node_modules", "playwright-core");
      if (fs.existsSync(path.join(d, "package.json"))) return d;
    }
  } catch {}
  throw new Error("playwright-core를 찾지 못했어요. `npx -y playwright-core --version` 을 한 번 실행해 캐시에 받아 두고 다시 시도해 주세요. (pnpm install 은 하지 않아요)");
}
const PW_DIR = findPlaywrightDir();
const PW = createRequire(import.meta.url)(PW_DIR);

/** slides-home 화면용 가짜 최근 폴더 (맨 앞이 없어진 폴더라 자동으로 열지 않는다) */
const SLIDES_HOME_RECENT = [
  { path: "/Users/demo/Prism Slides/지난 분기 발표", name: "지난 분기 발표", exists: false },
  { path: "/Users/demo/Prism Slides/신제품 발표", name: "신제품 발표", exists: true },
  { path: "/Users/demo/Documents/회사 소개", name: "회사 소개", exists: true },
];
const SLIDES_HOME_DOCS = [
  { name: "발표자료.pptx", path: "/Users/demo/Prism Slides/신제품 발표/발표자료.pptx", kind: "deck", size: 1843200 },
  { name: "제품 사진.png", path: "/Users/demo/Prism Slides/신제품 발표/제품 사진.png", kind: "material", size: 412000 },
];

/** 화면 이름 → 앱을 그 화면으로 여는 방법. narrow = 폭 820 이하(휴대폰 탭 구조). */
const SCREENS = {
  "history-blocked": "팀 탭 '내가 시킨 일': 진행 중 맨 위의 막힌 요청(답하기·다시 시작 버튼과 이유), 적용됨은 접힘 (-s history-blocked)",
  history: "팀 탭의 날짜 칸반 (-s history)",
  "history-detail": "날짜 칸반에서 카드를 눌러 자세한 내용을 띄운 모습 (-s history)",
  "result-links": "작업 보드의 적용 대기 카드 아래 '미리보기 · 바뀐 내용 · 편집 열기' (-s history)",
  "result-window": "작업 보드 진행 기록에서 끝난 카드를 눌러 연 창, 미리보기를 연 모습 (-s history)",
  shots: "작업 보드의 적용 대기 카드에서 '바뀐 화면 N장 보기'를 누른 모습 (-s history)",
  "shot-window": "거기서 '새 창으로 열기'를 눌러 뜬 캡처 창; 넘기기·원본 크기도 확인 (-s history)",
  "team-off": "작업 보드에서 총괄 없애기를 누른 확인 창",
  office: "사무실 (관제탑 가운데: 팀 요약 탭 + 사무실)",
  today: "오늘 탭 (사무실 탭 옆 📅 오늘: 달력 · 오늘 한 일 시간표 · 오늘 해야 할 일; -s today-many 로 데이터 많은 상태, 휴대폰은 '오늘' 탭)",
  team: "팀 탭 (팀 하나의 보고 목록)",
  board: "작업 보드 (오른쪽 카드 칸)",
  agent: "작업자 화면: 고장 난 작업자(없으면 첫 작업자)의 작업 화면 (-s broken)",
  chat: "총괄 채팅 (왼쪽)",
  "chat-command": "총괄 채팅 입력칸에 '/'를 친 명령 팝업 (T-293; -s demo)",
  edit: "편집 (파일 편집 화면, 엔진이 없으면 설치 안내)",
  home: "홈 (프로젝트 목록)",
  settings: "팀 설정",
  "perms-card": "팀 설정의 'macOS 권한 준비' 칸 (다시 열기 버튼)",
  perms: "팀 설정에서 'macOS 권한 준비 → 다시 열기'를 눌러 뜬 권한 준비 창",
  shop: "츄르 상점 (관제탑에서 츄르 잔액 버튼을 눌러 연 상태)",
  "shop-cats": "상점 고양이 탭: 뽑기 버튼·확률표·보유 목록 (일부만 보유; -s gacha)",
  "shop-poor": "상점 고양이 탭: 츄르가 모자라 뽑기 버튼이 막힌 상태 (-s gacha-poor)",
  "shop-roll": "뽑기 연출 중: 상자가 흔들리는 순간 (-s gacha --wait 300)",
  "shop-new": "뽑기 결과: 새 고양이 (-s gacha --wait 2600)",
  "shop-dup": "뽑기 결과: 이미 가진 고양이 (-s gacha-dup --wait 2600)",
  "shop-earn": "상점에서 '더 받으려면?'을 눌러 뜬 츄르 받는 법 말풍선",
  "shop-enhance": "상점 강화 탭: 고른 고양이(+6) 큰 그림·칭호·장식·확률 한 줄·강화 버튼, 아래에 +0~+20 고양이 목록 (-s enhance)",
  "shop-enhance-ok": "강화하기를 누른 결과: '성공! +7' (-s enhance), '하락… +5' (-s enhance-fail), '초기화… +0' (-s enhance-reset)",
  "shop-enhance-fail": "강화하기를 누른 결과 (shop-enhance-ok와 같고 이름만 다르다)",
  "shop-enhance-max": "강화 탭에서 +20 전설의 고양이신(젖소)을 고른 모습 (-s enhance)",
  "shop-items": "상점 소품 탭: 물건 카드 격자 (-s gacha-poor: 츄르 120·소품 없음, -s demo: 전부 보유)",
  reward: "츄르를 받은 순간: 잔액 옆에 '+N 출석' 표시",
  gift: "업데이트 보상을 받은 순간: 잔액 옆 '+250 업데이트 보상'과 안내 문구",
  arrange: "꾸민 휴게실: 소품 몇 개를 마우스로 끌어다 옮긴 모습",
  lounge: "휴게실을 화면 가운데로 내려 본 모습 (산 소품이 놓인 자리 확인; -s demo: 전부 보유)",
  lift: "휴게실: 쉬던 고양이를 들어 올린 모습 (잡고 있는 상태)",
  grab: "고양이 잡기 검사: 책상·휴게실·걸어가는 고양이를 하나씩 눌러 끌어 보고, 휴게실·놀이방 사이에 놓아 보고 결과를 출력 (실패하면 오류로 끝남; -s multi)",
  "coat-menu": "휴게실 고양이를 우클릭해 털색 메뉴를 띄운 모습",
  "coat-done": "털색 메뉴에서 다른 색을 고른 뒤의 모습",
  "name-edit": "고양이 우클릭 메뉴에서 '이름 바꾸기'를 눌러 이름을 적는 모습",
  "name-done": "이름을 바꾼 뒤의 모습 (이름표에 반영)",
  "name-menu": "이름을 바꾼 고양이를 다시 우클릭한 모습 ('원래 이름으로')",
  "name-long": "너무 긴 이름을 적고 Enter를 눌렀을 때",
  "name-hold": "터치로 고양이를 길게 눌러 메뉴를 띄운 모습",
  "mode-menu": "맨 위 작업 모드 탭(기본 · PPTX)이 보이는 모습",
  "pptx-region-chat": "PPTX 탭 채팅: 영역 지시를 보낸 말풍선 (지시 글 + '📍영역 2개 (1장)' 칩, 칩을 눌러 펼친 모습; -s pptx)",
  "pptx-region": "PPTX 탭 미리보기에서 '영역 지정'을 켜고 드래그해 영역 두 개(①②)를 고르고 지시 한 줄을 적은 모습 (영역 칩은 한 묶음) (-s pptx, 폭 820 초과)",
  slides: "Prism Slides 앱(slides.html): 모드 탭 없이 PPTX 화면만 (-s pptx)",
  "slides-keys": "Prism Slides 단축키 검사: 파일 탭·총괄 채팅·슬라이드 목록·오른쪽 패널을 누른 뒤와 한글 자판에서 단축키를 눌러 확인 (-s pptx; 실패하면 오류로 끝남)",
  "slides-home": "Prism Slides 첫 화면: 작업 폴더 고르기 (최근 폴더 목록 — 옮겨진 폴더는 흐리게, 폴더 열기·새 폴더 만들기)",
  "slides-team": "Prism Slides 팀 작업 화면 (-s slides-team): 총괄 대화(작업 카드 칩·보고) + 발표 미리보기에서 J1·J2가 각자 다른 장을 맡아 이름표 표시",
  "slides-live": "Prism Slides: AI(J1)가 저장하기 전에 새 장과 도형을 만드는 모습이 바로 보임 — 그 장으로 가서 바뀐 도형을 강조 (-s slides-team, --frames 로 여러 장)",
  "slides-ai": "Prism Slides 설정의 'AI 고르기' 카드: 총괄·작업자 AI 고르기 (-s slides-team)",
  "slides-versions": "Prism Slides 이전 버전 보기: 슬라이드를 지워 자동 저장 → AI가 파일을 바꿈 → 탭 오른쪽 클릭 '이전 버전 보기'에서 'AI가 바꾸기 전'을 골라 되돌린 뒤 다시 연 모습 (-s pptx; 중간 모습은 shots/slides-versions-pick.png)",
  "slides-tabs": "Prism Slides 작업 화면: '+' 메뉴에서 폴더의 자료(사진)를 열어 위쪽 탭이 늘어난 모습 (-s demo)",
  "pptx-mode": "PPTX 탭: 맨 위 PPTX 탭을 누른 뒤의 화면 (총괄 채팅 왼쪽, 발표 자료 편집 오른쪽; -s pptx)",
  "pptx-present": "PPTX 탭에서 '▶ 발표하기'를 눌러 전체 화면 발표를 연 뒤 → 로 한 장 넘긴 모습 (-s pptx)",
  "pptx-notes": "PPTX 탭 편집 화면 아래 '노트' 칸에 1장 노트를 적은 모습 (-s pptx)",
  "pptx-practice": "PPTX 탭에서 노트를 적고 '발표 연습'을 열어 → 로 한 장 넘기고 타이머가 흐른 모습 (큰 슬라이드·다음 장·노트·장별 시간; -s pptx)",
  "pptx-keys": "PPTX 탭 단축키 검사: 레이어 목록에서 고른 뒤 ⌘D·Delete·한글 자판 R·? 를 눌러 확인하고 도움말을 띄운 모습 (-s pptx; 실패하면 오류로 끝남)",
  "pptx-keys-ppt": "PPTX 탭 단축키 도움말에서 '파워포인트식'을 고른 모습 (-s pptx)",
  "pptx-text": "PPTX 글자 서식 칸: 글상자를 골라 글꼴·밑줄·취소선·번호·줄 간격 1.5·세로 가운데를 누른 모습 (-s pptx)",
  "keys-settings": "팀 설정의 '발표 자료 단축키' 칸 (피그마식 / 파워포인트식)",
  "pptx-pdf": "PPTX 탭에서 '파일 ▾ → PDF로 저장'을 눌러 PDF를 받은 뒤의 도구줄 (받은 PDF는 shots/에 저장; -s pptx)",
  "pptx-workarea": "PPTX 탭 슬라이드 밖 작업대: 왼쪽에 네모를 그리고, 오른쪽에 사진을 놓고, 하나는 슬라이드에 걸치게 옮긴 모습 (pptx·PDF도 shots/에 받음; -s pptx)",
  "pptx-work": "PPTX 작업대 동작 검사: 작업대에 그리기·클릭 선택·안팎으로 끌기·크기 조절·글 편집·고무줄 선택·마우스 자리에 붙여넣기·지우기를 차례로 눌러 확인 (-s pptx; 실패하면 오류로 끝남)",
  "pptx-style": "PPTX 탭 선·채우기 서식: 네모·별·선을 그려 점선·두께·투명도·그림자·화살표 끝을 넣고, 오른쪽 서식 칸을 보여준 모습 (-s pptx)",
  "pptx-shapes": "PPTX 탭 도형 모양 갤러리: 화살표·별·말풍선·하트를 골라 그린 뒤 '모양 ▾' 갤러리를 연 모습 (-s pptx)",
  "pptx-table": "PPTX 탭 표: '표 ▾'에서 4행×4열을 골라 넣고, 칸을 더블클릭해 글을 쓰고 Tab으로 옮겨 채운 뒤 오른쪽 '표' 패널 (-s pptx)",
  "pptx-table-grid": "PPTX 탭 '표 ▾' 격자에서 3행×5열을 가리킨 모습 (-s pptx)",
  "pptx-picture": "PPTX 탭 캔버스에 사진을 세 방법(끌어놓기·⌘V 붙여넣기·'사진' 버튼)으로 넣은 모습 (-s pptx)",
  "pptx-start": "PPTX 탭 시작 도우미: 발표 자료가 없을 때 한 줄·장수·분위기를 고른 모습 (-s history)",
  "pptx-drafting": "PPTX 탭 시작 도우미에서 '만들기'를 누른 뒤 진행 표시 (-s history)",
  "pptx-menu": "PPTX 탭 도구줄에서 '파일 ▾' 메뉴를 연 모습 (저장·pptx로 저장·불러오기·PDF로 저장; -s pptx)",
  "pptx-undo": "PPTX 탭 도구줄에서 되돌리기 옆 ▾ 메뉴(다시 하기·파일 한 단계 전으로)를 연 모습 (-s pptx)",
  "pptx-zoom-fit": "PPTX 캔버스 '맞춤 보기': 도형 선택(손잡이) + 영역① + 팀원 커서 이름표 (배율 비교용; -s pptx)",
  "pptx-zoom-50": "위와 같은 장면을 '보기 ▾ → 50%'로 (-s pptx)",
  "pptx-zoom-100": "위와 같은 장면을 '보기 ▾ → 100%'로 (-s pptx)",
  "pptx-zoom-200": "위와 같은 장면을 '보기 ▾ → 200%'로 (-s pptx)",
  "pptx-slides": "PPTX 왼쪽 슬라이드 목록: 위/아래/복제/새 장/지우기 버튼·Delete·⌘Z·오른쪽 클릭 메뉴를 차례로 눌러 장 수를 콘솔에 찍고, 메뉴를 연 모습 (-s pptx)",
  "pptx-cursor": "PPTX 탭 캔버스에서 팀원 둘의 커서(이름표)가 편집 중인 요소를 가리키고 강조한 모습 (-s pptx)",
  dashboard: "대시보드 화면 (-s dash-empty · dash-multi · dash-ai 로 상태를 고른다)",
  account: "계정 화면 (맨 아래에 지금 버전 표시)",
  "account-end": "계정 화면을 맨 아래까지 내린 모습",
  "install-old": "안내: 예전 Prism이 아직 켜져 있음",
  "install-newer": "안내: 지금 연 것이 예전 버전 (새 버전이 이미 켜져 있음)",
  "install-open": "안내: 다운로드 폴더의 예전 복사본을 열었음",
  "install-move": "안내: 설치 파일(DMG) 안에서 켜져 응용 프로그램 폴더로 옮기기",
  "install-replaced": "안내: 켜 둔 사이에 새 버전이 설치됨",
  draft: "대시보드 설명으로 만들기: 설명을 적고 '초안 만들기' 뒤 미리보기 (-s dash-draft)",
};

const HELP = `사용법: pnpm shot -- [옵션]

  -s, --scenario <이름>   시나리오 (기본 demo). --list 로 목록 확인
  --screen <목록>         화면, 쉼표로 여러 개 가능 (기본 office). ${Object.keys(SCREENS).join(" | ")}
  --browser <이름>        chromium(기본) | webkit (맥 앱 Tauri와 같은 엔진)
  -w, --width <px>        창 폭 (기본 1440). 1440 · 1100 · 390 등
  --height <px>           창 높이 (기본 900)
  --theme <light|dark>    테마 (기본 light)
  --frames <n>            연속 캡처 장수 (기본 1)
  --interval <ms>         연속 캡처 간격 (기본 350)
  --wait <ms>             화면이 뜬 뒤 기다리는 시간 (기본 1000)
  --scale <n>             화면 배율 (기본 2 = 레티나)
  --out <폴더>            저장 폴더 (기본 shots/, 저장소에 안 올라감)
  --name <이름>           파일 이름 앞부분 (기본 시나리오-화면-폭-테마)
  --perf <n>              오래 켜 둔 앱 흉내: 스냅샷을 n번 보내며 메모리·화면 요소·리스너·타이머·그리기 시간을 잰다
  --perf-gap <ms>         스냅샷 사이 간격 (기본 100, 실제 앱은 최대 400ms마다)
  --list                  시나리오·화면 목록을 보여주고 끝냄
  -h, --help              이 도움말`;

function parseArgs(argv) {
  const o = {
    scenario: "demo",
    screen: "office",
    width: 1440,
    height: 900,
    theme: "light",
    frames: 1,
    interval: 350,
    wait: 1000,
    scale: 2,
    out: path.join(ROOT, "shots"),
    name: "",
    perf: 0,
    perfGap: 100,
    browser: "chromium",
    list: false,
    help: false,
  };
  const map = { "-s": "scenario", "--scenario": "scenario", "-w": "width", "--width": "width", "--height": "height", "--theme": "theme", "--frames": "frames", "--interval": "interval", "--wait": "wait", "--scale": "scale", "--out": "out", "--screen": "screen", "--name": "name", "--perf": "perf", "--perf-gap": "perfGap", "--browser": "browser" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") o.help = true;
    else if (a === "--list") o.list = true;
    else if (a === "--") continue;
    else if (map[a]) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} 뒤에 값이 필요해요`);
      o[map[a]] = v;
    } else throw new Error(`모르는 옵션: ${a}\n\n${HELP}`);
  }
  for (const k of ["width", "height", "frames", "interval", "wait", "scale", "perf", "perfGap"]) o[k] = Number(o[k]);
  if (![o.width, o.height, o.frames, o.scale].every((n) => Number.isFinite(n) && n > 0)) throw new Error("폭·높이·장수·배율은 0보다 큰 숫자여야 해요");
  o.screens = o.screen.split(",").map((s) => s.trim()).filter(Boolean);
  return o;
}

function validate(o) {
  if (!SCENARIO_NAMES().includes(o.scenario)) throw new Error(`알 수 없는 시나리오 "${o.scenario}" (목록: pnpm shot -- --list)`);
  for (const s of o.screens) if (!SCREENS[s]) throw new Error(`알 수 없는 화면 "${s}" (사용 가능: ${Object.keys(SCREENS).join(", ")})`);
  if (!["light", "dark"].includes(o.theme)) throw new Error('--theme 은 "light" 또는 "dark"');
}

/** 비어 있는 포트 하나. 개발 서버가 다른 실행과 겹치지 않게 매번 새로 고른다. */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Playwright 전용 브라우저를 띄운다 (기본 chromium, --browser webkit 은 맥 앱과 같은 WebKit).
 *  없으면 한 번만 내려받는다 (시스템 브라우저는 쓰지 않는다). */
async function launchBrowser(kind = "chromium") {
  const engine = PW[kind];
  if (!engine) throw new Error(`모르는 브라우저: ${kind} (chromium · webkit)`);
  try {
    return await engine.launch({ headless: true });
  } catch (e) {
    if (!/Executable doesn't exist|playwright install/i.test(String(e))) throw e;
    console.log(`Playwright용 ${kind}이(가) 없어서 한 번만 내려받을게요…`);
    const cli = path.join(PW_DIR, "cli.js");
    const r = spawnSync(process.execPath, [cli, "install", kind], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`${kind} 설치에 실패했어요. 인터넷 연결을 확인해 주세요.`);
    return engine.launch({ headless: true });
  }
}

/** install-* 화면에서 백엔드(install_check)가 돌려줄 값 */
const INSTALL_ISSUES = {
  "install-old": { kind: "oldRunning", version: "0.3.9", other: "0.3.7", place: null },
  "install-newer": { kind: "newerRunning", version: "0.3.7", other: "0.3.9", place: "다운로드 폴더" },
  "install-open": { kind: "openInstalled", version: "0.3.7", other: "0.3.9", place: "다운로드 폴더" },
  "install-move": { kind: "move", version: "0.3.9", other: "0.3.7", place: "설치 파일(DMG) 안" },
  "install-replaced": { kind: "replaced", version: "0.3.8", other: "0.3.9", place: null },
};

/** /api/<명령> 요청에 가짜 팀 데이터로 답한다. 실제 백엔드(Tauri/원격 서버) 없이도 화면이 채워진다. */
function fakeApi(cmd, args, data) {
  // 대시보드 명령(웹·엑셀·슬랙·AI 보기·설계도)은 시나리오의 대시보드 목 데이터로 답한다
  if (/^(dashboard_|sheet_|web_|slack_|ai_)/.test(cmd)) return dashMock(data.dash, cmd, args);
  switch (cmd) {
    case "projects_list":
      return data.projects;
    case "folder_recent_list":
    case "folder_recent_touch":
    case "folder_recent_forget":
      return data.recentFolders ?? [];
    case "folder_docs_list":
      return data.folderDocs ?? [];
    case "team_get":
      return data.teams[args.projectId] ?? null;
    case "workspace_root":
      return "/tmp";
    case "prefs_get":
      return data.prefs;
    case "install_check":
      return data.install ?? null;
    // 권한 준비 창: 전체 디스크·화면 기록은 아직, 폴더는 한 번 물어본 적 없음
    case "perm_status":
      return { mac: true, screen: false, fullDisk: false };
    case "perm_ask_folders":
      return [{ id: "desktop", ok: true }, { id: "documents", ok: true }, { id: "downloads", ok: false }];
    case "perm_ask_screen":
      return false;
    case "prefs_set_coat": {
      const coats = { ...data.prefs?.coats };
      if (args.coat) coats[args.member] = args.coat;
      else delete coats[args.member];
      data.prefs = { ...data.prefs, coats };
      return data.prefs;
    }
    case "prefs_set_cat_name": {
      const catNames = { ...data.prefs?.catNames }; // 시나리오에 prefs가 없을 수도 있다
      if (args.name) catNames[args.member] = args.name;
      else delete catNames[args.member];
      data.prefs = { ...data.prefs, catNames };
      return data.prefs;
    }
    // 카드의 결과 (시나리오에 results가 없으면 빈 목록)
    case "task_files":
      return data.results?.[args.taskId]?.files ?? [];
    case "task_engine_files":
      return data.results?.[args.taskId]?.live ?? [];
    case "task_file":
      return data.results?.[args.taskId]?.page ?? "";
    case "task_file_stamp":
      // 파일이 있는 카드의 stamp는 늘 같다 (미리보기는 한 번만 불러온다)
      return data.results?.[args.taskId]?.live?.length ? "1" : "missing";
    case "task_file_bytes":
      return { b64: fs.readFileSync(path.join(ROOT, args.path)).toString("base64"), stamp: "1" };
    // 총괄 폴더의 발표자료.pptx (시나리오의 leadFile 파일이 있으면 있는 것)
    case "lead_file_stamp":
      if (data.leadB64) return data.leadStamp;
      return data.leadFile && fs.existsSync(path.join(ROOT, data.leadFile)) ? "1" : "missing";
    case "lead_file_bytes":
      if (args.path && args.path !== "발표자료.pptx") return { b64: fs.readFileSync(path.join(ROOT, "src-tauri/icons/prism-1024.png")).toString("base64"), stamp: "1" }; // 참고 자료(사진) 탭용 그림
      if (data.leadB64) return { b64: data.leadB64, stamp: data.leadStamp };
      return { b64: fs.readFileSync(path.join(ROOT, data.leadFile)).toString("base64"), stamp: "1" };
    // AI의 저장 전 복사본 (slides-live: playLive가 차례로 바꾼다)
    case "deck_live_read":
      return data.liveB64 ?? "";
    // 저장은 메모리에만 (stamp가 하나씩 오른다). 이전 버전 화면(slides-versions)이 쓴다
    case "lead_file_save":
      data.leadB64 = args.b64;
      data.leadStamp = String(Number(data.leadStamp ?? 1) + 1);
      return data.leadStamp;
    // 이전 버전 사본 (folders.rs의 keep_version을 메모리로 흉내 낸다: 같은 내용은 건너뛰고, 바깥 변경은 바로 전 사본을 'ai'로)
    case "slides_history_list":
      return (data.hist?.[args.name] ?? []).map(({ b64, ...v }) => v);
    case "slides_history_read": {
      const v = (data.hist?.[args.name] ?? []).find((x) => x.id === args.id);
      if (!v) throw new Error("그 버전을 찾을 수 없어요. 지워졌을 수 있어요");
      return v.b64;
    }
    case "slides_history_keep": {
      data.hist ??= {};
      const list = (data.hist[args.name] ??= []);
      if (list[0]?.b64 === args.b64) return null;
      let tag = args.tag;
      if (tag === "outside") {
        tag = list.length ? "ai-after" : "open";
        if (list[0] && list[0].tag !== "ai") list[0] = { ...list[0], tag: "ai", id: `${list[0].at}-ai.pptx` };
      }
      const at = Math.max(Date.now(), (list[0]?.at ?? 0) + 1);
      const v = { id: `${at}-${tag}.pptx`, at, tag, size: Math.round((args.b64.length * 3) / 4), b64: args.b64 };
      list.unshift(v);
      list.splice(50);
      return { id: v.id, at, tag, size: v.size };
    }
    case "task_diff":
      return `@@ -1,2 +1,2 @@\n-  font-size: 13px;\n+  font-size: 15px;\n   line-height: 1.5;`;
    case "task_merge_check": {
      const files = data.results?.[args.taskId]?.files.length;
      return files ? { into: "main", commits: 1, files } : null;
    }
    case "gacha_info":
      return GACHA_INFO;
    case "enhance_info":
      return ENHANCE_INFO;
    case "enhance_cat": {
      // 실제 규칙을 흉내 낸다: 최고 단계·잔액 부족이면 거절, 아니면 그 단계 가격을 뺀다. 결과는 시나리오의 enhanceNext
      const p = data.prefs;
      const from = p.enhance?.[args.coat] ?? 0;
      const step = ENHANCE_INFO.steps[from];
      if (!step) throw new Error("이미 최고 단계예요");
      if (p.churu < step.price) throw new Error(`츄르가 ${step.price - p.churu}개 모자라요 (강화 ${step.price}츄르, 있는 츄르 ${p.churu}개)`);
      const outcome = data.enhanceNext ?? "success";
      const to = { success: from + 1, keep: from, drop: Math.max(0, from - 1), reset: 0 }[outcome];
      data.prefs = { ...p, churu: p.churu - step.price, enhance: { ...p.enhance, [args.coat]: to } };
      return { coat: args.coat, success: outcome === "success", outcome, from, to, price: step.price, prefs: data.prefs };
    }
    case "gacha_pull": {
      // 실제 뽑기 규칙을 흉내 낸다: 다 모았으면 거절, 잔액이 모자라면 거절, 아니면 25츄르 차감 (중복 환급 없음)
      const p = data.prefs;
      const owned = GACHA_INFO.cats.every((c) => p.owned.includes(`cat:${c.id}`));
      if (owned) throw new Error("고양이를 모두 모았어요. 더 뽑을 고양이가 없어요");
      if (p.churu < GACHA_INFO.price) throw new Error(`츄르가 ${GACHA_INFO.price - p.churu}개 모자라요 (뽑기 ${GACHA_INFO.price}츄르, 있는 츄르 ${p.churu}개)`);
      const cat = data.gachaNext ?? "cat:calico";
      const isNew = !p.owned.includes(cat);
      data.prefs = { ...p, churu: p.churu - GACHA_INFO.price, owned: isNew ? [...p.owned, cat] : p.owned };
      return { cat, isNew, prefs: data.prefs };
    }
    case "accounts_list":
    case "batch_list":
    case "usage_get":
    case "models_list":
    case "cli_status":
    case "agent_transcript":
    case "git_changes":
      return [];
    case "knowledge_get":
      return "";
    default:
      return null;
  }
}

/** 이전 버전: 1장을 지워 자동 저장 → AI가 원래대로 바꿈(가짜) → 탭 오른쪽 클릭 '이전 버전 보기' → 'AI가 바꾸기 전'으로 되돌리기 */
async function trySlidesVersions(page, data) {
  const thumbs = page.locator("[data-slide-thumb]");
  await thumbs.first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800); // 처음 연 사본이 남을 때까지
  const before = await thumbs.count();
  await thumbs.nth(0).click();
  await page.keyboard.press("Delete");
  const dot = page.getByLabel(/저장 안 된 변경 있음/);
  await dot.waitFor({ timeout: 3000 }).then(() => console.log("편집 → 탭에 ● 표시"), () => console.log("편집 → ● 표시를 못 봤어요"));
  await dot.waitFor({ state: "detached", timeout: 8000 });
  console.log(`자동 저장됨 (● 사라짐) · ${before}장 → ${await thumbs.count()}장`);
  // 총괄(AI)이 파일을 원래 3장으로 되돌려 놓은 것처럼 바꾼다 (내 저장 직후 6초는 AI 변경으로 보지 않는다)
  await page.waitForTimeout(6500);
  data.leadB64 = fs.readFileSync(path.join(ROOT, data.leadFile)).toString("base64");
  data.leadStamp = "ai-1";
  await page.waitForTimeout(3800);
  const tags = () => (data.hist?.["발표자료.pptx"] ?? []).map((v) => v.tag).join(", ");
  console.log(`사본: ${tags()}`);
  const openDialog = async () => {
    await page.getByRole("tab", { name: /발표자료\.pptx/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "이전 버전 보기…" }).click();
    await page.getByRole("dialog", { name: "이전 버전 보기" }).waitFor();
  };
  await openDialog();
  const dialog = page.getByRole("dialog", { name: "이전 버전 보기" });
  await dialog.getByRole("button", { name: /AI가 바꾸기 전/ }).click();
  await dialog.getByRole("img").first().waitFor({ timeout: 8000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(ROOT, "shots", "slides-versions-pick.png") });
  console.log("고른 모습 → shots/slides-versions-pick.png");
  await dialog.getByRole("button", { name: "이 버전으로 되돌리기" }).click();
  await dialog.waitFor({ state: "detached", timeout: 8000 });
  console.log(`되돌림 → 사본: ${tags()}`);
  await openDialog();
  await page.waitForTimeout(1500);
}

/** 휴게실 시연 1: 소품을 끌어다 옮긴다 (휴게실 안의 정해 둔 자리로, 화면 비율로) */
async function arrangeLounge(page) {
  const lounge = await page.locator(".of-lounge").first().boundingBox();
  if (!lounge) return;
  const plan = [
    ["소파", 0.2, 0.66],
    ["캣타워", 0.13, 0.4],
    ["숨숨집", 0.82, 0.5],
  ];
  for (const [name, fx, fy] of plan) {
    const box = await page.locator(`[data-piece="${name}"]`).first().boundingBox();
    if (!box) continue;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(lounge.x + fx * lounge.width, lounge.y + fy * lounge.height, { steps: 12 });
    await page.mouse.up();
  }
}

/** 휴게실 시연 2: 쉬던 고양이를 마우스로 집어 든 채로 둔다 (버튼을 떼지 않아 들려 있는 모습이 남는다) */
async function liftLoungeCat(page) {
  // 고양이는 .of-cats에 있어서 휴게실 박스 안에 중심이 드는 쉬는 고양이만 고른다 (벽 쪽 고양이를 잡지 않게)
  const lounge = await page.locator(".of-lounge").first().boundingBox();
  if (!lounge) return;
  const lounging = page.locator(".of-cats .cr-mover").filter({ has: page.locator(".cr-pose-coffee, .cr-pose-sit, .cr-pose-sleep") });
  await lounging.first().waitFor({ timeout: 15000 }).catch(() => {});
  let body = null;
  for (let i = 0; i < (await lounging.count()); i++) {
    const b = await lounging.nth(i).locator(".critter").boundingBox().catch(() => null);
    if (!b) continue;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    if (cx > lounge.x && cx < lounge.x + lounge.width && cy > lounge.y && cy < lounge.y + lounge.height) {
      body = b;
      break;
    }
  }
  if (!body) return;
  const x = body.x + body.width / 2;
  const y = body.y + body.height * 0.6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 90, { steps: 14 });
}

/** 지금 들려 있는 고양이와 모든 고양이의 화면 위 발 위치 */
const catsNow = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".of-cats .cr-mover:not(.cr-leaving)")].map((m) => {
      const r = m.querySelector(".critter").getBoundingClientRect();
      const f = m.getBoundingClientRect();
      const lounge = document.querySelector(".of-lounge").getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height * 0.6;
      return { id: m.dataset.critter, held: !!m.querySelector(".cr-pose-lift"), x, y, fx: f.left, fy: f.top, h: r.height, w: r.width, left: r.left, top: r.top, inLounge: x > lounge.left && x < lounge.right && y > lounge.top && y < lounge.bottom };
    }),
  );

/** 고양이 하나를 (px, py)에서 눌러 끌어 보고, 그 고양이가 제자리에서 바로 들렸는지 본다. 놓기 전에 shot을 부른다 */
async function grabOnce(page, id, where, at, shot) {
  const dx = 30;
  const dy = -50;
  const before = (await catsNow(page)).find((c) => c.id === id);
  const [px, py] = at ? at(before) : [before.x, before.y];
  // 허락 말풍선이 덮은 자리를 누르면 말풍선이 눌려야 한다 (뒤의 고양이를 집지 않는다)
  const covered = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".of-ask"), [px, py]);
  await page.mouse.move(px, py);
  // 걷는 중인 고양이는 계속 움직이니, 누른 바로 그 순간의 발 위치를 화면 안에서 적어 둔다
  await page.evaluate((id) => {
    window.addEventListener(
      "pointerdown",
      () => {
        const r = document.querySelector(`.of-cats [data-critter="${id}"]`).getBoundingClientRect();
        window.__pressed = { fx: r.left, fy: r.top };
      },
      { capture: true, once: true },
    );
  }, id);
  await page.mouse.down();
  const pressed = await page.evaluate(() => window.__pressed);
  await page.mouse.move(px + dx, py + dy, { steps: 3 });
  await page.waitForTimeout(80);
  const all = await catsNow(page);
  const held = all.filter((c) => c.held);
  const me = all.find((c) => c.id === id);
  // 들린 고양이의 발은 누른 순간의 자리에서 마우스가 움직인 만큼만 옮겨 가야 한다
  const off = Math.hypot(me.fx - (pressed.fx + dx), me.fy - (pressed.fy + dy));
  const ok = covered ? held.length === 0 : held.length === 1 && held[0].id === id && off <= 4;
  const got = held.map((c) => c.id).join(",") || "없음";
  console.log(`  ${ok ? "OK  " : "FAIL"} ${where.padEnd(14)} 누름=${id}  들림=${got}  ${covered ? "(말풍선에 덮임: 안 들려야 정상)" : `어긋남=${off.toFixed(0)}px`}`);
  await shot?.();
  await page.mouse.up();
  return ok;
}

/** 고양이 잡기 검사: 책상 → 휴게실 → 걸어가는 중 → 발끝 */
async function grabCats(page, o) {
  await page.locator(".of-cats .cr-mover").first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(9000); // 다들 자리에 앉을 때까지
  const results = [];
  let n = 0;
  const shot = (tag) => () => page.screenshot({ path: path.join(o.out, `grab-${o.width}-${tag}-${++n}.png`) });
  const first = await catsNow(page);
  // 허락을 묻는 고양이는 답을 기다리느라 들리지 않는다 (원래 동작)
  const asking = await page.evaluate(() => [...document.querySelectorAll(".of-cats .cr-mover")].filter((m) => m.querySelector(".cr-block")).map((m) => m.dataset.critter));
  for (const c of first) {
    if (asking.includes(c.id)) continue;
    await page.waitForTimeout(2600); // 앞서 놓은 고양이가 제자리로 돌아갈 때까지
    const now = (await catsNow(page)).find((x) => x.id === c.id);
    await page.locator(`.of-cats [data-critter="${c.id}"]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
    results.push(await grabOnce(page, c.id, now.inLounge ? "휴게실" : "책상 구역", null, shot(now.inLounge ? "lounge" : "desk")));
  }
  // 책상 고양이: 끌지 않고 누르기만 하면 "귀찮아요" (책상 화면은 안 열림), 끌었다 놓으면 제 자리로 돌아간다
  const bare = await page.evaluate(
    (ids) =>
      ids.filter((id) => {
        const el = document.querySelector(`.of-cats [data-critter="${id}"] .critter`);
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return !document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.6)?.closest(".of-ask");
      }),
    first.filter((c) => !c.inLounge && !asking.includes(c.id)).map((c) => c.id),
  );
  const seatId = bare[0];
  if (seatId) {
    await page.waitForTimeout(2600);
    const mover = page.locator(`.of-cats [data-critter="${seatId}"]`);
    await mover.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const seatAt = await mover.getAttribute("style");
    const c = (await catsNow(page)).find((x) => x.id === seatId);
    await page.mouse.click(c.x, c.y);
    await page.waitForTimeout(150);
    const grumbled = (await mover.textContent()).includes("귀찮아요") && (await page.evaluate(() => window.__app.getState().view.name)) === "main";
    console.log(`  ${grumbled ? "OK  " : "FAIL"} 책상 고양이 누르기만: "귀찮아요", 화면 그대로`);
    await page.waitForTimeout(1700);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 150, c.y + 120, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(3500);
    const style = await mover.getAttribute("style");
    const at = (v) => v.match(/translate3d\([^)]*\)/)[0];
    const back = at(style) === at(seatAt);
    console.log(`  ${back ? "OK  " : "FAIL"} 책상 고양이 놓기: 제 자리로 돌아감`);
    results.push(grumbled, back);
  }
  // 발끝(그림 칸 아래쪽)을 눌러도 잡혀야 한다
  await page.waitForTimeout(2600);
  const rest = (await catsNow(page)).find((c) => c.inLounge);
  if (rest) await page.locator(`.of-cats [data-critter="${rest.id}"]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
  if (rest) results.push(await grabOnce(page, rest.id, "휴게실 발끝", (c) => [c.x, c.top + c.h * 0.95]));
  // 책상에서 휴게실로 걸어가는 중인 고양이: 일하던 고양이를 쉬게 한다
  await page.waitForTimeout(2600);
  const walker = await page.evaluate(() => {
    const app = window.__app;
    for (const [pid, team] of Object.entries(app.getState().teams)) {
      const a = team.agents.find((x) => x.role === "worker" && x.status === "work");
      if (!a) continue;
      app.setState((s) => ({ teams: { ...s.teams, [pid]: { ...team, agents: team.agents.map((x) => (x.id === a.id ? { ...x, status: "wait" } : x)) } } }));
      return `${pid}:${a.role}:${a.name}`;
    }
    return null;
  });
  if (walker) {
    await page.waitForTimeout(700);
    await page.locator(`.of-cats [data-critter="${walker}"]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
    results.push(await grabOnce(page, walker, "걸어가는 중", null, shot("walking")));
  }
  results.push(...(await dragRooms(page, o, shot)));
  const failed = results.filter((r) => !r).length;
  console.log(`  고양이 잡기: ${results.length - failed}/${results.length} 성공`);
  if (failed) throw new Error(`고양이 잡기 ${failed}건 실패`);
}

/** 놀이방 끌기 검사: 놀이방 안에서, 놀이방 → 휴게실, 휴게실 → 놀이방. 놓은 뒤 그 방에 남아 있어야 한다.
 *  (성격에 따라 순순히 앉거나 "하악!" 하고 같은 방 안에서 달아난다: 어느 쪽이든 놓은 방이어야 한다) */
async function dragRooms(page, o, shot) {
  const size = page.viewportSize();
  // 두 방이 한 화면에 들어오게 잠깐 키운다 (좁은 화면은 위아래로 놓인다)
  await page.setViewportSize({ width: size.width, height: 1800 });
  await page.waitForTimeout(1500);
  await page.locator(".of-playroom").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(1500);
  /** 고양이 발이 있는 방 */
  const roomOf = (id) =>
    page.evaluate((id) => {
      const f = document.querySelector(`.of-cats [data-critter="${id}"]`).getBoundingClientRect();
      for (const [name, sel] of [["놀이방", ".of-playroom"], ["휴게실", ".of-lounge"]]) {
        const r = document.querySelector(sel).getBoundingClientRect();
        if (f.left >= r.left && f.left <= r.right && f.top >= r.top && f.top <= r.bottom + 12) return name;
      }
      return "방 밖";
    }, id);
  const results = [];
  const used = new Set();
  const plan = [
    ["놀이방", "놀이방"],
    ["놀이방", "휴게실"],
    ["휴게실", "놀이방"],
    ["휴게실", "휴게실"],
  ];
  for (const [from, to] of plan) {
    await page.waitForTimeout(2600);
    let id = null;
    for (const c of await catsNow(page)) if (!used.has(c.id) && (await roomOf(c.id)) === from) id ??= c.id;
    // 처음 보는 고양이가 없으면 이미 옮겨 본 고양이도 쓴다
    for (const c of await catsNow(page)) if ((await roomOf(c.id)) === from) id ??= c.id;
    if (!id) {
      console.log(`  FAIL ${from} → ${to}: ${from}에 고양이가 없음`);
      results.push(false);
      continue;
    }
    used.add(id);
    const c = (await catsNow(page)).find((x) => x.id === id);
    const room = await page.locator(to === "놀이방" ? ".of-playroom" : ".of-lounge").boundingBox();
    // 같은 방 안에서는 방 반대쪽으로 옮긴다
    const fx = c.x < room.x + room.width / 2 ? 0.72 : 0.28;
    const tx = room.x + room.width * fx;
    const ty = room.y + room.height * 0.7;
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(tx, ty, { steps: 10 });
    await page.waitForTimeout(120);
    const lifted = (await catsNow(page)).find((x) => x.id === id).held;
    const tag = `${from === "놀이방" ? "play" : "lounge"}-to-${to === "놀이방" ? "play" : "lounge"}`;
    await shot(`${tag}-drag`)();
    await page.mouse.up();
    // 달아나는 고양이도 도착할 만큼 (놓인 고양이는 이보다 오래 그 방에 남는다)
    await page.waitForTimeout(6000);
    const now = await roomOf(id);
    const ok = lifted && now === to;
    console.log(`  ${ok ? "OK  " : "FAIL"} ${from} → ${to}  ${id}  놓은 뒤 6초: ${now}`);
    await shot(`${tag}-after`)();
    results.push(ok);
  }
  await page.setViewportSize(size);
  return results;
}

/** 털색 메뉴 시연: 휴게실에서 쉬는 고양이 하나를 (없으면 아무 고양이나) 우클릭한다 */
async function rightClickCat(page) {
  const cats = page.locator(".of-cats .cr-mover .critter[data-coat-key]");
  await cats.first().waitFor({ timeout: 15000 });
  // 걸어가는 중이면 자리가 바뀌니 앉을 때까지 기다린다
  await page.waitForTimeout(2500);
  const resting = page.locator(".of-cats .critter[data-coat-key].cr-pose-coffee, .of-cats .critter[data-coat-key].cr-pose-sit, .of-cats .critter[data-coat-key].cr-pose-sleep");
  const box = await ((await resting.count()) ? resting : cats).first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.65, { button: "right" });
  await page.getByRole("menu").waitFor({ timeout: 5000 });
  return box;
}

/** 이름 바꾸기 시연: 휴게실 고양이의 메뉴에서 이름을 적는다 */
async function renameCat(page, screen) {
  const cats = page.locator(".of-cats .cr-mover .critter[data-coat-key]");
  if (screen === "name-hold") {
    // 터치(CDP)로 길게 누른다: 손가락을 뗀 뒤에도 메뉴가 남고 작업 화면이 열리지 않아야 한다
    await cats.first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(2500);
    const box = await cats.first().boundingBox();
    const touch = await page.context().newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height * 0.65 }] });
    await page.waitForTimeout(800);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(400);
    const view = await page.evaluate(() => window.__app.getState().view.name);
    if (!(await page.getByRole("menu").isVisible()) || view !== "main") throw new Error(`길게 누르기 실패 (화면: ${view})`);
    console.log("  OK   길게 눌러 메뉴 열림");
    return;
  }
  await rightClickCat(page);
  const key = await page.getByRole("menu").getAttribute("aria-label");
  await page.getByRole("menuitem", { name: "이름 바꾸기" }).click();
  if (screen === "name-edit") return page.getByRole("textbox", { name: "새 이름" }).fill("콩떡이");
  const input = page.getByRole("textbox", { name: "새 이름" });
  if (screen === "name-long") {
    await input.fill("아주아주긴고양이이름이에요");
    await input.press("Enter");
    return page.getByRole("alert").waitFor({ timeout: 5000 });
  }
  // Esc는 입력만 취소한다
  await input.fill("취소할 이름");
  await input.press("Escape");
  await page.getByRole("menuitem", { name: "이름 바꾸기" }).click();
  await input.fill("콩떡이");
  await input.press("Enter");
  await page.getByRole("menu").waitFor({ state: "detached", timeout: 5000 });
  const tag = page.locator(".of-cats .cr-name, .of-plate").filter({ hasText: "콩떡이" });
  await tag.first().waitFor({ timeout: 5000 });
  console.log(`  OK   이름표에 반영됨 (${key})`);
  if (screen === "name-menu") {
    // 같은 고양이를 다시 고른다 (휴게실 고양이는 이름표가 없어 메뉴 이름으로 확인한다)
    await rightClickCat(page);
    await page.getByRole("menu", { name: "콩떡이 이름·털색 바꾸기" }).waitFor({ timeout: 5000 });
    await page.getByRole("menuitem", { name: "원래 이름으로" }).waitFor({ timeout: 5000 });
  }
}

/** '새 창으로 열기'를 눌러 뜬 창에서 넘기기·원본 크기를 확인하고, 첫 장(화면 맞춤)으로 돌려 그 창을 돌려준다 */
async function openShotWindow(page) {
  const [win] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: /새 창으로 열기$/ }).first().click()]);
  const image = (n) => win.getByRole("img", { name: `바뀐 화면 캡처 ${n}` }).waitFor({ timeout: 15000 });
  await win.setViewportSize(page.viewportSize());
  await image(1);
  await win.keyboard.press("ArrowRight");
  await image(2);
  await win.getByRole("button", { name: "이전 캡처" }).click();
  await image(1);
  await win.getByRole("button", { name: "원본 크기" }).click();
  const full = await win.locator("img").evaluate((el) => el.width === el.naturalWidth);
  if (!full) throw new Error("원본 크기로 보이지 않아요");
  await win.getByRole("button", { name: "화면 맞춤" }).click();
  const fits = await win.locator("img").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight && el.getBoundingClientRect().right <= innerWidth);
  if (!fits) throw new Error("화면에 맞춰지지 않아요");
  console.log("  OK   새 창: 넘기기(→·이전) · 원본 크기 · 화면 맞춤");
  return win;
}

/** 화면마다 앱을 여는 동작. 새로 열 때마다 호출된다 (이전 화면의 탭 선택 등이 남지 않게). */
/**
 * slides-live: J1(AI)이 저장하기 전에 4장을 새로 만들고 글상자·도형을 하나씩 더한다. 매번 복사본을
 * deck_live_read에 두고 deck-live://update를 이벤트 소켓으로 보낸다 (src-tauri/src/live_deck.rs 흉내).
 */
async function playLive(page, wsOf, data) {
  await page.getByRole("region", { name: "발표 자료 편집" }).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: /레이어/ }).first().waitFor({ timeout: 5000 }).catch(() => undefined);
  const { JSDOM } = await import("jsdom");
  const win = new JSDOM("").window;
  globalThis.DOMParser ??= win.DOMParser;
  globalThis.XMLSerializer ??= win.XMLSerializer;
  const { Deck, EMU_PT } = await import("../src/engines/pptx/model.ts");
  const d = Deck.open(new Uint8Array(fs.readFileSync(path.join(ROOT, data.leadFile))));
  const pt = (x, y, w, h) => ({ x: x * EMU_PT, y: y * EMU_PT, w: w * EMU_PT, h: h * EMU_PT });
  const at = d.duplicateSlide(d.slides().length - 1, true);
  const steps = [
    () => {
      const id = d.addShape(at, "rect", pt(60, 40, 840, 90), "앞으로의 계획");
      d.setFill(at, id, "#EEF0FF");
      return id;
    },
    () => {
      const id = d.addShape(at, "roundRect", pt(60, 170, 260, 300), "1분기 출시");
      d.setFill(at, id, "#F5B301");
      return id;
    },
    () => {
      const id = d.addShape(at, "roundRect", pt(350, 170, 260, 300), "2분기 해외 진출");
      d.setFill(at, id, "#7FB2E5");
      return id;
    },
  ];
  const projectId = await page.evaluate(() => window.__app.getState().projectId);
  for (const step of steps) {
    const id = step();
    data.liveB64 = Buffer.from(d.save()).toString("base64");
    const ws = wsOf();
    if (!ws) throw new Error("앱이 이벤트 소켓을 열지 않았어요");
    const payload = { projectId, agentId: "j1", lead: true, doc: "발표자료.pptx", slide: at, shapes: [id], slides: d.slides().length, at: Date.now() };
    ws.send(JSON.stringify({ event: "deck-live://update", payload }));
    await page.waitForTimeout(700);
  }
}

async function openScreen(page, screen, o, data) {
  const narrow = o.width <= 820;
  const phoneTab = (label) => page.getByRole("tablist", { name: "화면" }).getByRole("tab", { name: new RegExp(`^${label}(\\s*\\d+)?$`) }); // "사무실 1": a badge may follow
  const focus = data.focus;
  await page.evaluate(
    ({ screen, focus, dark, edit }) => {
      const app = window.__app;
      const set = { dark, critters: true, error: null, dashboardOpen: screen === "dashboard" || screen === "draft" };
      if (screen === "home" || screen === "slides-home") set.view = { name: "home" };
      else if (screen === "slides-tabs") Object.assign(set, { view: { name: "main" }, projectId: focus });
      else if (screen === "agent") {
        const agents = window.__app.getState().teams?.[focus]?.agents ?? [];
        const a = agents.find((x) => x.stuck) ?? agents.find((x) => x.role === "worker");
        if (a) Object.assign(set, { view: { name: "agent", id: a.id }, projectId: focus });
      } else if (screen === "settings" || screen === "slides-ai" || screen === "keys-settings" || screen.startsWith("perms")) Object.assign(set, { view: { name: "settings" }, projectId: focus });
      else Object.assign(set, { view: { name: "main" }, projectId: focus ?? app.getState().projectId });
      app.setState(set);
      if (screen === "edit" && edit) window.__openEdit(edit.projectId, edit.taskId, edit.path);
    },
    { screen, focus, dark: o.theme === "dark", edit: data.edit },
  );
  await page.waitForTimeout(150);
  if (screen === "today" && !narrow) await page.getByRole("tab", { name: "📅 오늘" }).click();
  if (narrow) {
    if (screen === "office" || screen === "team") await phoneTab("사무실").click();
    if (screen === "today") await phoneTab("오늘").click();
    if (screen === "board") await phoneTab("보드").click();
    if (screen === "chat") await phoneTab("총괄").click();
  }
  if (screen === "slides" || screen === "slides-keys") await page.getByRole("region", { name: "발표 자료 편집" }).waitFor({ timeout: 5000 });
  if (screen === "slides-home") await page.getByRole("heading", { name: "어느 작업 폴더에서 일할까요?" }).waitFor({ timeout: 5000 });
  if (screen === "slides-team") {
    // 팀 작업 화면: 발표 자료가 뜬 뒤, 작업자 J1(1~2장)·J2(3장)의 편집 흔적(가짜 커서)을 보낸다
    await page.getByRole("region", { name: "발표 자료 편집" }).waitFor({ timeout: 5000 });
    await page.waitForFunction(() => typeof window.__demoCursorEvent === "function");
    await page.evaluate(() => {
      const projectId = window.__app.getState().projectId;
      const ev = (agentId, name, input, tool) => ({ projectId, agentId, name, phase: "start", call: { engine: "deckcraft", tool, input } });
      window.__demoCursorEvent(ev("j1", "J1", { index: 1, id: 3, text: "편집 중" }, "shape.setText"));
      window.__demoCursorEvent(ev("j2", "J2", { index: 2, id: 4, fill: "#F5B301" }, "shape.set"));
    });
    await page.waitForTimeout(900);
  }
  if (screen === "slides-ai") await page.getByText("AI 고르기", { exact: true }).first().waitFor({ timeout: 10000 });
  if (screen === "slides-tabs") {
    await page.getByRole("button", { name: "+", exact: true }).click();
    await page.getByRole("menuitem", { name: /제품 사진/ }).click();
    await page.getByRole("tab", { name: /제품 사진/ }).waitFor({ timeout: 5000 });
  }
  if (screen === "slides-keys") await trySlidesShortcuts(page);
  if (screen === "slides-versions") await trySlidesVersions(page, data);
  // 총괄 채팅 입력칸에 '/'를 치면 명령 목록 팝업 (T-293)
  if (screen === "chat-command") {
    await page.getByRole("textbox", { name: /총괄에게 지시하기/ }).first().click({ timeout: 5000 });
    await page.keyboard.type("/");
    await page.getByRole("listbox", { name: "명령 목록" }).waitFor({ timeout: 5000 });
  }
  if (screen === "mode-menu" || screen.startsWith("pptx-")) {
    // 맨 위 작업 모드 탭 (기본 · PPTX)
    const tabs = page.getByRole("tablist", { name: "작업 모드" });
    await tabs.waitFor();
    if (screen.startsWith("pptx-")) {
      await tabs.getByRole("tab", { name: /PPTX/ }).click();
      // 폭이 좁으면 미리보기 탭으로 간 뒤에 기다린다 (그 전엔 영역이 숨어 있다)
      if (narrow) await page.getByRole("tabpanel", { name: "PPTX 탭" }).getByRole("tablist", { name: "화면" }).getByRole("tab", { name: "미리보기" }).click();
      await page.getByRole("region", { name: "발표 자료 편집" }).waitFor({ timeout: 5000 });
    }
    if (screen === "pptx-cursor") {
      // 가짜 커서 이벤트 (AgentCursors.__demoCursorEvent, 개발 서버에서 window에 붙는다)
      await page.waitForFunction(() => typeof window.__demoCursorEvent === "function");
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        const projectId = window.__app.getState().projectId;
        const ev = (agentId, name, input, tool, phase = "start") => ({ projectId, agentId, name, phase, call: { engine: "deckcraft", tool, input } });
        const send = (e) => window.__demoCursorEvent(e);
        // W1: 클릭(색 바꾸기) → 끌어 옮기기 → 크기 조절이 한꺼번에 몰려 온다 (줄 세워 차례로 보여야 한다)
        const fill = ev("w1", "W1", { index: 0, id: 4, fill: "#F5B301" }, "shape.set");
        const move = ev("w1", "W1", { index: 0, id: 4, x: 120, y: 80 }, "shape.move");
        const size = ev("w1", "W1", { index: 0, id: 4, w: 300, h: 120 }, "shape.resize");
        send(fill);
        send({ ...fill, phase: "end" });
        send(move);
        send({ ...move, phase: "end" });
        send(size);
        // W2: 글자 입력 (글상자 안에 깜빡이는 커서)
        send(ev("w2", "W2", { index: 2, id: 3, text: "향후 계획" }, "shape.setText"));
      });
      await page.waitForTimeout(o.frames > 1 ? 200 : 2600);
    }
    if (screen === "pptx-slides") {
      // 슬라이드 목록 기본 동작 점검: 버튼 다섯 개, Delete, ⌘Z, ⇧클릭 여러 장, 오른쪽 클릭 메뉴
      await page.getByRole("button", { name: "영역 지정" }).waitFor({ timeout: 20000 });
      const list = page.locator("[data-slide-thumb]");
      const titles = async () => (await list.evaluateAll((els) => els.map((e) => e.getAttribute("data-slide-thumb") + ":" + (e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 12)))).join(" | ");
      const step = async (name, fn) => {
        try { await fn(); await page.waitForTimeout(150); console.log(`${name} → ${await list.count()}장 · ${await titles()}`); }
        catch (e) { console.log(`${name} → 실패: ${String(e).split("\n")[0]}`); }
      };
      const btn = (n) => page.locator("aside").getByRole("button", { name: n, exact: true });
      await step("처음", async () => {});
      await step("1장 고르고 아래로", async () => { await list.nth(0).click(); await btn("아래로").click(); });
      await step("위로", async () => { await btn("위로").click(); });
      await step("복제", async () => { await btn("복제").click(); });
      await step("빈 슬라이드", async () => { await btn("빈 슬라이드").click(); });
      await step("삭제 버튼", async () => { await btn("삭제").click(); });
      await step("⌘Z", async () => { await page.keyboard.press("Meta+z"); });
      await step("2장 고르고 Delete", async () => { await list.nth(1).click(); await page.keyboard.press("Delete"); });
      await step("⌘Z", async () => { await page.keyboard.press("Meta+z"); });
      await step("1장+⇧3장 고르고 Backspace", async () => { await list.nth(0).click(); await list.nth(2).click({ modifiers: ["Shift"] }); await page.keyboard.press("Backspace"); });
      await step("⌘Z", async () => { await page.keyboard.press("Meta+z"); });
      await step("1장 ⌘2장 고르고 ⌘D", async () => { await list.nth(0).click(); await list.nth(1).click({ modifiers: ["Meta"] }); await page.keyboard.press("Meta+d"); });
      await step("⌘Z", async () => { await page.keyboard.press("Meta+z"); });
      await step("1장을 3장 뒤로 끌기", async () => { await list.nth(0).dragTo(list.nth(2), { targetPosition: { x: 20, y: 60 } }); });
      await step("⌘Z", async () => { await page.keyboard.press("Meta+z"); });
      await step("2장 오른쪽 클릭 → 지우기", async () => { await list.nth(1).click({ button: "right" }); await page.getByRole("menuitem", { name: /지우기/ }).click(); });
      await step("⌘Z", async () => { await page.keyboard.press("Meta+z"); });
      await list.nth(1).click({ button: "right" });
      await page.waitForTimeout(200);
    }
    if (screen.startsWith("pptx-zoom-")) {
      // 배율이 달라도 손잡이·테두리·번호·이름표가 같은 화면 크기로 보이는지 비교하는 장면
      await page.getByRole("button", { name: "영역 지정" }).waitFor({ timeout: 20000 });
      const label = await page.getByText("슬라이드 1", { exact: true }).first().boundingBox();
      const sx = label.x;
      const sy = label.y + label.height + 6;
      await page.getByRole("button", { name: "영역 지정" }).click();
      await page.mouse.move(sx + 20, sy + 70);
      await page.mouse.down();
      await page.mouse.move(sx + 150, sy + 110, { steps: 6 });
      await page.mouse.up();
      // 슬라이드 1의 제목 글상자를 고른다 (영역을 잡으면 선택이 풀리니 그 뒤에) (왼쪽 요소 목록에서)
      await page.locator("aside").getByText("회사 소개 발표", { exact: true }).last().click();
      await page.waitForFunction(() => typeof window.__demoCursorEvent === "function");
      await page.evaluate(() => {
        const projectId = window.__app.getState().projectId;
        window.__demoCursorEvent({ projectId, agentId: "w1", name: "W1", phase: "start", call: { engine: "deckcraft", tool: "shape.set", input: { index: 0, id: 3, fill: "#F5B301" } } });
      });
      const z = screen.slice("pptx-zoom-".length);
      await page.getByRole("button", { name: "보기", exact: true }).click();
      await page.getByRole("menuitem", { name: z === "fit" ? /맞춤 보기/ : `${z}%` }).click();
      // 영역 ①이 캔버스 왼쪽 위에 오도록 휠로 옮긴다 (배율만 다르고 같은 자리를 비교)
      await page.waitForTimeout(300);
      const cv = await page.locator("[data-region]").first().evaluate((el) => {
        const c = el.closest(".relative.size-full").getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return { cx: c.x + c.width / 2, cy: c.y + c.height / 2, dx: r.x - (c.x + 60), dy: r.y - (c.y + 80) };
      });
      await page.locator("[data-region]").first().evaluate((el, d) => {
        el.closest(".relative.size-full").dispatchEvent(new WheelEvent("wheel", { deltaX: d.dx, deltaY: d.dy, bubbles: true, cancelable: true }));
      }, cv);
      await page.mouse.move(5, 5);
      await page.waitForTimeout(1200);
      const m = await page.evaluate(() => {
        const pick = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return `${Math.round(r.width * 10) / 10}x${Math.round(r.height * 10) / 10}`; };
        return { handle: pick("[data-handle]"), nametag: [...document.querySelectorAll("span,div")].filter((e) => e.textContent === "W1" && !e.children.length).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; })[0], badge: pick("[data-region] > span"), remove: pick("[data-region] > button") };
      });
      console.log(`배율 ${z}: 손잡이 ${m.handle} · 이름표 ${m.nametag} · 번호 ${m.badge} · × ${m.remove}`);
    }
    if (screen === "pptx-present") {
      await page.getByRole("button", { name: /발표하기/ }).click({ timeout: 20000 });
      const show = page.getByRole("dialog", { name: "슬라이드 발표" });
      await show.waitFor();
      // Esc로 끝나는지 보고, '이 장부터'로 다시 열어 한 장 넘긴다
      await page.keyboard.press("Escape");
      await show.waitFor({ state: "detached", timeout: 5000 });
      console.log("발표: Esc로 닫힘 확인");
      await page.getByRole("button", { name: "발표 더 보기" }).click();
      await page.getByRole("menuitem", { name: /이 장부터/ }).click();
      await show.waitFor();
      await page.keyboard.press("ArrowRight");
      await page.mouse.move(10, 10);
    }
    if (screen === "pptx-notes" || screen === "pptx-practice") {
      const notes = page.getByRole("textbox", { name: /발표자 노트/ });
      await notes.waitFor({ timeout: 20000 });
      await notes.fill("인사하고 회사를 한 줄로 소개하기\n- 올해 목표 숫자를 먼저 말하기\n- 질문은 끝에 받기");
      await notes.blur();
      if (screen === "pptx-practice") {
        // 버튼으로 열고 Esc로 닫은 뒤, ⌘⏎로 다시 연다
        await page.getByRole("button", { name: "발표 연습" }).click({ timeout: 20000 });
        const view = page.getByRole("dialog", { name: "발표 연습" });
        await view.waitFor();
        await page.keyboard.press("Escape");
        await view.waitFor({ state: "detached", timeout: 5000 });
        console.log("발표 연습: Esc로 닫힘 확인");
        await page.locator("body").click({ position: { x: 1, y: 1 } }).catch(() => {});
        await page.keyboard.press("Meta+Enter");
        await view.waitFor();
        console.log("발표 연습: ⌘⏎로 열림 확인");
        const first = await view.locator("[data-presenter-notes]").innerText();
        if (!first.includes("올해 목표")) throw new Error(`발표 연습에 노트가 안 보여요: ${first}`);
        await page.waitForTimeout(1600);
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowLeft");
        await page.waitForTimeout(2200);
        const t = await view.locator("[data-timer]").innerText();
        if (t === "0:00") throw new Error("타이머가 흐르지 않아요");
        console.log(`발표 연습: 넘기기·타이머 확인 (${t})`);
        await page.keyboard.press("ArrowLeft");
        await page.waitForTimeout(400);
      }
    }
    if (screen === "pptx-pdf") {
      // 브라우저에선 PDF가 내려받기로 온다: shots/ 에 저장해 둔다
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.getByRole("button", { name: "파일", exact: true }).click({ timeout: 20000 }).then(() => page.getByRole("menuitem", { name: /PDF로 저장/ }).click())]);
      const file = path.join(o.out, `${o.name || o.scenario}-${dl.suggestedFilename()}`);
      await dl.saveAs(file);
      console.log(`PDF 저장: ${file}`);
    }
    if (screen === "pptx-picture") await insertPictures(page);
    if (screen === "pptx-workarea") await useWorkArea(page, o);
    if (screen === "pptx-shapes") await drawPresetShapes(page);
    if (screen === "pptx-style") await styleShapes(page);
    if (screen === "pptx-table" || screen === "pptx-table-grid") await makeTable(page, screen === "pptx-table-grid");
    if (screen === "pptx-work") await tryWorkArea(page);
    if (screen === "pptx-keys" || screen === "pptx-keys-ppt") await tryShortcuts(page, screen === "pptx-keys-ppt");
    if (screen === "pptx-text") await tryTextFormat(page);
    if (screen === "pptx-menu") {
      await page.getByRole("button", { name: "파일", exact: true }).click({ timeout: 20000 });
      await page.getByRole("menu", { name: "파일" }).waitFor();
    }
    if (screen === "pptx-undo") {
      await page.getByRole("button", { name: "되돌리기 더 보기" }).click({ timeout: 20000 });
      await page.getByRole("menu", { name: "되돌리기 더 보기" }).waitFor();
    }
    if (screen === "pptx-start" || screen === "pptx-drafting") {
      const form = page.getByRole("form", { name: "발표 자료 시작 도우미" });
      await form.waitFor({ timeout: 10000 });
      await form.getByRole("textbox", { name: "만들 발표 자료 한 줄 설명" }).fill("10장짜리 회사 소개");
      await form.getByRole("radio", { name: "10장" }).click();
      await form.getByRole("radio", { name: "깔끔한" }).click();
      if (screen === "pptx-drafting") {
        await form.getByRole("button", { name: "만들기", exact: true }).click();
        await page.getByRole("status", { name: "초안 만드는 중" }).waitFor({ timeout: 5000 });
      }
    }
    if (screen === "pptx-region-chat") {
      // 영역 지시를 보낸 뒤의 PPTX 채팅 말풍선 (긴 영역 글은 칩으로 접힌다)
      await page.evaluate(() => {
        const st = window.__app.getState();
        const pid = st.projectId;
        const t = st.teams[pid];
        const text = "1번은 글씨 크게, 2번은 사진으로\n\n[영역1] 발표자료.pptx 1장 (x6% y22% w34% h70%) 도형 #2 \"회사 소개 발표\", #3 \"2026년 상반기 한글 시험 문서\"\n[영역2] 1장 (x10% y60% w40% h25%) 도형 #4 Rectangle 3";
        const msg = { id: 9001, kind: "me", text, taskIds: [], at: Date.now(), escalation: null, permission: null };
        window.__app.setState({ teams: { ...st.teams, [pid]: { ...t, deckChat: [...(t.deckChat ?? []), msg] } } });
      });
      await page.getByRole("button", { name: /📍영역 2개/ }).click({ timeout: 5000 });
    }
    if (screen === "pptx-region") {
      // 미리보기가 준비돼야 '영역 지정' 버튼이 생긴다 (엔진이 설치돼 있어야 함)
      await page.getByRole("button", { name: "영역 지정" }).click({ timeout: 20000 });
      const box = await page.getByRole("region", { name: "발표 자료 편집" }).boundingBox();
      // 맞춤 보기에서 슬라이드 1은 가운데 위쪽: 그 안에서 드래그한다
      // 슬라이드 1의 자리: '슬라이드 1' 이름표 바로 아래 (도구줄 모양이 바뀌어도 따라간다)
      const label = await page.getByText("슬라이드 1", { exact: true }).first().boundingBox();
      const sx = label ? label.x : box.x + box.width * 0.36;
      const sy = label ? label.y + label.height + 6 : box.y + box.height * 0.24;
      const dragArea = async (x0, y0, x1, y1) => {
        await page.mouse.move(sx + x0, sy + y0);
        await page.mouse.down();
        await page.mouse.move(sx + x1, sy + y1, { steps: 6 });
        await page.mouse.up();
      };
      // 영역 두 개: 번호(1, 2)가 붙고 지시는 한 줄
      await dragArea(14, 10, 150, 50);
      await dragArea(20, 66, 170, 100);
      await page.getByRole("textbox", { name: "선택 영역에 시킬 일" }).fill("1번은 글씨 크게, 2번은 사진으로");
    }
  }
  if (screen.startsWith("account")) {
    await page.evaluate(() => window.__app.getState().openAccounts());
    await page.getByRole("dialog", { name: "계정" }).waitFor();
    if (screen === "account-end") await page.getByRole("dialog", { name: "계정" }).evaluate((el) => (el.scrollTop = el.scrollHeight));
  }
  if (screen === "keys-settings") {
    const card = page.getByRole("heading", { name: "발표 자료 단축키" });
    await card.waitFor({ timeout: 15000 });
    await card.evaluate((el) => el.closest("section")?.scrollIntoView({ block: "center" }));
  }
  if (screen.startsWith("perms")) {
    const card = page.getByRole("heading", { name: "macOS 권한 준비" });
    await card.waitFor({ timeout: 15000 });
    await card.scrollIntoViewIfNeeded();
    if (screen === "perms") {
      await page.getByRole("button", { name: "다시 열기" }).click();
      await page.getByRole("dialog", { name: "권한 준비하기" }).waitFor();
    }
  }
  if (screen.startsWith("install-")) await page.getByRole("alertdialog").waitFor({ timeout: 15000 });
  if (screen === "lounge") {
    if (narrow) await phoneTab("사무실").click();
    await page.locator(".of-lounge [data-piece]").first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.locator(".of-lounge").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(800);
  }
  if (screen === "arrange" || screen === "lift") {
    if (narrow) await phoneTab("사무실").click();
    await page.locator(".of-lounge [data-piece]").first().waitFor({ timeout: 15000 }).catch(() => {});
    if (screen === "arrange") await arrangeLounge(page);
    else await liftLoungeCat(page);
  }
  if (screen === "grab") {
    if (narrow) await phoneTab("사무실").click();
    await grabCats(page, o);
  }
  if (screen.startsWith("coat-")) {
    if (narrow) await phoneTab("사무실").click();
    await rightClickCat(page);
    if (screen === "coat-done") {
      // 지금 색이 아닌 것 중 마지막 털색을 고른다
      const other = page.getByRole("menu").locator('[role="menuitemradio"][aria-checked="false"]');
      if (await other.count()) await other.last().click();
    }
  }
  if (screen.startsWith("name-")) {
    if (narrow) await phoneTab("사무실").click();
    await renameCat(page, screen);
  }
  if (screen.startsWith("shop")) {
    await page.getByRole("button", { name: /츄르 상점/ }).click();
    // 뽑기 연출: 버튼을 누른 뒤 --wait 만큼 기다렸다 찍는다 (흔들리는 중은 짧게, 결과는 연출이 끝난 뒤)
    if (screen === "shop-earn") await page.getByRole("button", { name: "더 받으려면?" }).click();
    if (screen === "shop-items") await page.getByRole("tab", { name: "소품" }).click();
    if (["shop-roll", "shop-new", "shop-dup"].includes(screen)) await page.getByRole("button", { name: /고양이 뽑기/ }).click();
    if (screen.startsWith("shop-enhance")) {
      await page.getByRole("tab", { name: "강화" }).click();
      if (screen === "shop-enhance-max") await page.getByRole("button", { name: /\+20$/ }).click();
      if (screen === "shop-enhance-ok" || screen === "shop-enhance-fail") {
        await page.getByRole("button", { name: /^강화하기/ }).click();
        await page.getByRole("status").filter({ hasText: /성공|유지|하락|초기화/ }).waitFor({ timeout: 5000 }).catch(() => {});
      }
    }
  }
  if (screen === "reward") await page.evaluate(() => window.__app.getState().showReward({ kind: "attend", amount: 80, streak: 7 }));
  if (screen === "gift") {
    const gift = { id: "gift:update-0.3.13", amount: 250, label: "업데이트 보상", message: "새 버전으로 업데이트한 보상으로 츄르를 드려요" };
    await page.evaluate((gift) => window.__app.getState().showReward({ kind: "gift", amount: gift.amount, streak: 0, gift }), gift);
  }
  if (screen === "draft") {
    // 빈 대시보드에 할 일을 적고 초안을 만든 뒤, 미리보기가 뜰 때까지 기다린다
    await page.getByLabel("하는 일을 설명해 주세요").fill("고객 문의 엑셀에서 답 안 단 문의만 보고, 슬랙 고객센터 채널도 같이 보고 싶어요");
    await page.getByRole("button", { name: "초안 만들기" }).click();
    await page.getByText("이렇게 만들어 볼까요?").waitFor({ timeout: 15000 });
  }
  if (screen === "history" || screen === "history-detail") {
    // 팀 탭의 날짜 칸반. history-detail은 '오늘' 칸의 첫 카드를 눌러 자세한 내용을 띄운다
    if (narrow) await phoneTab("사무실").click();
    await page.getByRole("tablist", { name: "팀 요약" }).getByRole("tab").nth(1).click();
    await page.getByRole("region", { name: "지금 칸" }).waitFor({ timeout: 5000 });
    if (screen === "history-detail") {
      await page.getByRole("region", { name: "오늘 칸" }).locator("li button").first().click();
      await page.getByRole("complementary", { name: /자세한 내용$/ }).waitFor({ timeout: 5000 });
    }
  }
  if (screen === "history-blocked") {
    // 팀 탭을 열고 '진행 중' 묶음이 보일 때까지 기다린다 (막힌 요청은 펼치지 않아도 이유와 버튼이 보인다)
    if (narrow) await phoneTab("사무실").click();
    await page.getByRole("tablist", { name: "팀 요약" }).getByRole("tab").nth(1).click();
    await page.getByRole("region", { name: "진행 중" }).waitFor({ timeout: 5000 });
  }
  if (screen === "result-links") {
    if (narrow) await phoneTab("보드").click();
    await page.getByRole("button", { name: /^T-\d+ 미리보기$/ }).first().waitFor({ timeout: 5000 });
  }
  if (screen === "shots" || screen === "shot-window") {
    if (narrow) await phoneTab("보드").click();
    await page.getByRole("button", { name: /바뀐 화면 \d+장 보기/ }).first().click();
    await page.getByRole("img", { name: "바뀐 화면 캡처 1" }).waitFor({ timeout: 5000 });
    if (screen === "shot-window") return openShotWindow(page);
  }
  if (screen === "result-window") {
    // 진행 기록을 펼쳐 가장 최근에 끝난 카드를 누르고, 창에서 미리보기를 누른다
    if (narrow) await phoneTab("보드").click();
    await page.getByRole("button", { name: /진행 기록/ }).click();
    await page.getByRole("list", { name: "끝난 카드" }).getByRole("button").first().click();
    const win = page.getByRole("dialog", { name: /결과$/ });
    await win.getByRole("button", { name: "미리보기" }).click();
    await win.locator("iframe").waitFor({ timeout: 5000 });
  }
  if (screen === "team-off") {
    // 작업 보드에서 첫 번째 총괄의 [없애기]를 눌러 확인 창을 띄운다
    if (narrow) await phoneTab("보드").click();
    await page.getByRole("button", { name: /총괄 없애기$/ }).first().click();
    await page.getByRole("alertdialog", { name: /총괄 끄기 확인$/ }).waitFor({ timeout: 5000 });
  }
  if (screen === "team") {
    // 팀 요약 탭 줄에서 첫 번째 팀 (0번은 🏢 사무실)
    await page.getByRole("tablist", { name: "팀 요약" }).getByRole("tab").nth(1).click();
  }
}

async function capture(browser, base, o, data, log) {
  const errors = [];
  const saved = [];
  const phone = o.width <= 500;
  for (const screen of o.screens) {
    const ctx = await browser.newContext({
      viewport: { width: o.width, height: o.height },
      deviceScaleFactor: o.scale,
      isMobile: phone,
      hasTouch: phone,
      colorScheme: o.theme === "dark" ? "dark" : "light",
      acceptDownloads: true,
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`[${screen}] ${e.message}`));
    await ctx.route("**/api/**", (route) => {
      const cmd = new URL(route.request().url()).pathname.replace(/^\/api\//, "");
      const args = JSON.parse(route.request().postData() || "{}");
      // 실제 백엔드처럼 Err는 400과 한국어 문장으로 돌려준다 (transport.call이 Error로 바꾼다)
      try {
        const shown = { ...data, install: INSTALL_ISSUES[screen] };
        // Prism Slides 첫 화면: 최근 폴더 목록 (하나는 옮겨져서 없는 폴더)
        const src = screen === "slides-home" ? { ...data, recentFolders: SLIDES_HOME_RECENT, folderDocs: SLIDES_HOME_DOCS } : screen === "slides-tabs" ? { ...data, folderDocs: SLIDES_HOME_DOCS } : cmd === "install_check" ? shown : data;
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fakeApi(cmd, args, src) ?? null) });
      } catch (e) {
        route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify(e.message) });
      }
    });
    // --perf: 앱의 이벤트 소켓을 가짜 백엔드가 받는다 (스냅샷을 실제 앱과 같은 길로 보낸다)
    let ws = null;
    if (o.perf) {
      await page.addInitScript(PERF_INIT);
      await page.routeWebSocket(/\/api\/events/, (w) => (ws = w));
    } else if (screen === "slides-live") {
      await page.routeWebSocket(/\/api\/events/, (w) => (ws = w));
    }
    await page.goto(screen.startsWith("slides") ? `${base}slides.html` : base, { waitUntil: "domcontentloaded" });
    // 팀 목록이 가짜 데이터로 채워질 때까지 기다린다 (앱이 시작하면서 불러온다)
    await page.waitForFunction((n) => !!window.__app && Object.keys(window.__app.getState().teams).length >= n, Object.keys(data.teams).length, { timeout: 30000 });
    // 새 창을 여는 화면은 그 창을 돌려준다: 그 창을 찍는다
    const shown = (await openScreen(page, screen, o, data)) ?? page;
    if (screen === "slides-live") await playLive(page, () => ws, data);
    shown.on("pageerror", (e) => shown !== page && errors.push(`[${screen}] ${e.message}`));
    await shown.waitForTimeout(o.wait);
    if (o.perf) {
      if (!ws) throw new Error("앱이 이벤트 소켓을 열지 않았어요");
      const rows = await runPerf(page, ws, o, data, log);
      const file = path.join(o.out, `perf-${o.name || o.scenario}-${screen}-${o.width}.json`);
      fs.writeFileSync(file, JSON.stringify(rows, null, 2));
      saved.push(file);
    }

    // 채팅 화면: 가로로 넘치는(가로 스크롤이 생기는) 영역이 있으면 알린다. 코드 블록·표는 자체 가로 스크롤이라 뺀다.
    if (screen === "chat" || screen.startsWith("slides")) {
      const wide = await shown.evaluate(() => {
        const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`;
        const scrolls = [...document.querySelectorAll("*")]
          .filter((el) => !el.closest("pre, table, .xterm") && !el.querySelector(":scope > table") && el.scrollWidth > el.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(el).overflowX))
          .map((el) => `${name(el)} ${el.scrollWidth}>${el.clientWidth}`);
        // 가로 스크롤을 막아 둔 대화 영역 안에서 오른쪽으로 삐져나가 잘린 글·카드
        const cut = [...document.querySelectorAll("[class*='overflow-x-hidden'][class*='overflow-y-auto']")].flatMap((box) => {
          const right = box.getBoundingClientRect().right;
          // 말줄임(…)·자체 가로 스크롤처럼 중간에서 일부러 가린 것은 뺀다
          const clipped = (el) => {
            for (let p = el.parentElement; p && p !== box; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
            return false;
          };
          return [...box.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > right + 1 && !clipped(el)).map((el) => `잘림: ${name(el)}`);
        });
        return [...scrolls, ...cut];
      });
      log(wide.length ? `⚠ 가로로 넘치는 영역 ${wide.length}곳:\n  ${wide.join("\n  ")}` : "가로 넘침 없음");
    }

    const stem = `${o.name || o.scenario}-${screen}-${o.width}-${o.theme}`;
    for (let i = 0; i < o.frames; i++) {
      if (i > 0) await shown.waitForTimeout(o.interval);
      // 백엔드 연결 배지("다시 연결 중…")는 가짜 데이터라 항상 뜬다. 화면에서만 가린다.
      // React가 만든 노드는 지우지 않는다: 지우면 그 앞에 새 창(고양이 메뉴 등)을 넣을 때 insertBefore 오류로 화면 전체가 하얘진다
      await shown.evaluate(() => document.querySelectorAll('[role="status"]').forEach((el) => el.textContent?.includes("다시 연결") && (el.style.display = "none")));
      const suffix = o.frames > 1 ? `-${String(i + 1).padStart(2, "0")}` : "";
      const file = path.join(o.out, `${stem}${suffix}.png`);
      await shown.screenshot({ path: file, animations: "allow", timeout: 60000 });
      saved.push(file);
    }
    log(`✓ ${screen}: ${o.frames}장`);
    await ctx.close();
  }
  return { saved, errors };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  if (o.list) {
    console.log("시나리오:");
    for (const s of SCENARIO_NAMES()) console.log(`  ${s}`);
    console.log("\n화면:");
    for (const [k, v] of Object.entries(SCREENS)) console.log(`  ${k.padEnd(9)} ${v}`);
    return;
  }
  validate(o);
  const data = buildScenario(o.scenario);
  fs.mkdirSync(o.out, { recursive: true });

  const port = await freePort();
  const log = (m) => console.log(m);
  let server;
  let browser;
  let stopping = false;
  const cleanup = async () => {
    if (stopping) return;
    stopping = true;
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
  };
  process.on("SIGINT", () => void cleanup().then(() => process.exit(130)));
  process.on("SIGTERM", () => void cleanup().then(() => process.exit(143)));

  try {
    server = await createServer({
      root: ROOT,
      configFile: path.join(ROOT, "vite.config.ts"),
      logLevel: "error",
      clearScreen: false,
      server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
    });
    await server.listen();
    const base = `http://127.0.0.1:${port}/`;
    browser = await launchBrowser(o.browser);
    const { saved, errors } = await capture(browser, base, o, data, log);
    console.log(`\n저장 ${saved.length}장:`);
    for (const f of saved) console.log(`  ${f}`);
    if (errors.length) {
      console.log(`\n⚠ 화면에서 오류 ${errors.length}건:`);
      for (const e of errors.slice(0, 10)) console.log(`  ${e}`);
    }
  } finally {
    await cleanup();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`화면 캡처 실패: ${e.message}`);
    process.exit(1);
  },
);

/** PPTX 단축키 검사: 보드가 아닌 곳(레이어 목록)을 누른 뒤에도 키가 먹는지, 한글 자판에서도 도구 키가 먹는지 */
/** PPTX 글자 서식 칸: 글이 여러 줄인 글상자를 골라 서식 버튼을 차례로 누른다 */
async function tryTextFormat(page) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  const layers = page.getByRole("region", { name: "발표 자료 편집" }).locator("aside").first();
  await layers.locator("li > div").filter({ hasText: /본문|설명|내용/ }).first().click();
  const panel = page.getByTestId("text-format");
  await panel.waitFor({ timeout: 5000 });
  await panel.getByRole("combobox", { name: "글꼴" }).selectOption("Pretendard");
  await panel.getByRole("button", { name: /밑줄/ }).click();
  await panel.getByRole("button", { name: "취소선" }).click();
  await panel.getByRole("button", { name: "번호 매기기" }).click();
  await panel.getByRole("combobox", { name: "줄 간격" }).selectOption("1.5");
  await panel.getByRole("button", { name: /가운데에/ }).click();
  await page.waitForTimeout(300);
}

async function tryShortcuts(page, ppt) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  const layers = page.getByRole("region", { name: "발표 자료 편집" }).locator("aside").first();
  const rows = layers.locator("li > div");
  const count = () => rows.count();
  const before = await count();
  // 레이어 목록의 마지막 줄(지금 장의 도형)을 누른다: 예전엔 여기서 보드 포커스가 빠져 키가 안 먹었다
  await rows.last().click();
  await page.keyboard.press("ControlOrMeta+d");
  await page.waitForTimeout(150);
  if ((await count()) !== before + 1) throw new Error(`⌘D 복제가 안 됐어요 (${before} → ${await count()})`);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await page.waitForTimeout(150);
  if ((await count()) !== before) throw new Error("Delete 지우기가 안 됐어요");
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(150);
  if ((await count()) !== before + 1) throw new Error("⌘Z 되돌리기가 안 됐어요");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await page.waitForTimeout(150);
  if ((await count()) !== before) throw new Error("⌘Z로 처음 모습까지 되돌아가지 않았어요");
  console.log("  OK   레이어 목록을 누른 뒤에도 ⌘D · → · Delete · ⌘Z");
  // 한글 자판의 R(ㄱ): 물리 키로 알아본다
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyR", key: "ㄱ", bubbles: true, cancelable: true })));
  // 도형은 '도형 ▾' 메뉴 하나로 접혀 있다: 사각형을 고르면 메뉴 이름이 '사각형 ▾'로 바뀐다
  const shapeMenu = page.getByRole("button", { name: "도형", exact: true });
  const isRect = async () => (await shapeMenu.textContent())?.includes("사각형");
  if (!(await isRect())) throw new Error("한글 자판 R(ㄱ)로 사각형 도구가 안 골라졌어요");
  await page.keyboard.press("Escape");
  console.log("  OK   한글 자판 R(ㄱ) → 사각형 도구, Esc → 선택");
  // 글자 입력 중에는 도구 키가 글자로 들어간다 (영역 지정 입력칸 대신 레이어 이름 바꾸기 칸)
  await rows.last().dblclick();
  const name = layers.locator("input").first();
  if (await name.count()) {
    await name.press("End");
    await name.type("r");
    if (await isRect()) throw new Error("글자 입력 중에 R이 도구를 바꿨어요");
    await name.press("Escape");
    console.log("  OK   글자 입력 중 R은 글자로 들어감");
  }
  await page.keyboard.press("Shift+Slash");
  const help = page.getByRole("dialog", { name: "단축키" });
  await help.waitFor({ timeout: 3000 });
  console.log("  OK   ? → 단축키 도움말");
  if (ppt) await help.getByRole("radio", { name: "파워포인트식" }).click();
  await page.mouse.move(5, 5);
}

/** Prism Slides: 포커스가 어디 있든(파일 탭·채팅·슬라이드 목록·오른쪽 패널) 한글 자판이든 단축키가 먹는지 */
async function trySlidesShortcuts(page) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  const region = page.getByRole("region", { name: "발표 자료 편집" });
  const layers = region.locator("aside").first();
  const rows = layers.locator("li > div");
  const count = () => rows.count();
  const shapeMenu = page.getByRole("button", { name: "도형", exact: true });
  const toolIs = async (word) => (await shapeMenu.textContent())?.includes(word);
  const fails = [];
  // 키 하나를 누르고 '받았는지'(preventDefault) 본다: 이벤트는 지금 포커스된 곳에서 출발
  // 키 하나를 누르고 '받았는지'(preventDefault) 본다. real 이 있으면 브라우저의 진짜 키 입력 경로(page.keyboard)로,
  // 없으면 지금 포커스된 곳에서 키 이벤트를 만들어 보낸다 (한글 입력기: key "Process" · keyCode 229 · isComposing).
  await page.evaluate(() => {
    if (window.__shotKeys) return;
    window.__shotKeys = [];
    window.addEventListener("keydown", (e) => setTimeout(() => window.__shotKeys.push(e.defaultPrevented)));
  });
  const pressed = async (opts) => {
    if (opts.real) {
      await page.evaluate(() => (window.__shotKeys.length = 0));
      await page.keyboard.press(opts.real);
      await page.waitForTimeout(30);
      return page.evaluate(() => window.__shotKeys.some(Boolean));
    }
    return page.evaluate(({ keyCode, ...o }) => {
      const t = document.activeElement ?? document.body;
      const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...o });
      if (keyCode) for (const k of ["keyCode", "which"]) Object.defineProperty(ev, k, { get: () => keyCode });
      t.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, opts);
  };
  const mod = process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true };
  const IME = { key: "Process", keyCode: 229, isComposing: true };
  const KEYS = [
    ["⌘C", { ...mod, code: "KeyC", key: "c" }, "ControlOrMeta+c"],
    ["⌘G", { ...mod, code: "KeyG", key: "g" }, "ControlOrMeta+g"],
    ["⇧⌘G", { ...mod, shiftKey: true, code: "KeyG", key: "G" }, "ControlOrMeta+Shift+g"],
    ["⌘]", { ...mod, code: "BracketRight", key: "]" }, "ControlOrMeta+BracketRight"],
    ["⌘[", { ...mod, code: "BracketLeft", key: "[" }, "ControlOrMeta+BracketLeft"],
    ["⌘B", { ...mod, code: "KeyB", key: "b" }, "ControlOrMeta+b"],
    ["⌘B", { ...mod, code: "KeyB", key: "b" }, "ControlOrMeta+b"],
    ["⌘I", { ...mod, code: "KeyI", key: "i" }, "ControlOrMeta+i"],
    ["⌘I", { ...mod, code: "KeyI", key: "i" }, "ControlOrMeta+i"],
    ["⇧⌘>", { ...mod, shiftKey: true, code: "Period", key: ">" }, "ControlOrMeta+Shift+Period"],
    ["⇧⌘<", { ...mod, shiftKey: true, code: "Comma", key: "<" }, "ControlOrMeta+Shift+Comma"],
    ["⌘+", { ...mod, code: "Equal", key: "=" }, "ControlOrMeta+Equal"],
    ["⌘−", { ...mod, code: "Minus", key: "-" }, "ControlOrMeta+Minus"],
    ["⌘A", { ...mod, code: "KeyA", key: "a" }, "ControlOrMeta+a"],
    ["⇧1", { shiftKey: true, code: "Digit1", key: "!" }, "Shift+Digit1"],
    ["→", { code: "ArrowRight", key: "ArrowRight" }, "ArrowRight"],
    ["←", { code: "ArrowLeft", key: "ArrowLeft" }, "ArrowLeft"],
    ["T(한글 ㅅ)", { code: "KeyT", key: "ㅅ", isComposing: true }, "t"],
    ["V(한글 ㅍ)", { code: "KeyV", key: "ㅍ" }, "v"],
    ["T(입력기 Process·229)", { code: "KeyT", ...IME }, null],
    ["⌘G(입력기 Process·229)", { ...mod, code: "KeyG", ...IME }, null],
    ["⇧1(입력기 Process·229)", { shiftKey: true, code: "Digit1", ...IME }, null],
  ].flatMap(([label, syn, real]) => (real ? [[label, syn], [`${label} 진짜 키`, { real }]] : [[label, syn]]));
  const sweep = async (where, focusIt) => {
    // 그곳을 한 번 눌러 포커스를 둔 뒤, 도형을 고르고 포커스만 그 자리로 되돌린다 (누르면 선택이 바뀌는 곳도 있어서)
    await focusIt();
    await page.evaluate(() => {
      document.querySelectorAll("[data-shot-focus]").forEach((x) => x.removeAttribute("data-shot-focus"));
      document.activeElement?.setAttribute("data-shot-focus", "1");
    });
    const back = async () => {
      await rows.last().click();
      await page.evaluate(() => {
        const el = document.querySelector("[data-shot-focus]");
        if (el && el !== document.body) el.focus();
        else document.activeElement?.blur();
      });
    };
    await back();
    const before = await count();
    if (!(await pressed({ ...mod, code: "KeyD", key: "d" }))) fails.push(`${where}: ⌘D`);
    await page.waitForTimeout(120);
    if ((await count()) !== before + 1) fails.push(`${where}: ⌘D 복제가 안 됨`);
    if (!(await pressed({ ...mod, code: "KeyZ", key: "z" }))) fails.push(`${where}: ⌘Z`);
    await page.waitForTimeout(120);
    if ((await count()) !== before) fails.push(`${where}: ⌘Z 되돌리기가 안 됨`);
    await back();
    for (const [label, k] of KEYS) if (!(await pressed(k))) fails.push(`${where}: ${label}`);
    for (const [word, code, key] of [["사각형", "KeyR", "ㄱ"], ["원", "KeyO", "ㅐ"], ["선", "KeyL", "ㅣ"]]) {
      await pressed({ code, key });
      if (!(await toolIs(word))) fails.push(`${where}: 한글 자판 ${code.slice(3)}(${key})`);
      await pressed({ code: "KeyV", key: "ㅍ" });
      await pressed({ code, ...IME });
      if (!(await toolIs(word))) fails.push(`${where}: 입력기 Process·229 ${code.slice(3)}`);
    }
    await pressed({ code: "Escape", key: "Escape" });
    if (!(await pressed({ code: "Slash", key: "?", shiftKey: true }))) fails.push(`${where}: ?`);
    else if (!(await page.getByRole("dialog", { name: "단축키" }).count())) fails.push(`${where}: ? 도움말이 안 열림`);
    else await pressed({ code: "Slash", key: "?", shiftKey: true });
    await page.waitForTimeout(80);
    console.log(`  ..   ${where} 확인`);
  };
  const tab = page.getByRole("tablist", { name: "열린 파일" }).getByRole("tab").first();
  if (await tab.count()) await sweep("파일 탭", () => tab.click());
  const outside = page.locator("button:visible").evaluateAll((bs) => {
    const r = document.querySelector('[aria-label="발표 자료 편집"]');
    const b = bs.find((x) => !r?.contains(x) && !x.closest('[role="tablist"]'));
    if (b) b.setAttribute("data-shot-outside", "1");
    return b?.textContent?.trim() || b?.getAttribute("aria-label");
  });
  const outName = await outside;
  if (outName) await sweep(`편집기 바깥 버튼(${outName})`, () => page.locator("[data-shot-outside]").focus());
  await sweep("슬라이드 목록", () => layers.locator("li").first().click({ position: { x: 12, y: 8 } }));
  await sweep("캔버스", () => region.locator('div[tabindex="0"].select-none').first().focus());
  await sweep("레이어 목록", () => rows.last().click());
  const side = region.locator("aside").last();
  await sweep("오른쪽 패널", () => side.click({ position: { x: 20, y: 8 } }));
  const pick = side.locator("select:visible").first();
  if (await pick.count()) {
    // 고르기 상자(글꼴 등)에 포커스가 있어도 ⌘ 단축키는 먹어야 한다
    await rows.last().click();
    await pick.focus();
    if (!(await pressed({ ...mod, code: "KeyD", key: "d" }))) fails.push("오른쪽 패널 고르기 상자: ⌘D");
    else await pressed({ ...mod, code: "KeyZ", key: "z" });
    console.log("  ..   오른쪽 패널 고르기 상자 확인");
  }
  // WebKit: 닫힌 탭·패널의 입력칸에 포커스가 남아 있어도(보이지 않음) 단축키는 먹어야 한다
  await sweep("숨은 입력칸", async () => {
    await page.evaluate(() => {
      let i = document.getElementById("shot-hidden-input");
      if (!i) {
        i = document.createElement("input");
        i.id = "shot-hidden-input";
        document.body.append(i);
      }
      i.style.display = "";
      i.focus();
      i.style.display = "none";
    });
  });
  // 글 상자 편집 중이 아닐 때 '입력칸'에서는 도구 키가 글자로 들어가야 한다
  const chat = page.locator("textarea:visible").first();
  if (await chat.count()) {
    await chat.focus();
    await pressed({ code: "KeyR", key: "r" });
    if (await toolIs("사각형")) fails.push("채팅 입력칸에서 R이 도구를 바꿈");
  }
  if (fails.length) throw new Error(`단축키 실패 ${fails.length}개:\n  ${fails.join("\n  ")}`);
  console.log("  OK   파일 탭·바깥 버튼·슬라이드 목록·캔버스·레이어 목록·오른쪽 패널·숨은 입력칸, 한글 자판·입력기에서 모든 단축키");
  await page.mouse.move(5, 5);
}

/** PPTX 캔버스에 사진 넣기: 슬라이드 1에 끌어놓기(webp→png 변환), ⌘V 붙여넣기(png), '사진' 버튼(파일 고르기) */
/** the PPTX work area (작업대): draw, drop and move things beside slide 1, then download the pptx and PDF */
async function useWorkArea(page, o) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  const board = page.locator('div[tabindex="0"].select-none').first();
  await board.waitFor();
  await page.waitForTimeout(400);
  const slideRect = () => board.evaluate((el) => {
    const r = el.querySelector(".bg-white")?.getBoundingClientRect();
    return r && { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  // slide 1 at about 45% of the board's width, in the middle (its work area shows all around)
  let b = await board.boundingBox();
  let s = await slideRect();
  await board.evaluate((el, { x, y, f }) => el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, clientX: x, clientY: y, deltaY: -Math.log(f) / 0.003 })), { x: s.x + s.w / 2, y: s.y + s.h / 2, f: (b.width * 0.45) / s.w });
  await page.waitForTimeout(200);
  s = await slideRect();
  await page.mouse.move(s.x + s.w / 2, s.y + s.h / 2);
  await page.mouse.wheel(s.x + s.w / 2 - (b.x + b.width / 2), s.y + s.h / 2 - (b.y + b.height / 2));
  await page.waitForTimeout(200);
  s = await slideRect();
  // 1) 네모 그리기: 슬라이드 왼쪽 작업대
  await board.focus();
  await page.keyboard.press("r");
  await page.mouse.move(s.x - s.w * 0.4, s.y + s.h * 0.15);
  await page.mouse.down();
  await page.mouse.move(s.x - s.w * 0.08, s.y + s.h * 0.45, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  // 2) 사진 끌어놓기: 슬라이드 오른쪽 작업대
  const bytes = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 400;
    const g = c.getContext("2d");
    const gr = g.createLinearGradient(0, 0, 600, 400);
    gr.addColorStop(0, "#2f3e66");
    gr.addColorStop(1, "#e58f4c");
    g.fillStyle = gr;
    g.fillRect(0, 0, 600, 400);
    g.fillStyle = "#fff";
    g.font = "bold 60px sans-serif";
    g.textAlign = "center";
    g.fillText("작업대 사진", 300, 220);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await board.evaluate(
    (el, { bytes, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], "작업대.png", { type: "image/png" }));
      for (const type of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
    },
    { bytes, x: s.x + s.w * 1.27, y: s.y + s.h * 0.3 },
  );
  await page.waitForTimeout(600);
  // 3) 방금 놓은 사진을 슬라이드 오른쪽 끝에 걸치게 아래로 끌어 옮긴다
  await page.mouse.move(s.x + s.w * 1.27, s.y + s.h * 0.3);
  await page.mouse.down();
  await page.mouse.move(s.x + s.w * 1.05, s.y + s.h * 0.72, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  // 4) 그린 네모는 작업대에 그대로; 하나 더: 사진을 하나 더 놓아 작업대에 둔다
  await board.evaluate(
    (el, { bytes, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], "작업대2.png", { type: "image/png" }));
      for (const type of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
    },
    { bytes, x: s.x + s.w * 1.27, y: s.y + s.h * 0.15 },
  );
  await page.waitForTimeout(600);
  // 내보낸 파일: pptx·PDF를 shots/에 받아 둔다
  for (const item of [/pptx로 저장/, /PDF로 저장/]) {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.getByRole("button", { name: "파일", exact: true }).click({ timeout: 20000 }).then(() => page.getByRole("menuitem", { name: item }).click())]);
    const file = path.join(o.out, `${o.name || o.scenario}-workarea-${dl.suggestedFilename()}`);
    await dl.saveAs(file);
    console.log(`내보냄: ${file}`);
  }
  await page.keyboard.press("Escape");
  await page.mouse.move(b.x + 5, b.y + 5);
  await page.waitForTimeout(300);
}

/** slide 1 at about 45% of the board's width, in the middle (its work area shows all around); returns its screen rect getter */
async function centerSlide1(page) {
  const board = page.locator('div[tabindex="0"].select-none').first();
  await board.waitFor();
  await page.waitForTimeout(400);
  const slideRect = () => board.evaluate((el) => {
    const r = el.querySelector(".bg-white")?.getBoundingClientRect();
    return r && { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const b = await board.boundingBox();
  let s = await slideRect();
  await board.evaluate((el, { x, y, f }) => el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, clientX: x, clientY: y, deltaY: -Math.log(f) / 0.003 })), { x: s.x + s.w / 2, y: s.y + s.h / 2, f: (b.width * 0.45) / s.w });
  await page.waitForTimeout(200);
  s = await slideRect();
  await page.mouse.move(s.x + s.w / 2, s.y + s.h / 2);
  await page.mouse.wheel(s.x + s.w / 2 - (b.x + b.width / 2), s.y + s.h / 2 - (b.y + b.height / 2));
  await page.waitForTimeout(200);
  return { board, b, s: await slideRect() };
}

/** PPTX 작업대(슬라이드 밖) 동작을 하나씩 눌러 보고, 안 되는 게 있으면 오류로 끝낸다 */
async function tryWorkArea(page) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  const { board, b, s } = await centerSlide1(page);
  const fails = [];
  // 오른쪽 속성 패널: 고른 개수와 X·Y·W (px, 슬라이드 왼쪽 위 기준)
  const state = () =>
    page.evaluate(() => {
      const val = (l) => {
        const el = document.querySelector(`input[aria-label="${l}"]`);
        return el ? Number(el.value) : null;
      };
      const h = document.querySelector("input[aria-label=X]")?.closest("div.gap-4")?.querySelector("h3")?.textContent ?? null;
      const n = h == null ? 0 : /^(\d+)개 선택$/.test(h) ? Number(h.match(/^(\d+)/)[1]) : 1;
      const shapes = document.querySelectorAll('div[tabindex="0"].select-none [data-shape^="0:"]').length;
      const editor = !!document.querySelector("textarea.pointer-events-auto");
      return { n, x: val("X"), y: val("Y"), w: val("W"), shapes, editor };
    });
  const at = (fx, fy) => ({ x: s.x + s.w * fx, y: s.y + s.h * fy });
  const drag = async (from, to, mods = []) => {
    for (const m of mods) await page.keyboard.down(m);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    for (const m of mods) await page.keyboard.up(m);
    await page.waitForTimeout(150);
  };
  const click = async (p, opt) => {
    await page.mouse.click(p.x, p.y, opt);
    await page.waitForTimeout(150);
  };
  const check = async (name, ok) => {
    const st = await state();
    const good = ok(st);
    console.log(`  ${good ? "OK  " : "실패"} ${name} → ${JSON.stringify(st)}`);
    if (!good) fails.push(name);
    return st;
  };
  const slidePx = s.w; // 슬라이드 폭(화면 px)
  const base = (await state()).shapes;
  // ① 네모 그리기 (왼쪽 작업대)
  await board.focus();
  await page.keyboard.press("r");
  await drag(at(-0.4, 0.15), at(-0.1, 0.45));
  const r1 = await check("작업대에 네모 그리기", (st) => st.n === 1 && st.x < 0 && st.shapes === base + 1);
  const slideW = (-r1.x / 0.4) * 0.98; // 패널 단위의 슬라이드 폭(대략)
  // 빈 작업대 클릭 → 선택 풀림
  await click(at(-0.3, 0.8));
  await check("빈 작업대 클릭 → 선택 풀림", (st) => st.n === 0);
  // 작업대의 네모 클릭 → 선택
  await click(at(-0.25, 0.3));
  await check("작업대 네모 클릭 → 선택", (st) => st.n === 1 && st.x === r1.x);
  // 작업대 → 슬라이드 안으로 끌기
  await drag(at(-0.25, 0.3), at(0.25, 0.3));
  const r2 = await check("작업대 → 슬라이드로 끌어들이기", (st) => st.n === 1 && st.x > 0);
  // 다시 작업대로 끌어내기 (선택된 채로)
  await drag(at(0.25, 0.3), at(-0.25, 0.6));
  const r3 = await check("슬라이드 → 작업대로 끌어내기", (st) => st.n === 1 && st.x < 0 && st.y > r2.y);
  // 크기 조절: 오른쪽 아래 손잡이
  const se = await page.locator('[data-handle="se"]').boundingBox();
  if (se) await drag({ x: se.x + se.width / 2, y: se.y + se.height / 2 }, { x: se.x + se.width / 2 + slidePx * 0.06, y: se.y + se.height / 2 + slidePx * 0.03 });
  await check("작업대에서 손잡이로 크기 조절", (st) => !!se && st.n === 1 && st.w > r3.w + 5);
  // 글상자: 위 작업대에 클릭으로 만들고 글 쓰기
  await board.focus();
  await page.keyboard.press("t");
  await click(at(0.1, -0.3));
  await page.keyboard.type("작업대 글");
  await check("작업대에 글상자 만들기(입력칸 뜸)", (st) => st.editor);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const t1 = await check("글상자 입력 마침", (st) => st.n === 1 && st.y < 0 && st.shapes === base + 2);
  // 작업대 글상자 더블클릭 → 편집
  await click(at(0.15, -0.25));
  await page.mouse.dblclick(s.x + s.w * 0.15, s.y + s.h * -0.25);
  await page.waitForTimeout(200);
  await check("작업대 글상자 더블클릭 → 글 편집", (st) => st.editor);
  await page.keyboard.type("!");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const txt = await page.evaluate(() => [...document.querySelectorAll('div[tabindex="0"].select-none [data-shape^="0:"]')].map((e) => e.textContent).join("|"));
  if (!txt.includes("작업대 글!")) fails.push("작업대 글 편집 반영");
  console.log(`  ${txt.includes("작업대 글!") ? "OK  " : "실패"} 작업대 글 편집 반영 → ${txt.slice(0, 80)}`);
  void t1;
  // 고무줄: 왼쪽 위 작업대 빈 곳에서 시작해 네모와 글상자를 덮는다 (슬라이드는 안 건드림)
  await drag(at(-0.48, 0.1), at(-0.02, 1.2));
  await check("작업대에서 끌어서 고무줄 선택(네모)", (st) => st.n === 1 && st.x < 0);
  await drag(at(-0.48, -0.45), at(0.3, -0.05));
  await check("작업대 고무줄로 글상자 고르기", (st) => st.n >= 1 && st.y < 0);
  // 고무줄 두 개 다: 위·왼쪽 작업대 전체
  await drag(at(-0.48, -0.48), { x: at(-0.02, 0).x, y: at(0, 1.2).y });
  await drag(at(-0.48, -0.48), at(1.0, 0.0), ["Shift"]);
  await check("⇧고무줄로 작업대 둘 다 고르기", (st) => st.n >= 2);
  // 지우기
  await page.keyboard.press("Delete");
  await page.waitForTimeout(200);
  await check("작업대 도형 지우기", (st) => st.n === 0 && st.shapes <= base);
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(200);
  await check("⌘Z로 되살리기", (st) => st.shapes === base + 2);
  // 붙여넣기: 슬라이드 안 도형 하나 복사 → 오른쪽 작업대에 마우스 → ⌘V
  await click(at(-0.3, 0.8));
  const first = await board.locator('[data-shape^="0:"]').first().boundingBox();
  await click({ x: first.x + Math.min(10, first.width / 2), y: first.y + Math.min(10, first.height / 2) });
  await page.keyboard.press("Meta+c");
  await page.mouse.move(s.x + s.w * 1.3, s.y + s.h * 0.5);
  await page.waitForTimeout(100);
  await board.evaluate(() => document.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: new DataTransfer() })));
  await page.waitForTimeout(300);
  await check("오른쪽 작업대에 마우스 두고 붙여넣기 → 그 자리", (st) => st.n === 1 && Math.abs(st.x + st.w / 2 - (1.3 * slideW) / 0.98) < slideW * 0.05 && st.shapes === base + 3);
  await page.mouse.move(b.x + 5, b.y + 5);
  await page.waitForTimeout(200);
  if (fails.length) throw new Error(`작업대 실패 ${fails.length}개:\n  ${fails.join("\n  ")}`);
  console.log("  OK   작업대 동작 전부");
}

async function insertPictures(page) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  const board = page.locator('div[tabindex="0"].select-none').first();
  await board.waitFor();
  await page.waitForTimeout(400);
  // 그림 만들기: 색 그라데이션 + 글씨 (가로로 긴 것 / 세로로 긴 것)
  const make = (w, h, a, b, label, type) =>
    page.evaluate(
      async ({ w, h, a, b, label, type }) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const g = c.getContext("2d");
        const gr = g.createLinearGradient(0, 0, w, h);
        gr.addColorStop(0, a);
        gr.addColorStop(1, b);
        g.fillStyle = gr;
        g.fillRect(0, 0, w, h);
        g.fillStyle = "#fff";
        g.font = `bold ${Math.round(h / 7)}px sans-serif`;
        g.textAlign = "center";
        g.fillText(label, w / 2, h / 2);
        const blob = await new Promise((ok) => c.toBlob(ok, type, 0.9));
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      },
      { w, h, a, b, label, type },
    );
  const dropped = await make(800, 500, "#2f3e66", "#e58f4c", "끌어놓기 (webp)", "image/webp");
  const pasted = await make(400, 600, "#3c8d6e", "#f5d061", "⌘V", "image/png");
  const picked = await make(900, 450, "#7d4ca8", "#e24c6a", "사진 버튼 (jpg)", "image/jpeg");
  const r = await board.boundingBox();
  // 1) 끌어놓기: 보드 왼쪽 위쯤 (슬라이드 1 안)
  await board.evaluate(
    (el, { bytes, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], "끌어놓기.webp", { type: "image/webp" }));
      for (const type of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
    },
    { bytes: dropped, x: r.x + r.width * 0.3, y: r.y + r.height * 0.25 },
  );
  await page.waitForTimeout(500);
  // 2) ⌘V: 보드에 초점을 두고 붙여넣기 (현재 슬라이드 가운데)
  await board.evaluate((el, bytes) => {
    el.focus();
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], "image.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
  }, pasted);
  await page.waitForTimeout(500);
  // 3) '사진' 버튼 → 파일 고르기
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "사진", exact: true }).click();
  await (await chooser).setFiles({ name: "사진.jpg", mimeType: "image/jpeg", buffer: Buffer.from(picked) });
  await page.waitForTimeout(700);
  const n = await page.evaluate(() => document.querySelectorAll('img[src^="blob:"]').length);
  console.log(`  사진 넣기: 캔버스에 보이는 blob 그림 ${n}개`);
}

/** pptx-style: shapes drawn and given line/fill/shadow looks from the right column (ShapeStylePanel) */
async function styleShapes(page) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "보기", exact: true }).click();
  await page.getByRole("menuitem", { name: /맞춤 보기/ }).click();
  await page.waitForTimeout(400);
  const slide = page.locator('div[tabindex="0"].select-none .bg-white').first();
  const s = await slide.boundingBox();
  const drag = async (fx, fy, fw, fh) => {
    await page.mouse.move(s.x + s.width * fx, s.y + s.height * fy);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width * (fx + fw), s.y + s.height * (fy + fh), { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(200);
  };
  const tool = async (name) => {
    await page.getByRole("button", { name: "도형", exact: true }).click();
    await page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click();
  };
  const pick = (label, value) => page.getByRole("combobox", { name: label }).selectOption(value);
  // 1) a box: dashed thick line, see-through fill, shadow
  await tool("사각형");
  await drag(0.06, 0.6, 0.2, 0.3);
  await page.getByLabel("채우기 색").fill("#4a90d9");
  await page.getByLabel("선 색").fill("#1f4e79");
  await pick("선 두께", "4.5");
  await pick("점선 종류", "dash");
  await page.getByLabel("채우기 투명도").fill("40");
  await page.getByLabel("채우기 투명도").dispatchEvent("pointerup");
  await page.getByLabel("그림자").check();
  // 2) a star with a shadow, no line
  await page.getByRole("button", { name: /모양 ▾/ }).click();
  await page.getByRole("dialog", { name: "도형 모양" }).getByRole("button", { name: "포인트가 5개인 별", exact: true }).click();
  await drag(0.32, 0.58, 0.18, 0.32);
  await page.getByLabel("채우기 색").fill("#f5b301");
  await page.getByRole("button", { name: "선 없음", exact: true }).click();
  await page.getByLabel("그림자").check();
  // 3) a line with arrow ends, dotted
  await tool("선");
  await drag(0.56, 0.62, 0.36, 0.22);
  await pick("선 두께", "3");
  await pick("점선 종류", "sysDot");
  await pick("시작 화살표", "oval");
  await pick("끝 화살표", "triangle");
  // the box again: its fill / line / shadow settings in the right column
  await page.getByText(/^사각형 \d+$/).first().click();
  await page.waitForTimeout(400);
}

async function makeTable(page, gridOnly) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "표 ▾" }).click();
  const grid = page.getByRole("dialog", { name: "표 넣기" });
  if (gridOnly) {
    await grid.getByRole("button", { name: "3행 5열 표" }).hover();
    await page.waitForTimeout(200);
    return;
  }
  await grid.getByRole("button", { name: "4행 4열 표" }).click();
  await page.waitForTimeout(300);
  // 새 표는 슬라이드 가운데, 폭 2/3, 행 높이 0.4in (슬라이드 높이의 약 5.4%)
  const slide = page.locator('div[tabindex="0"].select-none .bg-white').first();
  const s = await slide.boundingBox();
  const rowH = (370840 / 6858000) * s.height;
  await page.mouse.dblclick(s.x + s.width * 0.25, s.y + s.height / 2 - rowH * 1.5);
  const rows = [["항목", "1분기", "2분기", "3분기"], ["매출", "120", "150", "180"], ["비용", "80", "90", "95"], ["이익", "40", "60", "85"]];
  for (const [i, row] of rows.entries()) {
    for (const [j, v] of row.entries()) {
      const box = page.getByRole("textbox", { name: `표 칸 ${i + 1}행 ${j + 1}열` });
      await box.waitFor({ timeout: 5000 });
      await box.fill(v);
      if (i < rows.length - 1 || j < row.length - 1) await box.press("Tab");
      else await box.press("Escape");
    }
  }
  await page.waitForTimeout(300);
}

// 도형 모양 갤러리(T-217): 몇 가지를 골라 슬라이드에 끌어 그리고, 갤러리를 다시 연다
async function drawPresetShapes(page) {
  await page.getByRole("button", { name: "사진", exact: true }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  const slide = page.locator('div[tabindex="0"].select-none .bg-white').first();
  const s = await slide.boundingBox();
  const picks = [["오른쪽 화살표", 0.08, 0.62], ["포인트가 5개인 별", 0.3, 0.62], ["사각형 설명선", 0.52, 0.62], ["하트", 0.74, 0.62]];
  for (const [name, fx, fy] of picks) {
    await page.getByRole("button", { name: /모양 ▾/ }).click();
    await page.getByRole("dialog", { name: "도형 모양" }).getByRole("button", { name, exact: true }).click();
    await page.mouse.move(s.x + s.width * fx, s.y + s.height * fy);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width * (fx + 0.17), s.y + s.height * (fy + 0.28), { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);
  }
  await page.getByRole("button", { name: /모양 ▾/ }).click();
  await page.waitForTimeout(300);
}
