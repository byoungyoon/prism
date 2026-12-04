// A tiny PDF writer: one JPEG picture per page, filling the page. No fonts are embedded (the text is
// already drawn into the picture), so 한글 always looks the way it did on screen. Pure: runs in node too.

export interface PdfPage {
  /** the page picture, JPEG bytes (baseline or progressive; RGB) */
  jpeg: Uint8Array;
  /** picture size in pixels */
  px: { w: number; h: number };
  /** page size in points (1/72 inch) */
  pt: { w: number; h: number };
}

const enc = new TextEncoder();
const num = (n: number) => String(Math.round(n * 100) / 100);

export function buildPdf(pages: PdfPage[], title = ""): Uint8Array {
  if (!pages.length) throw new Error("PDF에 넣을 페이지가 없어요");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const offsets: number[] = [];
  const push = (b: Uint8Array | string) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    chunks.push(u);
    size += u.length;
  };
  // object numbers: 1 catalog, 2 pages, 3 info, then per page: page, content, image
  const pageObj = (i: number) => 4 + i * 3;
  const total = 3 + pages.length * 3;
  const obj = (n: number, body: string) => {
    offsets[n] = size;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  obj(3, `<< /Title ${utf16Hex(title)} /Producer (Prism) >>`);
  pages.forEach((p, i) => {
    const n = pageObj(i);
    const w = num(p.pt.w);
    const h = num(p.pt.h);
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    offsets[n + 2] = size;
    push(`${n + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(p.px.w)} /Height ${Math.round(p.px.h)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
    push(p.jpeg);
    push("\nendstream\nendobj\n");
  });

  const xref = size;
  let table = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= total; n++) table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** a PDF text string in UTF-16BE (so a 한글 title reads right in the viewer) */
function utf16Hex(s: string): string {
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}
