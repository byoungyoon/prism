// 한글 시험용 발표자료 만들기 (slide 3장: 제목·본문·도형). `node scripts/make-pptx-fixture.mjs`
// → shots/fixtures/발표자료.pptx. The test (scripts/test/pptxFixture.test.mjs) imports buildPptx().
import { zipSync, strToU8 } from "fflate";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** a text box with paragraphs (Korean) */
const textBox = (id, name, [x, y, w, h], paras, size = 2000) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
  `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
  `<p:txBody><a:bodyPr/><a:lstStyle/>${paras.map((t) => `<a:p><a:r><a:rPr lang="ko-KR" sz="${size}"/><a:t>${esc(t)}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`;

/** a plain shape (rect or ellipse) with a fill */
const shape = (id, name, prst, [x, y, w, h], fill) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
  `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>` +
  `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill></p:spPr></p:sp>`;

const slideXml = (shapes) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld ${NS}><p:cSld><p:spTree>` +
  `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}` +
  `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

const SLIDES = [
  [
    textBox(2, "제목", [600000, 500000, 10992000, 1100000], ["회사 소개 발표"], 4400),
    textBox(3, "본문", [600000, 2000000, 10992000, 1200000], ["2026년 상반기 한글 시험 문서", "제목·본문·도형이 함께 들어 있어요"]),
    shape(4, "사각형", "rect", [600000, 4200000, 3000000, 1600000], "F5B301"),
  ],
  [
    textBox(2, "제목", [600000, 500000, 10992000, 1100000], ["사업 현황"], 4000),
    textBox(3, "본문", [600000, 2000000, 10992000, 2400000], ["매출 전년 대비 12% 성장", "신규 고객 340곳 확보", "해외 사무소 두 곳 개소"]),
  ],
  [
    textBox(2, "제목", [600000, 500000, 10992000, 1100000], ["향후 계획"], 4000),
    shape(3, "타원", "ellipse", [600000, 2200000, 2400000, 2400000], "4A90D9"),
    textBox(4, "설명", [3400000, 2600000, 8000000, 1600000], ["3분기: 신제품 출시", "4분기: 파트너 확대"]),
  ],
];

/** the .pptx package as bytes: presentation, three slides, theme-less minimal parts */
export function buildPptx() {
  const files = {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      SLIDES.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("") +
      "</Types>",
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>',
    "ppt/presentation.xml":
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:presentation ${NS}><p:sldIdLst>` +
      SLIDES.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("") +
      '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    "ppt/_rels/presentation.xml.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      SLIDES.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join("") +
      "</Relationships>",
  };
  SLIDES.forEach((shapes, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = slideXml(shapes);
  });
  const zipped = {};
  for (const [name, xml] of Object.entries(files)) zipped[name] = strToU8(xml);
  return zipSync(zipped, { level: 6 });
}

// run directly: write the fixture into shots/fixtures (shots/ is git-ignored)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = join(dirname(fileURLToPath(import.meta.url)), "..", "shots", "fixtures", "발표자료.pptx");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buildPptx());
  console.log(`만들었어요: ${out}`);
}
