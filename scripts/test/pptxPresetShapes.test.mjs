// PPTX 도형 모양(프리셋 도형): 모든 모양의 경로 계산이 유한한 좌표를 내는지, 갤러리 개수, 노란 조절점,
// 새로 만든 도형의 저장→다시 열기(prst·adj 유지), 다른 프로그램이 만든 pptx의 prst·avLst 읽기.
// node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildPptx } from "../make-pptx-fixture.mjs";
import { Deck } from "../../src/engines/pptx/model.ts";
import {
  PRESET_GROUPS,
  PRESET_NAMES,
  hasPreset,
  presetDefaults,
  presetGeometry,
  presetHandle,
  presetLabel,
  toSvgPath,
} from "../../src/engines/pptx/presetShapes.ts";

const win = new JSDOM("").window;
if (!globalThis.DOMParser) globalThis.DOMParser = win.DOMParser;
if (!globalThis.XMLSerializer) globalThis.XMLSerializer = win.XMLSerializer;

const REQUIRED = [
  "roundRect", "triangle", "rtTriangle", "diamond", "pentagon", "hexagon", "octagon", "parallelogram", "trapezoid",
  "rightArrow", "leftArrow", "upArrow", "downArrow", "leftRightArrow", "upDownArrow", "chevron", "homePlate",
  "star5", "star6", "star8", "heart", "lightningBolt", "cloud", "wedgeRectCallout", "wedgeRoundRectCallout",
  "wedgeEllipseCallout", "flowChartProcess", "flowChartDecision", "flowChartTerminator", "flowChartDocument",
  "flowChartInputOutput", "plus", "donut", "arc", "noSmoking", "can", "cube", "snip1Rect", "round2SameRect",
];

const allNums = (paths) => paths.flatMap((p) => p.cmds.flatMap((c) => c.slice(1)));

test("갤러리에 35종 이상, 카드가 요구한 모양이 모두 있고 이름은 한국어다", () => {
  const items = PRESET_GROUPS.flatMap((g) => g.items);
  assert.ok(items.length >= 35, `갤러리 도형 ${items.length}개`);
  for (const n of REQUIRED) {
    assert.ok(hasPreset(n), `${n} 이(가) 있어야 해요`);
    assert.ok(items.includes(n), `${n} 이(가) 갤러리에 있어야 해요`);
    assert.match(presetLabel(n), /[가-힣]/, `${n}의 이름은 한국어`);
  }
  assert.deepEqual(PRESET_GROUPS.map((g) => g.label), ["사각형", "기본 도형", "화살표", "별", "말풍선", "순서도"]);
});

test("모든 모양의 경로가 여러 크기·극단 조절값에서도 유한한 좌표를 낸다", () => {
  const sizes = [[100, 60], [60, 100], [1, 1], [0, 0], [3000000, 1000000], [500, 0]];
  const wild = [undefined, { adj: -999999, adj1: -999999, adj2: 999999, adj3: 1e9 }, { adj: 1e9, adj1: 1e9, adj2: -1e9 }, { adj: NaN }];
  for (const prst of PRESET_NAMES) {
    for (const [w, h] of sizes)
      for (const adj of wild) {
        const paths = presetGeometry(prst, w, h, adj);
        assert.ok(paths.length > 0, `${prst} 경로 있음`);
        const nums = allNums(paths);
        assert.ok(nums.length > 0, `${prst} 좌표 있음`);
        for (const n of nums) assert.ok(Number.isFinite(n), `${prst} ${w}x${h} ${JSON.stringify(adj)}: ${n}`);
        for (const p of paths) assert.equal(p.cmds[0][0], "M", `${prst} 경로는 M으로 시작`);
      }
    // 보통 크기에서는 상자 안팎 조금(구름 등)까지만
    const nums = allNums(presetGeometry(prst, 100, 60));
    const xs = nums.filter((_, i) => i % 2 === 0);
    assert.ok(Math.min(...xs) >= -1 && Math.max(...xs) <= 101 || prst.includes("Callout") || prst === "heart" || (prst === "star10" && Math.min(...xs) >= -3 && Math.max(...xs) <= 103), `${prst} 가로 범위`);
    assert.ok(toSvgPath(presetGeometry(prst, 100, 60)[0].cmds).startsWith("M"));
  }
});

test("모르는 prst는 사각형으로 그린다", () => {
  assert.deepEqual(presetGeometry("someUnknownShape", 10, 20), presetGeometry("rect", 10, 20));
});

test("기본 조절값은 ECMA-376 기본값과 같다", () => {
  assert.deepEqual(presetDefaults("roundRect"), { adj: 16667 });
  assert.deepEqual(presetDefaults("rightArrow"), { adj1: 50000, adj2: 50000 });
  assert.deepEqual(presetDefaults("star5"), { adj: 19098 });
  assert.deepEqual(presetDefaults("wedgeRectCallout"), { adj1: -20833, adj2: 62500 });
  assert.deepEqual(presetDefaults("octagon"), { adj: 29289 });
  assert.deepEqual(presetDefaults("can"), { adj: 25000 });
});

