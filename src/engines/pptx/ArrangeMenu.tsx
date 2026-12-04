// 정렬 ▾ 메뉴: 맞춤 6개 · 같은 간격 배분 2개 · 90° 회전 2개 · 뒤집기 2개 (파워포인트의 '정렬' 메뉴).
import { applyArrange, type ArrangeCmd } from "./arrange";
import type { Deck } from "./model";
import { ToolMenu, type MenuItem } from "./ToolMenu";

const ITEMS: { label: string; cmd: ArrangeCmd; min: number; sep?: boolean; title?: string }[] = [
  { label: "왼쪽 맞춤", cmd: { do: "align", how: "left" }, min: 1 },
  { label: "가운데 맞춤", cmd: { do: "align", how: "center" }, min: 1 },
  { label: "오른쪽 맞춤", cmd: { do: "align", how: "right" }, min: 1 },
  { label: "위쪽 맞춤", cmd: { do: "align", how: "top" }, min: 1, sep: true },
  { label: "중간 맞춤", cmd: { do: "align", how: "middle" }, min: 1 },
  { label: "아래쪽 맞춤", cmd: { do: "align", how: "bottom" }, min: 1 },
  { label: "가로 간격 동일하게", cmd: { do: "distribute", axis: "h" }, min: 3, sep: true, title: "3개 이상 골라야 해요" },
  { label: "세로 간격 동일하게", cmd: { do: "distribute", axis: "v" }, min: 3, title: "3개 이상 골라야 해요" },
  { label: "오른쪽으로 90° 회전", cmd: { do: "rotate", by: 90 }, min: 1, sep: true },
  { label: "왼쪽으로 90° 회전", cmd: { do: "rotate", by: -90 }, min: 1 },
  { label: "좌우 대칭", cmd: { do: "flip", axis: "h" }, min: 1, sep: true },
  { label: "상하 대칭", cmd: { do: "flip", axis: "v" }, min: 1 },
];

export function ArrangeMenu({ deck, slide, ids, onChange, onError }: { deck: Deck; slide: number; ids: number[]; onChange(): void; onError?(msg: string): void }) {
  const items: MenuItem[] = ITEMS.map((it) => ({
    label: it.label,
    sep: it.sep,
    title: it.title ?? (it.cmd.do === "align" ? (ids.length === 1 ? "하나만 골랐을 때는 슬라이드에 맞춰요" : "고른 도형들끼리 맞춰요") : undefined),
    disabled: ids.length < it.min,
    run: () => {
      try {
        if (applyArrange(deck, slide, ids, it.cmd)) onChange();
      } catch (e) {
        onError?.(`정렬하지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  }));
  return <ToolMenu label="정렬 ▾" ariaLabel="정렬" title="맞춤 · 같은 간격 배분 · 회전 · 뒤집기" disabled={!ids.length} items={items} />;
}
