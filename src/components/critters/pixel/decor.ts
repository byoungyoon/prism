// 강화 장식 (lib/enhance.ts): 리본(+1) → 망토(+5) → 왕관(+9) → 날개(+13) → 후광(+17). 4단계마다 하나씩 늘고,
// 그 사이 단계는 색·반짝이가 달라진다 (lookAt).
// 얼굴과 몸을 가리지 않게 그린다:
//   뒤(behind) — 망토·날개·후광은 고양이보다 먼저 칠해서, 고양이 몸 바깥으로 삐져나온 부분만 보인다.
//   앞(front) — 리본·왕관은 머리 꼭대기(눈보다 위)의 털 위에만 얹는다. 얼굴(눈·코·입)은 그 뒤에 칠해서 늘 보인다.
// 좌표는 고양이 그림의 고운 점(fine dot) 기준이다. 장식은 그림 바깥(음수·폭 넘음)으로 나갈 수 있어서,
// 강화된 고양이의 그림 칸은 좌우 PAD_X, 위로 PAD_TOP 만큼 넓다 (render.ts frameSize).
import { lookAt } from "../../../lib/enhance.ts";
import type { Frame } from "./art";

/** 강화된 고양이 그림 칸의 여유 (고운 점, K의 배수) */
export const PAD_X = 14;
export const PAD_TOP = 16;

export type Dot = [number, number, string];

const OUT = "#5b4330";

/** 모양(글자 줄)을 (x, y)에 찍는다. 글자 → 색, '.'은 빈칸. outline이면 바깥 한 줄을 테두리 색으로 두른다 */
function shape(rows: string[], colors: Record<string, string>, x: number, y: number, outline = OUT): Dot[] {
  const at = new Map<string, string>();
  rows.forEach((r, dy) => [...r].forEach((ch, dx) => ch !== "." && at.set(`${x + dx},${y + dy}`, colors[ch])));
  return withOutline(at, outline);
}

function withOutline(at: Map<string, string>, outline: string): Dot[] {
  const dots: Dot[] = [];
  for (const k of at.keys()) {
    const [px, py] = k.split(",").map(Number);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = `${px + dx},${py + dy}`;
      if (!at.has(n)) dots.push([px + dx, py + dy, outline]);
    }
  }
  for (const [k, c] of at) {
    const [px, py] = k.split(",").map(Number);
    dots.push([px, py, c]);
  }
  return dots;
}

const RIBBON = ["PP...PP", "PPPRPPP", "PPRRRPP", "PPPRPPP", "PP...PP"];
const CROWN = ["Y....Y....Y", "YY..YRY..YY", "YYY.YYY.YYY", "YYYYYYYYYYY", "YDYBYDYBYDY", "YYYYYYYYYYY"];

/** 날개 한 쪽: 뿌리 (rx, ry)에서 바깥 위로 펼친다 (dir -1 왼쪽, 1 오른쪽). big이 아니면 3/4 크기. tip은 깃 끝 색 */
function wing(rx: number, ry: number, dir: -1 | 1, big: boolean, tip: string): Map<string, string> {
  const at = new Map<string, string>();
  const z = big ? 1 : 0.75;
  const put = (x: number, y: number, c: string) => at.set(`${rx + dir * Math.round(x * z)},${ry + Math.round(y * z)}`, c);
  // 큰 깃 (반타원) + 아래쪽 깃 세 개
  for (let y = -14; y <= 0; y++)
    for (let x = 0; x <= 22; x++) {
      const e = ((x - 11) / 11) ** 2 + ((y + 4) / 10) ** 2;
      if (e <= 1) put(x, y, y > -6 && (x === 7 || x === 14) ? "#dfe7f3" : "#ffffff");
    }
  for (const [fx, fy] of [[5, 1], [11, 2], [17, 1]])
    for (let y = -2; y <= 3; y++)
      for (let x = -3; x <= 3; x++) if ((x / 3.5) ** 2 + (y / 3) ** 2 <= 1) put(fx + x, fy + y, y >= 2 ? tip : "#ffffff");
  return at;
}

/** 작은 반짝이 (+ 모양) */
const sparkle = (x: number, y: number, c = "#ffe27a"): Dot[] => [[x, y, "#ffffff"], [x - 1, y, c], [x + 1, y, c], [x, y - 1, c], [x, y + 1, c]];

const RAINBOW = ["#ff8a8a", "#ffc36b", "#fff07a", "#8ee59a", "#7fc8ff", "#b89cff"];