test("노란 조절점: 자기 자리를 넣으면 같은 값이 나오고, 끌면 모양이 바뀐다", () => {
  let withHandle = 0;
  for (const prst of PRESET_NAMES) {
    const h = presetHandle(prst, 200, 120);
    if (!h) continue;
    withHandle++;
    assert.ok(Number.isFinite(h.x) && Number.isFinite(h.y), `${prst} 조절점 자리`);
    const back = h.set(h.x, h.y);
    const def = presetDefaults(prst);
    for (const [k, v] of Object.entries(back)) assert.ok(Math.abs(v - (def[k] ?? v)) <= 2, `${prst} ${k}: ${v} vs ${def[k]}`);
  }
  assert.ok(withHandle >= 25, `조절점 있는 모양 ${withHandle}개`);
  const rr = presetHandle("roundRect", 200, 120);
  const adj = rr.set(60, 0);
  assert.equal(adj.adj, 50000);
  assert.notDeepEqual(presetGeometry("roundRect", 200, 120, adj), presetGeometry("roundRect", 200, 120));
});

test("새로 만든 프리셋 도형은 한국어 이름·prst·조절값이 저장→다시 열기에서 유지된다", () => {
  const deck = Deck.open(buildPptx());
  const box = { x: 1000000, y: 1000000, w: 2000000, h: 1200000 };
  const id = deck.addShape(0, "roundRect", box, "");
  const s = deck.slides()[0].shapes.find((x) => x.id === id);
  assert.equal(s.geom, "roundRect");
  assert.equal(s.kind, "shape");
  assert.equal(s.name, `둥근 사각형 ${id}`);
  assert.equal(s.adj, undefined);
  deck.setAdj(0, id, { adj: 30000 });
  const arrow = deck.addShape(0, "rightArrow", { ...box, y: 3000000 }, "");
  // 예전 방식도 그대로
  const rect = deck.addShape(0, "rect", box, "");
  const ell = deck.addShape(0, "ellipse", box, "");

  const saved = deck.save();
  assert.match(strFromU8(unzipSync(saved)["ppt/slides/slide1.xml"]), /<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 30000"\/><\/a:avLst><\/a:prstGeom>/);
  const again = Deck.open(saved);
  const shapes = again.slides()[0].shapes;
  const back = shapes.find((x) => x.id === id);
  assert.equal(back.geom, "roundRect");
  assert.deepEqual(back.adj, { adj: 30000 });
  assert.deepEqual({ x: back.x, y: back.y, w: back.w, h: back.h }, box);
  assert.equal(shapes.find((x) => x.id === arrow).geom, "rightArrow");
  assert.equal(shapes.find((x) => x.id === arrow).name, `오른쪽 화살표 ${arrow}`);
  assert.equal(shapes.find((x) => x.id === rect).name, `사각형 ${rect}`);
  assert.equal(shapes.find((x) => x.id === ell).geom, "ellipse");
  assert.equal(shapes.find((x) => x.id === ell).name, `타원 ${ell}`);

  // 조절값 바꾸기는 되돌리기 한 번에 빠진다
  again.setAdj(0, id, { adj: 5000 });
  assert.deepEqual(again.slides()[0].shapes.find((x) => x.id === id).adj, { adj: 5000 });
  again.undo();
  assert.deepEqual(again.slides()[0].shapes.find((x) => x.id === id).adj, { adj: 30000 });
});

test("다른 프로그램이 만든 pptx의 프리셋 도형과 a:avLst 값을 읽는다", () => {
  const files = unzipSync(buildPptx());
  const name = "ppt/slides/slide1.xml";
  const xml = strFromU8(files[name]);
  const sp = (id, prst, av) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="100" y="200"/><a:ext cx="3000000" cy="1500000"/></a:xfrm><a:prstGeom prst="${prst}">${av}</a:prstGeom>` +
    `<a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
  const extra =
    sp(901, "wedgeRoundRectCallout", '<a:avLst><a:gd name="adj1" fmla="val -35000"/><a:gd name="adj2" fmla="val 80000"/><a:gd name="adj3" fmla="val 16667"/></a:avLst>') +
    sp(902, "star5", "<a:avLst/>") +
    sp(903, "chevron", '<a:avLst><a:gd name="adj" fmla="val 30000"/></a:avLst>') +
    sp(904, "flowChartDocument", "") +
    sp(905, "teardrop", '<a:avLst><a:gd name="adj" fmla="*/ 1 2 3"/></a:avLst>');
  files[name] = strToU8(xml.replace("</p:spTree>", `${extra}</p:spTree>`));
  const deck = Deck.open(zipSync(files));
  const got = Object.fromEntries(deck.slides()[0].shapes.filter((s) => s.id > 900).map((s) => [s.id, s]));
  assert.equal(got[901].geom, "wedgeRoundRectCallout");
  assert.deepEqual(got[901].adj, { adj1: -35000, adj2: 80000, adj3: 16667 });
  assert.equal(got[902].geom, "star5");
  assert.equal(got[902].adj, undefined);
  assert.deepEqual(got[903].adj, { adj: 30000 });
  assert.equal(got[904].geom, "flowChartDocument");
  // 공식(val 아님)은 무시, 모르는 모양은 사각형 경로
  assert.equal(got[905].adj, undefined);
  assert.deepEqual(presetGeometry(got[905].geom, 10, 10), presetGeometry("rect", 10, 10));
  // 말풍선 꼬리는 읽은 adj 자리(아래쪽 밖)로 간다
  const ys = allNums(presetGeometry("wedgeRoundRectCallout", 300, 150, got[901].adj)).filter((_, i) => i % 2 === 1);
  assert.ok(Math.max(...ys) > 150 + 150 * 0.2, "꼬리가 상자 아래로 나가야 해요");
  // 다시 저장해도 그대로
  const again = Deck.open(deck.save());
  assert.deepEqual(again.slides()[0].shapes.find((s) => s.id === 901).adj, got[901].adj);
});
