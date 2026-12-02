# PPTX 탭: 피그마식 캔버스 + 에이전트 커서 (T-3 설계)

## 1. 엔진 선택

- **문서 모델(진실의 원천) = 자체 TS pptx 모델 (`src/engines/pptx/model.ts`).**
  처음엔 deckcraft 웹판을 숨은 iframe으로 두고 그 위에 캔버스를 얹으려 했으나, 이 개발 환경에
  deckcraft 소스·빌드 도구(trunk)가 없어 빌드·시험이 불가능했다. 그래서 pptx(zip+XML)를 직접 읽고 쓰는
  작은 모델을 만들었다(fflate로 압축 풀기/묶기, DOMParser로 XML).
  - 왕복 손실 최소화: 손대지 않은 부분(테마·레이아웃·노트·미디어·애니메이션)은 받은 바이트 그대로
    다시 쓴다. 고친 슬라이드도 XML 노드만 바꿔(`a:off`/`a:ext`, `a:t` 등) 모르는 속성은 남긴다.
  - 요소 id = pptx 도형 id(`p:cNvPr id`). 에이전트(deckcraft-cli)가 같은 파일에서 같은 id를 쓴다고 가정한다.
    못 찾으면 커서는 해당 슬라이드 프레임으로 간다.
- **조작 방식 = figcraft 응용.** figcraft는 pptx를 못 읽으므로 문서 모델로 쓰지 않고, 작동 원리
  (무한 보드 위 슬라이드=프레임, 클릭 선택·드래그 이동·8방향 크기 조절·맞춤선, 레이어 목록, 속성 패널,
  멀티플레이어 커서)를 Prism 화면(React)에서 이 모델 위에 다시 만든다.
- deckcraft 웹판이 있는 빌드에서도 PPTX 탭은 캔버스를 쓴다. 에이전트 도구(`deckcraft-cli mcp`)는 그대로.

## 2. 데이터 흐름

```
총괄 폴더/발표자료.pptx ─(readFileBytes)→ Deck.open → slides() → DeckEditor(캔버스·레이어·속성)
        ▲                                                     │ 사람 조작 → Deck.setBox/setText/…
        │                                                     ▼
        └──────────(Deck.save → leadFileSave, 잠깐 모아 저장)◀─┘
에이전트: deckcraft-cli mcp → 같은 파일 저장 → 1.5초마다 도장 확인 → 바뀌면 다시 불러옴(사람이 편집 중이 아닐 때)
불러오기: 다른 pptx 선택 → 화면 안 확인 → 발표자료.pptx 덮어쓰기.  내보내기: Deck.save → 저장 위치 선택.
```

- 한글: 텍스트는 문서 글꼴 → `FALLBACK_FONTS`(Pretendard·Apple SD Gothic Neo·맑은 고딕·Noto Sans KR) 순.
  저장 시 글자는 UTF-8 XML 그대로. T-2의 `fonts.rs`/deckcraft 글꼴 대체도 유지.
- **동시 편집 한계:** 사람과 에이전트가 같은 파일을 동시에 고치면 마지막에 저장한 쪽이 이긴다.
  사람이 편집 중(드래그·글자 입력, 저장 대기)이면 외부 변경을 잠시 미루고, 끝나면 다시 불러온다.

## 3. 커서 이벤트 전달 (백엔드 → 화면)

- 에이전트 도구 호출 훅 → `team.rs` → 도구 **시작(start)·끝(end)** 시점에 `engine://cursor` 이벤트
  `{projectId, agentId, name, call, phase}`. 원격 화면에도 같은 이벤트가 간다(`remote.rs` EVENTS).
- 화면: `src/engines/AgentCursors.tsx` — 에이전트별 색·이름표 화살표. 캔버스가 넘기는
  `resolve(call)`이 (슬라이드 번호, 요소 id) → 캔버스 화면 사각형으로 바꾼다. 커서가 부드럽게 이동하고
  대상에 같은 색 테두리. 끝나고 1.5초 뒤 테두리 해제, 90초 뒤 커서 흐려짐. 클릭을 막지 않고 동작 줄이기 설정을 따른다.

## 4. 조각

1. 엔진/변환: `src/engines/pptx/model.ts` + `SlideView.tsx` (팀장).
2. 커서: `engine://cursor`(백엔드, 팀장) + `AgentCursors.tsx`(T-11).
3. 캔버스 UI: `src/engines/pptx/DeckEditor.tsx`·`DeckCanvas`·`LayersPanel`·`PropsPanel` (T-12).
4. 탭 연결: `src/modes/DeckPreview.tsx`를 캔버스로 교체(T-2 결과 위에서; 드래그 영역 명령·한글 글꼴 대체·
   츄르/지식 숨김 유지).