/** 고양이 그림의 기준점: 몸통 상자, 머리 가운데, 머리 꼭대기 */
function anchors(f: Frame, grid: string[][], K: number) {
  const H = grid.length;
  const W = grid[0].length;
  const filled = (x: number, y: number) => y >= 0 && y < H && x >= 0 && x < W && grid[y][x] !== ".";
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (filled(x, y)) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  const cx = Math.round(f.faceX ?? (f.front ? ((f.front.eyes[0] + f.front.eyes[1]) / 2) * K + 1 : (x0 + x1) / 2));
  // 머리 꼭대기: 머리 가운데 세로줄에서 처음 칠해진 점 (귀 사이 정수리)
  let top = f.top * K;
  for (let y = 0; y < H; y++)
    if (filled(cx, y)) {
      top = y;
      break;
    }
  // 눈 위쪽 한계: 앞 장식은 이보다 위에만
  const eyeTop = f.front ? f.front.eyeY * K - 3 : top + 10;
  return { filled, x0, x1, y0, y1, cx, top, eyeTop };
}

/** 강화 단계의 장식: 고양이 뒤에 칠할 점, 위에 칠할 점 */
export function decorDots(f: Frame, grid: string[][], level: number, K: number): { behind: Dot[]; front: Dot[] } {
  const look = lookAt(level);
  const behind: Dot[] = [];
  const front: Dot[] = [];
  if (!look.ribbon) return { behind, front };
  const a = anchors(f, grid, K);
  const bodyCx = Math.round((a.x0 + a.x1) / 2);
  const wingY = Math.round(a.y0 + (a.y1 - a.y0) * 0.55);

  if (look.halo) {
    // 머리 위에 떠 있는 빛 고리 (+20은 무지개빛) + 반짝이
    const hy = a.top - 12;
    const ring = new Map<string, string>();
    for (let t = 0; t < 360; t += 2) {
      const r = (t * Math.PI) / 180;
      const outer = look.halo.rainbow ? RAINBOW[Math.floor(t / 60) % RAINBOW.length] : "#ffe27a";
      ring.set(`${Math.round(a.cx + 10 * Math.cos(r))},${Math.round(hy + 3 * Math.sin(r))}`, outer);
      ring.set(`${Math.round(a.cx + 9 * Math.cos(r))},${Math.round(hy + 2 * Math.sin(r))}`, "#fff6c4");
    }
    behind.push(...withOutline(ring, "#e0a43a"));
    const spots = [[-16, -2], [15, -4], [-14, 10], [16, 8], [-20, 4], [20, 2]].slice(0, look.halo.sparkles);
    for (const [dx, dy] of spots) behind.push(...sparkle(a.cx + dx, hy + dy, look.halo.rainbow ? RAINBOW[(dx + 30) % RAINBOW.length] : "#ffe27a"));
  }
  if (look.wings) {
    const w = look.wings;
    for (const dir of [-1, 1] as const) behind.push(...withOutline(wing(bodyCx + dir * 10, wingY, dir, w.big, w.tip), w.edge));
  }
  if (look.cape) {
    // 목 아래부터 바닥까지, 몸 양옆으로 조금씩 넓어지는 망토 (몸 바깥만 보인다). 단계마다 빨강 → 금테 → 보라 → 금색
    const c = look.cape;
    const from = Math.max(a.y0, wingY - 6);
    for (let y = from; y <= a.y1; y++) {
      let lx = -1, rx = -1;
      for (let x = 0; x < grid[0].length; x++)
        if (a.filled(x, y)) {
          if (lx < 0) lx = x;
          rx = x;
        }
      if (lx < 0) continue;
      const ext = 1 + Math.round(((y - from) / Math.max(1, a.y1 - from)) * 4);
      for (let x = lx - ext; x <= rx + ext; x++) {
        const edge = x <= lx - ext || x >= rx + ext;
        behind.push([x, y, y === a.y1 ? c.hem : edge ? c.edge : c.main]);
      }
    }
  }
  if (look.crown) {
    // 정수리 위에 얹는다: 아래 두 줄만 머리털에 걸치고 눈과는 멀다. 단계마다 보석이 달라지고, 마지막엔 반짝인다
    const k = look.crown;
    const y = Math.min(a.top + 2, a.eyeTop - 2) - CROWN.length + 1;
    front.push(...shape(CROWN, { Y: k.gold, D: k.shade, R: k.gems[0], B: k.gems[1] }, a.cx - 5, y));
    if (k.sparkle) front.push(...sparkle(a.cx - 8, y - 2, "#fff6c4"), ...sparkle(a.cx + 8, y - 3, "#fff6c4"));
  }
  // 리본: 왼쪽 귀 밑동에 작은 리본 (눈보다 위). 단계마다 분홍 → 빨강 → 보라 → 금색
  const y = Math.min(a.top + 1, a.eyeTop - RIBBON.length - 1);
  front.push(...shape(RIBBON, { P: look.ribbon.main, R: look.ribbon.knot }, a.cx - 13, y));
  return { behind, front };
}
