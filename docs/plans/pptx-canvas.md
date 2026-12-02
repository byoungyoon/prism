# PPTX 탭: 피그마식 캔버스 + 에이전트 커서 (T-3 설계)

## 1. 엔진 선택

- **문서 모델(진실의 원천) = deckcraft.** 불러오기·내보내기가 pptx여야 하고 왕복 손실이 적어야 한다.
  deckcraft는 pptx를 직접 열고 저장한다(레이아웃·플레이스홀더·노트·테마 보존). 에이전트는 이미
  `deckcraft-cli mcp`로 같은 파일(`발표자료.pptx`)을 고친다.
- **조작 방식 = figcraft 응용.** figcraft는 pptx를 못 읽는다. pptx → figcraft 문서로 바꾸면 레이아웃·
  플레이스홀더·애니메이션·노트가 빠진다. 그래서 figcraft 엔진을 문서 모델로 쓰지 않고, figcraft의
  작동 원리(무한 캔버스 위 슬라이드=프레임, 클릭 선택·드래그 이동·8방향 크기 조절, 레이어 목록,
  속성 패널, 멀티플레이어 커서)를 Prism 화면에서 deckcraft 모델 위에 다시 만든다.

## 2. 데이터 흐름

```
발표자료.pptx ─(file.openBytes)→ deckcraft 웹판(숨은 iframe, window.deckcraft)
      ▲                              │ slide.inspect / docInspect → DeckModel(슬라이드·요소·상자·글자·채우기)
      │                              │ 슬라이드 그림(렌더) → 각 프레임 배경
      │                              ▼
      │                    Prism 캔버스(React): 프레임·선택 상자·손잡이·레이어·속성
      │                              │ 사용자 조작 → deckcraft 명령(위치·크기·글자·채우기·추가·삭제)
      └──(file.saveBytes, 디바운스 저장)◀┘
에이전트: deckcraft-cli mcp → 같은 파일 저장 → 파일 도장 바뀜 → 캔버스 다시 불러옴(편집 중이 아니면)
```

- 내부 모델 모듈: `src/engines/deckModel.ts` — `DeckDoc` 인터페이스(open/save bytes, slides(),
  shapes(slide), render(slide), moveResize, setText, setFill, add/delete/reorder shape·slide).
- 요소 id는 pptx의 도형 id(cNvPr)를 그대로 쓴다. 웹판과 CLI가 같은 파일에서 같은 id를 내는지 확인한다
  (에이전트 커서가 캔버스의 같은 요소를 가리키려면 필요).
- 내보내기는 `file.saveBytes {format:"pptx"}` 그대로. 한글은 T-2의 글꼴 대체를 유지한다.

## 3. 커서 이벤트 전달 (백엔드 → 화면)

- 이미 있는 길: 에이전트 도구 호출 훅 → `team.rs engine_call()` → `Activity.engine`(EngineCall) → 화면.
- 추가: 도구 **시작 시점**(PreToolUse)에 `engine-cursor` 이벤트를 바로 내보내 커서가 편집보다 먼저
  대상에 도착하게 한다. 내용: `{project, agent, name, engine, tool, input, at, phase: start|end}`.
- 화면: `src/engines/AgentCursors.tsx` — 에이전트별 색(`colorOf`)·이름표 커서. 호출 → (슬라이드, 요소 id)
  → 캔버스가 주는 `boxOf(slide, id)`로 위치 계산 → 커서가 부드럽게 이동, 대상 요소에 같은 색 테두리 강조.
  90초 지나면 흐려짐. 포인터 이벤트를 받지 않는다. 동작 줄이기 설정을 따른다.

## 4. 조각

1. 엔진/변환: `deckModel.ts` + 왕복 시험(한글 포함) + id 안정성 확인.
2. 커서 이벤트: `engine-cursor` 이벤트(백엔드) + `AgentCursors.tsx`(화면, 독립 데모로 확인).
3. 캔버스 UI: `src/modes` PPTX 탭을 캔버스로 교체. **T-2가 팀 브랜치에 들어간 뒤** 그 위에서 한다
   (드래그 영역 명령·한글 글꼴 대체·츄르/지식 숨김 유지).
