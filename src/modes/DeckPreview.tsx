// The PPTX tab's editor: the 총괄 folder's 발표자료.pptx opened in the PPTX canvas (DeckEditor).
// Outside changes (the AI's edits) come in through the file watch (lead-file://changed), or by polling
// the stamp when the watch can't run. Edits made here are saved back after a short pause. The watch and
// the polling stop while the tab is not on screen. Agent cursors (AgentCursors) show over the board.
// While the AI works, its unsaved deck comes in live (src/slides/liveDeck.ts): shown right away, merged
// under the person's edits, never saved from here on its own.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { save as pickSavePath } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { api, type DeckHistory, type DeckLiveEvent, type EngineCall } from "../lib/api";
import { isRemote } from "../lib/transport";
import { useApp } from "../store";
import { Deck, type Box, type Shape, type Slide } from "../engines/pptx/model";
import { DeckEditor } from "../engines/pptx/DeckEditor";
import { placeOf } from "../engines/pptx/canvasMath";
import type { CanvasApi } from "../engines/pptx/DeckCanvas";
import { AgentCursors } from "../engines/AgentCursors";
import { type Box as ScreenBox } from "../engines/locate";
import { colorOf } from "../components/critters/state";
import { boxOnFrame, callTarget, liveFocus } from "../slides/liveDeck";
import { useLiveDeck } from "../slides/useLiveDeck";
import { LIVE_MARK_MS, LiveMarks, type LiveMark } from "../slides/LiveMarks";
import { fromBase64, toBase64 } from "../engines/bytes";
import { assignedOwners } from "../engines/pptx/owners";
import { DeckDrafting, DeckStarter } from "./DeckStarter";
import { regionNote } from "./deckRegionNote";
import { addKind, planMerge, retryDelay, sameSnap, snapshot, type MergeOp, type Snap } from "../engines/pptx/sync";

/** the deck a work folder opens first (Prism Slides tabs can open others) */
export const DEFAULT_DECK_FILE = "발표자료.pptx";
const TICK_MS = 1500;
const RETRY_MS = 1500;
const NOTICE_MS = 6000;
const SAVE_MS = 1000;
const DRAFT_MS = 300;
const FLASH_MS = 2000;
/** the person touched the board this recently: the view does not jump to the AI's slide */
const FOLLOW_QUIET_MS = 4000;
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** a slide's content as one string: a change in it means the slide was edited */
const slideSig = (s: Slide) => `${s.background}\n${JSON.stringify(s.shapes)}`;
const sigsOf = (d: Deck) => new Map(d.slides().map((s) => [s.path, slideSig(s)] as const));

/** a small hash of the view (pan and zoom), so the cursors re-place when the board moves */
const viewKey = (v: { panX: number; panY: number; zoom: number }) => {
  let h = 0;
  for (const c of `${v.panX}|${v.panY}|${v.zoom}`) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
};

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export type SaveState = "idle" | "pending" | "saving" | "retrying" | "saved";

/** the file's ops applied to a deck (the merge of the person's edits over the file's version) */
function applyOps(deck: Deck, ops: MergeOp[]) {
  if (!ops.length) return;
  const paths = deck.slides().map((s) => s.path);
  deck.batch(() => {
    for (const o of ops) {
      const index = paths.indexOf(o.path);
      if (index < 0) continue;
      try {
        switch (o.op) {
          case "box":
            deck.setBox(index, o.id, o.box);
            break;
          case "rot":
            deck.setRotation(index, o.id, o.rot);
            break;
          case "name":
            deck.setName(index, o.id, o.name);
            break;
          case "fill":
            deck.setFill(index, o.id, o.fill);
            break;
          case "text":
            deck.setText(index, o.id, o.text);
            break;
          case "delete":
            deck.deleteShapes(index, [o.id]);
            break;
          case "add": {
            const s = o.shape;
            const id = deck.addShape(index, addKind(s), { x: s.x, y: s.y, w: s.w, h: s.h }, s.text);
            deck.setName(index, id, s.name);
            if (s.fill) deck.setFill(index, id, s.fill);
            break;
          }
        }
      } catch {
        // a shape that can't take this change (e.g. text on a picture) stays as the file has it
      }
    }
  });
}

const PPTX_KIND = { label: "PowerPoint", ext: "pptx", mime: PPTX_MIME };
const PDF_KIND = { label: "PDF", ext: "pdf", mime: "application/pdf" };

/**
 * the deck to hand out (pptx로 저장): what lies wholly on the work area (작업대, off the slide) is left
 * out. 발표자료.pptx itself keeps it where it is — PowerPoint and Keynote treat off-slide shapes as
 * their own pasteboard (kept, never shown in a show or PDF), so reopening brings them back.
 */
function withoutWorkArea(bytes: Uint8Array): Uint8Array {
  const out = Deck.open(bytes);
  try {
    let cut = false;
    for (const sl of out.slides()) {
      const ids = sl.shapes.filter((s) => placeOf(s, sl) === "out").map((s) => s.id);
      if (ids.length) {
        out.deleteShapes(sl.index, ids);
        cut = true;
      }
    }
    return cut ? out.save() : bytes;
  } finally {
    out.dispose();
  }
}

/** desktop and web both save through the browser's download when the native save dialog isn't there */
async function saveDeck(name: string, bytes: Uint8Array, kind: { label: string; ext: string; mime: string } = PPTX_KIND): Promise<void> {
  if (!isRemote && "__TAURI_INTERNALS__" in window) {
    const path = await pickSavePath({ defaultPath: name, filters: [{ name: kind.label, extensions: [kind.ext] }] });
    if (!path) return;
    await api.writeFileBytes(path, toBase64(bytes));
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: kind.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** a region the person picked on the board: it stays drawn (numbered) until they remove it */
interface Pick {
  key: number;
  slide: number;
  box: Box;
  slideInfo: Slide;
  hit: Shape[];
}

/** ① ② ③ … (past ⑳ plain digits) */
const circled = (n: number) => (n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`);

/** the picked regions, drawn over the canvas with their numbers and a × to remove each */
function RegionMarks({ canvas, picks, onRemove }: { canvas: CanvasApi; picks: Pick[]; onRemove(key: number): void }) {
  return (
    <>
      {picks.map((p, i) => {
        const f = canvas.boxToScreen(p.slide, null);
        if (!f || !p.slideInfo.width) return null;
        const k = f.width / p.slideInfo.width;
        const left = f.left + p.box.x * k;
        const top = f.top + p.box.y * k;
        return (
          <div
            key={p.key}
            data-region={i + 1}
            className="absolute rounded-[3px]"
            style={{ left, top, width: p.box.w * k, height: p.box.h * k, border: "2px solid var(--amber)", background: "color-mix(in srgb, var(--amber) 12%, transparent)" }}
          >
            <span
              className="absolute -top-2.5 -left-2.5 grid size-5 place-items-center rounded-full text-[11px] font-bold"
              style={{ background: "var(--amber)", color: "#2B2520", boxShadow: "var(--shadow)" }}
            >
              {i + 1}
            </span>
            <button
              type="button"
              aria-label={`${i + 1}번 영역 지우기`}
              title={`${i + 1}번 영역 지우기`}
              className="pointer-events-auto absolute -top-2.5 -right-2.5 grid size-5 place-items-center rounded-full border-0 text-[12px] leading-none"
              style={{ background: "var(--bg2)", color: "var(--text)", boxShadow: "var(--shadow)" }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onRemove(p.key);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
    </>
  );
}

export function DeckPreview({ hidden = false, file = DEFAULT_DECK_FILE, onSaveState }: { hidden?: boolean; file?: string; onSaveState?: (state: SaveState) => void }) {
  const MAIN_FILE = file; // the file this preview edits (a Prism Slides tab; the main file by default)
  const pid = useApp((s) => s.projectId);
  const teamAgents = useApp((s) => (s.projectId ? s.teams[s.projectId]?.agents : undefined));
  const teamTasks = useApp((s) => (s.projectId ? s.teams[s.projectId]?.tasks : undefined));
  const setError = useApp((s) => s.setError);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [status, setStatus] = useState<"loading" | "empty" | "ready">("loading");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  useEffect(() => onSaveState?.(saveState), [saveState]);
  const [notice, setNotice] = useState("");
  /** a leftover draft from a save that never finished, waiting for the person's choice */
  const [draftOffer, setDraftOffer] = useState<string | null>(null);
  const [flash, setFlash] = useState<number[]>([]);
  /** Prism Slides: the worker name working on each slide (0-based index) */
  const [owners, setOwners] = useState<Record<number, string>>({});
  const [history, setHistory] = useState<DeckHistory | null>(null);
  const [region, setRegion] = useState(false);
  const [picks, setPicks] = useState<Pick[]>([]);
  const pickKey = useRef(0);
  /** one order for every picked region */
  const [order, setOrder] = useState("");
  const [sendingOrder, setSendingOrder] = useState(false);
  const [confirmBytes, setConfirmBytes] = useState<Uint8Array | null>(null);
  const [inView, setInView] = useState(true);
  /** the 시작 도우미 sent a draft order at this time: a progress view until the file shows up */
  const [drafting, setDrafting] = useState<number | null>(null);
  const [docVisible, setDocVisible] = useState(() => !document.hidden);
  const root = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // ── refs: what the timers and the watch read, without re-running the effects ──
  const pidRef = useRef<string | null>(pid);
  pidRef.current = pid;
  const teamAgentsRef = useRef(teamAgents);
  teamAgentsRef.current = teamAgents;
  const deckRef = useRef<Deck | null>(null);
  const seenStamp = useRef(""); // stamp of the copy the board shows (or of our last save)
  /** the file as both sides last agreed on (the base of a 3-way merge); null before the first load */
  const baseSnap = useRef<Snap | null>(null);
  const dirty = useRef(false); // edits not saved yet
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const savingRef = useRef(false);
  const saveAgain = useRef(false);
  const retries = useRef(0); // failed save attempts in a row (the wait grows: 1s, 2s … 15s)
  const holdSave = useRef(false); // a leftover draft is waiting for the choice: nothing is written meanwhile
  const draftChecked = useRef(false);
  const flushRef = useRef<((p?: string) => Promise<boolean>) | undefined>(undefined);
  /** failed writes waiting for a retry, each with the bytes it must write and the project it belongs to */
  const retryJobs = useRef(new Map<string, { b64: string; snap: Snap; n: number; timer: ReturnType<typeof setTimeout> | undefined }>());
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** closing the window: saves everything waiting (set after flushSave; true when all landed) */
  const closeRef = useRef<(() => Promise<boolean>) | undefined>(undefined);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const busyRef = useRef(false); // a drag or a typed label on the board
  const pendingLoad = useRef(false); // an outside change came in while busy: load it after
  const loadingRef = useRef(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** the AI's last live copy as it came (the base when the next copy or the file comes in); null: none since the file */
  const liveBase = useRef<Snap | null>(null);
  /** a live copy that came while the board was busy: applied on release */
  const pendingLive = useRef<{ bytes: Uint8Array; ev: DeckLiveEvent } | null>(null);
  /** the slide each AI was last seen on (live copies), for the cursors */
  const aiSlide = useRef(new Map<string, number>());
  const lastTouch = useRef(0); // the person's last edit on the board
  const [mark, setMark] = useState<LiveMark | null>(null);
  const [follow, setFollow] = useState<{ slide: number; seq: number } | undefined>(undefined);
  const liveSeq = useRef(0);
  const markTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // on screen: the tab is shown, the element is visible, and the window is in front
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const onVis = () => setDocVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  const active = !hidden && inView && docVisible;

  const refreshHistory = useCallback(() => {
    const p = pidRef.current;
    if (p) void api.deckHistory(p).then(setHistory).catch(() => undefined);
  }, []);

  /** shows a new Deck: slide and selection state stay in DeckEditor; changed slides flash */
  const applyDeck = useCallback(
    (next: Deck) => {
      const prev = deckRef.current;
      deckRef.current = next;
      setDeck(next);
      setStatus("ready");
      if (prev) {
        const before = sigsOf(prev);
        const changed = next
          .slides()
          .map((s, i) => (before.get(s.path) === slideSig(s) ? -1 : i))
          .filter((i) => i >= 0);
        if (changed.length) {
          setFlash(changed);
          clearTimeout(flashTimer.current);
          flashTimer.current = setTimeout(() => setFlash([]), FLASH_MS);
        }
      }
      refreshHistory();
    },
    [refreshHistory],
  );

  /** a short notice in the top bar (e.g. a merge that had a conflict) */
  const say = useCallback((text: string) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), NOTICE_MS);
  }, []);

  /** reads the file when its stamp changed; false means it failed (the caller retries quietly) */
  const loadFromFile = useCallback(
    async (p: string): Promise<boolean> => {
      if (loadingRef.current) return true;
      // the board is busy or a save is running: the outside change waits for them
      if (busyRef.current || savingRef.current) {
        pendingLoad.current = true;
        return true;
      }
      loadingRef.current = true;
      try {
        const stamp = await api.leadFileStamp(p, MAIN_FILE);
        if (pidRef.current !== p) return true;
        if (stamp === "missing") {
          if (!deckRef.current) setStatus("empty");
          return true;
        }
        if (stamp === seenStamp.current) return true;
        const got = await api.leadFileBytes(p, MAIN_FILE);
        if (pidRef.current !== p) return true;
        const next = Deck.open(fromBase64(got.b64));
        seenStamp.current = got.stamp;
        const remote = snapshot(next.slides());
        // the board showed the AI's live copy: what the person changed is measured against that copy
        const live = liveBase.current;
        liveBase.current = null;
        const base = live ?? baseSnap.current;
        const prev = deckRef.current;
        if (prev && (dirty.current || live) && base) {
          // unsaved edits here: the file's change is merged under them, element by element
          if (!live && sameSnap(base, remote)) return true; // the file still says what we last agreed on
          const plan = planMerge(base, snapshot(prev.slides()), remote);
          applyOps(next, plan.ops);
          baseSnap.current = remote;
          applyDeck(next);
          if (plan.conflicts) say(`${plan.conflicts}개 요소를 함께 고쳐서 내 쪽 변경을 남겼어요`);
          if (dirty.current || plan.ops.length) {
            dirty.current = true;
            clearTimeout(saveTimer.current);
            setSaveState("pending");
            saveTimer.current = setTimeout(() => void flushRef.current?.(), SAVE_MS);
          }
        } else {
          baseSnap.current = remote;
          applyDeck(next);
        }
        if (!draftChecked.current) {
          // a draft left by a save that never finished: offered, not applied
          draftChecked.current = true;
          const left = await api.deckDraftLoad(p).catch(() => null);
          if (left && pidRef.current === p) {
            holdSave.current = true;
            setDraftOffer(left);
          }
        }
        return true;
      } catch {
        // dropped link or a half-written file: try again in a moment, keep the screen as it is
        return false;
      } finally {
        loadingRef.current = false;
      }
    },
    [applyDeck, say],
  );

  /** one write of the deck to a 총괄 folder. A failed write keeps its own bytes (see retryJobs), so
   *  a retry lands in the project it came from, even after the person has switched projects. */
  const writeSave = useCallback(async (target: string, b64: string, snap: Snap): Promise<boolean> => {
    try {
      // the draft first: if this save never lands, the copy is still there next time
      await api.deckDraftSave(target, b64).catch(() => undefined);
      const stamp = await api.leadFileSave(target, MAIN_FILE, b64);
      retryJobs.current.delete(target);
      void api.deckDraftClear(target).catch(() => undefined);
      if (pidRef.current === target) {
        seenStamp.current = stamp;
        baseSnap.current = snap;
        retries.current = 0;
        refreshHistory();
      }
      return true;
    } catch (e) {
      const prev = retryJobs.current.get(target);
      clearTimeout(prev?.timer);
      const n = (prev?.n ?? 0) + 1;
      const timer = setTimeout(() => {
        const job = retryJobs.current.get(target);
        if (job) void writeSave(target, job.b64, job.snap);
      }, retryDelay(n));
      retryJobs.current.set(target, { b64, snap, n, timer });
      if (pidRef.current === target) {
        retries.current = n;
        if (n === 1) setError(`저장하지 못했어요: ${messageOf(e)}`);
      }
      return false;
    }
  }, [refreshHistory, setError]);

  /** saves the edits to the 총괄 folder (the stamp it returns marks our own write) */
  const flushSave = useCallback(
    async (p?: string): Promise<boolean> => {
      const target = p ?? pidRef.current;
      const d = deckRef.current;
      clearTimeout(saveTimer.current);
      if (!target || !d || !dirty.current || holdSave.current) return true;
      if (savingRef.current) {
        saveAgain.current = true;
        return false;
      }
      dirty.current = false;
      savingRef.current = true;
      setSaveState("saving");
      clearTimeout(draftTimer.current); // writeSave writes this same copy as the draft, so the pending one is not needed
      const b64 = toBase64(d.save());
      const snapAtSave = snapshot(d.slides());
      const saved = await writeSave(target, b64, snapAtSave);
      savingRef.current = false;
      if (!saved) {
        dirty.current = true; // kept: the retry writes the same bytes
        setSaveState("retrying");
        return false;
      }
      if (pidRef.current !== target) return true;
      if (saveAgain.current || dirty.current) {
        saveAgain.current = false;
        setSaveState("pending");
        saveTimer.current = setTimeout(() => void flushSave(target), SAVE_MS);
      } else {
        setSaveState("saved");
        if (pendingLoad.current) {
          pendingLoad.current = false;
          void loadFromFile(target);
        }
      }
      return true;
    },
    [loadFromFile, writeSave],
  );
  flushRef.current = flushSave;

  // closing: the edits and every waiting retry are written (a few tries); true only when all landed
  closeRef.current = async () => {
    for (let i = 0; i < 3; i++) {
      if (pidRef.current && dirty.current) await flushSave(pidRef.current);
      for (const [target, job] of [...retryJobs.current]) {
        clearTimeout(job.timer);
        await writeSave(target, job.b64, job.snap);
      }
      if (!dirty.current && retryJobs.current.size === 0) return true;
      await new Promise((r) => setTimeout(r, 400));
    }
    return !dirty.current && retryJobs.current.size === 0;
  };

  /** the unsaved copy of the deck, written 300ms after the last edit (so an app quit keeps the edit) */
  const scheduleDraft = useCallback(() => {
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      const p = pidRef.current;
      const d = deckRef.current;
      if (!p || !d || holdSave.current) return;
      void api.deckDraftSave(p, toBase64(d.save())).catch(() => undefined);
    }, DRAFT_MS);
  }, []);

  /** an edit on the board: saved after a short pause; the draft copy follows after 300ms */
  const scheduleSave = useCallback(() => {
    dirty.current = true;
    setSaveState("pending");
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flushSave(), SAVE_MS);
    if (!busyRef.current) scheduleDraft();
  }, [flushSave, scheduleDraft]);

  /** the board reports a drag or a label being typed: outside changes wait for the release */
  const onBusy = useCallback(
    (b: boolean) => {
      busyRef.current = b;
      if (!b && dirty.current) scheduleDraft();
      if (!b && pendingLive.current) {
        const { bytes, ev } = pendingLive.current;
        pendingLive.current = null;
        applyLiveRef.current?.(bytes, ev);
      }
      const p = pidRef.current;
      if (!b && pendingLoad.current && p && !dirty.current && !savingRef.current) {
        pendingLoad.current = false;
        void loadFromFile(p);
      }
    },
    [loadFromFile, scheduleDraft],
  );

  // the file's own changes: a watch (lead-file://changed), else polling the stamp; stops off screen
  useEffect(() => {
    if (!pid || !active) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    let candidate = ""; // polling reads the file only once the stamp is the same twice in a row
    let release: (() => void) | undefined;

    const later = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void tick(), ms);
    };
    const pollOnce = async (): Promise<boolean> => {
      try {
        const stamp = await api.leadFileStamp(pid, MAIN_FILE);
        if (!alive) return true;
        if (stamp === seenStamp.current) {
          candidate = "";
          return true;
        }
        if (stamp !== candidate) {
          candidate = stamp;
          return true;
        }
        candidate = "";
        return await loadFromFile(pid);
      } catch {
        return false;
      }
    };
    const tick = async () => {
      if (!alive) return;
      const ok = polling ? await pollOnce() : await loadFromFile(pid);
      if (!alive) return;
      if (!ok) later(RETRY_MS);
      else if (polling) later(TICK_MS);
    };
    const startWatch = async () => {
      try {
        await api.leadFileWatch(pid, MAIN_FILE);
      } catch {
        // the OS can't watch it here: poll the stamp instead
        if (alive) {
          polling = true;
          void tick();
        }
        return;
      }
      if (!alive) {
        void api.leadFileUnwatch(pid, MAIN_FILE).catch(() => undefined);
        return;
      }
      const un = await api.onLeadFileChanged((e) => {
        if (alive && e.projectId === pid && e.path === MAIN_FILE) void loadFromFile(pid);
      });
      // a change that landed before the listener was up: check once
      if (!alive) {
        un();
        void api.leadFileUnwatch(pid, MAIN_FILE).catch(() => undefined);
        return;
      }
      release = () => {
        un();
        void api.leadFileUnwatch(pid, MAIN_FILE).catch(() => undefined);
      };
      void loadFromFile(pid);
    };

    void tick(); // the first load right away
    void startWatch();

    return () => {
      alive = false;
      clearTimeout(timer);
      release?.();
      // leaving the tab (or switching project): the waiting save goes now
      void flushSave(pid);
    };
  }, [pid, active, loadFromFile, flushSave]);

  /** the AI's live copy: shown now, the person's edits since the last copy (or the file) kept over it */
  const applyLive = useCallback(
    (bytes: Uint8Array, ev: DeckLiveEvent) => {
      if (pidRef.current !== ev.projectId) return;
      // a deck not saved anywhere yet only stands in while this file is not there (e.g. the first draft)
      if (ev.doc == null && seenStamp.current) return;
      if (busyRef.current || loadingRef.current) {
        pendingLive.current = { bytes, ev };
        return;
      }
      let next: Deck;
      try {
        next = Deck.open(bytes);
      } catch {
        return; // a half-made copy: the next one comes soon
      }
      const liveSnap = snapshot(next.slides());
      const prev = deckRef.current;
      const prevSlides = prev ? prev.slides() : null;
      const base = liveBase.current ?? baseSnap.current;
      if (prev && base) {
        const plan = planMerge(base, snapshot(prevSlides!), liveSnap);
        applyOps(next, plan.ops);
        if (plan.conflicts) say(`${plan.conflicts}개 요소를 함께 고쳐서 내 쪽 변경을 남겼어요`);
      }
      liveBase.current = liveSnap;
      applyDeck(next);
      if (ev.slide != null) aiSlide.current.set(ev.agentId, ev.slide);
      const spot = liveFocus(prevSlides, next.slides(), ev);
      if (!spot) return;
      const agent = teamAgentsRef.current?.find((a) => a.id === ev.agentId);
      const name = agent?.name ?? "AI";
      liveSeq.current += 1;
      setMark({ slide: spot.slide, ids: spot.ids, seq: liveSeq.current, color: colorOf(name, agent?.role ?? "worker")[0], name });
      clearTimeout(markTimer.current);
      markTimer.current = setTimeout(() => setMark(null), LIVE_MARK_MS);
      if (Date.now() - lastTouch.current > FOLLOW_QUIET_MS) setFollow({ slide: spot.slide, seq: liveSeq.current });
    },
    [applyDeck, say],
  );
  const applyLiveRef = useRef(applyLive);
  applyLiveRef.current = applyLive;
  useLiveDeck(pid, MAIN_FILE, active, applyLive);

  // a new project: the old deck is not shown for it
  useEffect(() => {
    liveBase.current = null;
    pendingLive.current = null;
    aiSlide.current.clear();
    setMark(null);
    deckRef.current = null;
    seenStamp.current = "";
    baseSnap.current = null;
    dirty.current = false;
    pendingLoad.current = false;
    retries.current = 0;
    draftChecked.current = false;
    holdSave.current = false;
    setDraftOffer(null);
    setOwners({});
    setSaveState("idle");
    setDeck(null);
    setHistory(null);
    setStatus("loading");
    setPicks([]);
    setOrder("");
    setRegion(false);
    setDrafting(null);
  }, [pid]);

  // the draft landed (the file showed up): the progress view gives way to the canvas
  useEffect(() => {
    if (status === "ready") setDrafting(null);
  }, [status]);

  // while the draft is being made, also check for the new file now and then (in case the watch misses its creation)
  useEffect(() => {
    if (drafting == null || !pid || !active) return;
    const t = setInterval(() => void loadFromFile(pid), 3000);
    return () => clearInterval(t);
  }, [drafting, pid, active, loadFromFile]);

  // leaving the PPTX tab for good: the waiting save goes now
  useEffect(() => () => void flushSave(), [flushSave]);

  // the window going to the background or closing: the waiting save goes now (not waiting for the pause)
  useEffect(() => {
    const hiding = () => {
      if (document.hidden) void flushSave();
    };
    const closing = () => void flushSave();
    document.addEventListener("visibilitychange", hiding);
    window.addEventListener("pagehide", closing);
    return () => {
      document.removeEventListener("visibilitychange", hiding);
      window.removeEventListener("pagehide", closing);
    };
  }, [flushSave]);

  // closing the window: a waiting save is written first, then the close goes on (the app's own
  // "working members" question still applies: the second close event passes through it)
  useEffect(() => {
    const pending = () => dirty.current || retryJobs.current.size > 0;
    if (isRemote || !("__TAURI_INTERNALS__" in window)) {
      const before = (e: BeforeUnloadEvent) => {
        if (!pending()) return;
        e.preventDefault();
        e.returnValue = "";
      };
      window.addEventListener("beforeunload", before);
      return () => window.removeEventListener("beforeunload", before);
    }
    let alive = true;
    let un: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        // With a page listener Tauri leaves the close to the page (the wrapper would destroy the
        // window, skipping the app's "working members" question). So it is always held here and
        // handed back to the app (main_window_close) once the waiting save is written.
        event.preventDefault();
        const ok = pending() ? ((await closeRef.current?.()) ?? false) : true;
        if (ok) {
          await invoke("main_window_close");
        } else {
          setError("저장하지 못해서 창을 닫지 않았어요. 저장되면 다시 닫아 주세요");
        }
      })
      .then((u) => {
        if (alive) un = u;
        else u();
      });
    return () => {
      alive = false;
      un?.();
    };
  }, [setError]);

  /** the leftover draft: 복구 applies it as the person's unsaved edits (saved next), 버리기 drops it */
  const answerDraft = async (restore: boolean) => {
    const p = pidRef.current;
    const left = draftOffer;
    setDraftOffer(null);
    holdSave.current = false;
    if (!p || !left) return;
    if (!restore) {
      void api.deckDraftClear(p).catch(() => undefined);
      return;
    }
    try {
      const next = Deck.open(fromBase64(left));
      applyDeck(next);
      dirty.current = true;
      scheduleSave();
    } catch (e) {
      setError(`임시본을 열지 못했어요: ${messageOf(e)}`);
    }
  };

  /** 한 단계 전으로 / 다시 앞으로 (the 총괄 folder's own history), also ⌘Z when the board has no step left */
  const fileHistory = async (redo: boolean) => {
    const p = pidRef.current;
    if (!p) return;
    try {
      await flushSave(p);
      const h = redo ? await api.deckRedo(p) : await api.deckUndo(p);
      setHistory(h);
      seenStamp.current = ""; // the file went back: read it again
      baseSnap.current = null; // and it is the file's version now, not a merge
      liveBase.current = null;
      await loadFromFile(p);
    } catch (e) {
      setError(messageOf(e));
    }
  };

  /** puts a pptx file in place of 발표자료.pptx (after a confirm when one is there) */
  const doImport = async (bytes: Uint8Array, p: string) => {
    clearTimeout(saveTimer.current);
    dirty.current = false;
    savingRef.current = true;
    setSaveState("saving");
    try {
      seenStamp.current = await api.leadFileSave(p, MAIN_FILE, toBase64(bytes));
      const next = Deck.open(bytes);
      baseSnap.current = snapshot(next.slides());
      liveBase.current = null;
      applyDeck(next);
      void api.deckDraftClear(p).catch(() => undefined);
      setSaveState("saved");
    } catch (e) {
      setError(`불러오지 못했어요: ${messageOf(e)}`);
      setSaveState("idle");
    } finally {
      savingRef.current = false;
    }
  };

  const onPickFile = async (file: File) => {
    const p = pidRef.current;
    if (!p) return;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
      Deck.open(bytes); // check it is a deck before anything is replaced
    } catch (e) {
      setError(`불러오지 못했어요: ${messageOf(e)}`);
      return;
    }
    const exists = (await api.leadFileStamp(p, MAIN_FILE).catch(() => "missing")) !== "missing";
    if (exists) setConfirmBytes(bytes);
    else await doImport(bytes, p);
  };

  const exportDeck = async () => {
    const d = deckRef.current;
    if (!d) return;
    try {
      await saveDeck(MAIN_FILE, withoutWorkArea(d.save()));
    } catch (e) {
      setError(`저장하지 못했어요: ${messageOf(e)}`);
    }
  };

  /** the cursors: where a call's slide and shape are on the board right now */
  const resolveCall = (canvas: CanvasApi, call: EngineCall, agentId: string): ScreenBox | null => {
    const d = deckRef.current;
    if (!d) return null;
    const slides = d.slides();
    const t = callTarget(call, slides, aiSlide.current.get(agentId));
    // boxToScreen falls back to the slide frame when the shape isn't there
    if (t.box && slides[t.slide]) {
      const f = canvas.boxToScreen(t.slide, null);
      if (!f) return null;
      const b = boxOnFrame(f, { width: slides[t.slide].width, height: slides[t.slide].height }, t.box);
      return { x: b.x, y: b.y, w: b.w, h: b.h };
    }
    const r = canvas.boxToScreen(t.slide, t.id);
    return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  };

  const onRegionSelect = (slide: number, box: Box) => {
    const s = deckRef.current?.slides()[slide];
    if (!s) return;
    const hit = s.shapes.filter((sh) => overlaps(sh, box));
    setPicks((ps) => [...ps, { key: ++pickKey.current, slide, box, slideInfo: s, hit }]);
  };
  const removePick = (key: number) => setPicks((ps) => ps.filter((p) => p.key !== key));

  /** one message: the single order, then one short line per region ("[영역1] 발표자료.pptx 4장 (x6% …) 도형 …") */
  const sendOrder = async () => {
    const p = pidRef.current;
    const text = order.trim();
    if (!text || !picks.length || !p) return;
    setSendingOrder(true);
    try {
      const note = regionNote(
        text,
        picks.map((pk) => ({ slide: pk.slide, box: pk.box, slideW: pk.slideInfo.width, slideH: pk.slideInfo.height, hit: pk.hit.map((sh) => ({ ...sh, place: placeOf(sh, pk.slideInfo) })) })),
        MAIN_FILE,
      );
      await api.sendToDeck(p, note);
      // the regions stay drawn (the person removes them); only the order is cleared
      setOrder("");
      setRegion(false);
    } catch (e) {
      setError(`보내지 못했어요: ${messageOf(e)}`);
    } finally {
      setSendingOrder(false);
    }
  };

  const onFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) void onPickFile(f);
  };

  const toolbar: ReactNode = (
    <>
      <button
        type="button"
        onClick={() => setRegion((r) => !r)}
        aria-pressed={region}
        title="켜면 빈 곳을 드래그해 영역을 골라 발표 자료 대화에 시켜요"
        className="rounded-md px-2 py-1 hover:bg-[var(--chip)]"
        style={region ? { background: "var(--navy)", color: "var(--me-fg)" } : undefined}
      >
        영역 지정{picks.length ? ` ${picks.length}` : ""}
      </button>
    </>
  );

  // who works on which slide: the running cards' slide numbers, and the cursors the people see live
  const shownOwners = { ...assignedOwners(teamAgents, teamTasks), ...owners };

  const body = (() => {
    if (!pid) return <Center text="팀이 있으면 여기에 발표 자료가 보여요" />;
    // no file yet: the 시작 도우미, or the progress of the draft it asked for
    if (status === "empty" && !deck) {
      if (drafting != null) return <DeckDrafting pid={pid} since={drafting} onBack={() => setDrafting(null)} />;
      return <DeckStarter pid={pid} onStarted={() => setDrafting(Date.now())} onImport={() => fileInput.current?.click()} />;
    }
    if (status === "loading" || !deck) return <Center text="발표 자료를 불러오는 중…" />;
    return (
      <>
        <DeckEditor
          deck={deck}
          onChange={() => {
            lastTouch.current = Date.now();
            scheduleSave();
          }}
          follow={follow}
          owners={shownOwners}
          onPolishSend={(text) => api.sendToDeck(pid, text)}
          overlay={(canvas) => (
            <>
              <RegionMarks canvas={canvas} picks={picks} onRemove={removePick} />
              <LiveMarks canvas={canvas} mark={mark} />
              <AgentCursors
                projectId={pid}
                version={viewKey(canvas.viewport)}
                resolve={(call, agentId) => resolveCall(canvas, call, agentId)}
                onTouch={(name, slide) => setOwners((o) => (o[slide] === name ? o : { ...o, [slide]: name }))}
              />
              {/* the name tag on each slide someone is working on (Prism Slides) */}
              {Object.entries(shownOwners).map(([i, name]) => {
                const r = canvas.boxToScreen(Number(i), null);
                if (!r) return null;
                return (
                  <span
                    key={i}
                    className="absolute whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-[#2B2520]"
                    style={{ left: r.left + 8, top: r.top + 8, background: "var(--amber)" }}
                  >
                    {name} 작업 중 · {Number(i) + 1}장
                  </span>
                );
              })}
            </>
          )}
          onRegionSelect={onRegionSelect}
          regionMode={region}
          onHistoryKey={(redo) => void fileHistory(redo)}
          toolbar={toolbar}
          fileItems={[
            { label: "지금 저장", title: "고친 내용은 저절로 저장돼요. 바로 저장하고 싶을 때 눌러요", run: () => void flushSave() },
            { label: "pptx로 저장…", title: "지금 발표 자료를 다른 곳에 pptx 파일로 저장해요", run: () => void exportDeck() },
            { label: "pptx 불러오기…", title: "다른 pptx 파일로 발표 자료를 바꿔요", sep: true, run: () => fileInput.current?.click() },
          ]}
          fileHistory={{ back: !!history?.back.length, forward: !!history?.forward.length, go: (redo) => void fileHistory(redo) }}
          flash={flash}
          onBusy={onBusy}
          pdfName={MAIN_FILE.replace(/\.pptx$/i, ".pdf")}
          savePdf={(bytes, name) => saveDeck(name, bytes, PDF_KIND)}
          onError={setError}
        />
        {region && picks.length > 0 && (
          <form
            aria-label="선택 영역에 시키기"
            className="absolute bottom-3 left-1/2 z-20 flex max-h-[45%] w-[min(460px,calc(100%-24px))] -translate-x-1/2 flex-col gap-1.5 overflow-y-auto rounded-2xl p-2"
            style={{ background: "var(--bg2)", border: "1px solid var(--line)", boxShadow: "var(--shadow)" }}
            onSubmit={(e) => {
              e.preventDefault();
              void sendOrder();
            }}
          >
            <div role="list" aria-label={`선택 영역 ${picks.length}개`} className="flex flex-wrap items-center gap-1.5 px-1">
              <span className="text-[11.5px] font-semibold text-ink-2">선택 영역 {picks.length}개</span>
              {picks.map((pk, i) => (
                <span key={pk.key} role="listitem" className="flex items-center gap-1 rounded-full py-0.5 pr-0.5 pl-2 text-[12px]" style={{ background: "color-mix(in srgb, var(--amber) 22%, transparent)", color: "var(--text)" }}>
                  <b>{circled(i + 1)}</b> {pk.slide + 1}장
                  <button
                    type="button"
                    aria-label={`${i + 1}번 영역 지우기`}
                    onClick={() => removePick(pk.key)}
                    disabled={sendingOrder}
                    className="grid size-5 place-items-center rounded-full border-0 text-[12px] leading-none hover:bg-[var(--chip)]"
                    style={{ background: "transparent", color: "var(--text)" }}
                  >
                    ×
                  </button>
                </span>
              ))}
              <button type="button" onClick={() => setPicks([])} disabled={sendingOrder} className="ml-auto rounded-full border-0 px-2 py-0.5 text-[11.5px] text-ink-2 hover:bg-[var(--chip)]" style={{ background: "transparent" }}>
                모두 지우기
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                autoFocus
                value={order}
                onChange={(e) => setOrder(e.target.value)}
                onKeyDown={(e) => {
                  // Esc folds the form away; the regions stay on the slides
                  if (e.key === "Escape") setRegion(false);
                }}
                placeholder={picks.length > 1 ? "예: 1번은 글씨 크게, 2번은 사진으로" : "여기 글씨 크게"}
                aria-label="선택 영역에 시킬 일"
                disabled={sendingOrder}
                className="min-h-9 min-w-0 flex-auto rounded-xl border-0 px-3 text-[13px] outline-none"
                style={{ background: "var(--chip)", color: "var(--text)" }}
              />
              <button type="submit" disabled={sendingOrder || !order.trim()} className="min-h-9 shrink-0 rounded-full border-0 px-3.5 text-[12.5px] font-semibold disabled:opacity-50" style={{ background: "var(--amber)", color: "#2B2520" }}>
                {sendingOrder ? "보내는 중…" : "보내기"}
              </button>
            </div>
            <span className="px-1 text-[11.5px] text-ink-2">영역을 더 잡으면 같이 묶여 한 번에 가요 · Esc 접기</span>
          </form>
        )}
      </>
    );
  })();

  const statusText =
    saveState === "saving" ? "저장하는 중…" : saveState === "pending" ? "저장 대기 중…" : saveState === "retrying" ? "저장하지 못했어요 · 다시 시도하는 중" : status === "ready" ? "변경 사항 저장됨" : "";

  return (
    <section ref={root} aria-label="발표 자료 편집" className={`${hidden ? "hidden" : "flex"} relative min-h-0 min-w-0 flex-auto flex-col gap-2 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]`}>
      <div className="glass flex flex-wrap items-center gap-2 rounded-2xl px-3.5 py-2.5">
        <span aria-hidden="true" className="text-[16px]">📊</span>
        <span className="min-w-0 flex-auto truncate font-mono text-[13px] font-semibold" title={`총괄 폴더의 ${MAIN_FILE}`}>
          {MAIN_FILE}
        </span>
        {notice && <span className="min-w-0 truncate text-[11.5px] text-[var(--amber)]" role="status">{notice}</span>}
        <span className="shrink-0 text-[11.5px] text-ink-2" aria-live="polite">{statusText}</span>
      </div>
      <div className="relative min-h-0 flex-auto overflow-hidden rounded-2xl bg-white" style={{ border: "1px solid var(--glass-border)" }}>
        {body}
      </div>
      {draftOffer && (
        <div role="alertdialog" aria-label="임시본 복구 확인" className="absolute inset-0 z-30 flex items-center justify-center p-6" style={{ background: "rgba(0,0,0,0.25)" }}>
          <div className="glass flex max-w-[380px] flex-col gap-3 rounded-2xl p-5">
            <p className="text-[14px] leading-relaxed text-[var(--text)]">
              지난번에 저장하지 못한 변경이 남아 있어요. 복구하면 그 내용을 {MAIN_FILE}에 다시 저장해요. 복구할까요?
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => void answerDraft(false)} className="min-h-9 rounded-full px-4 text-[12.5px] font-semibold" style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--line)" }}>
                버리기
              </button>
              <button type="button" onClick={() => void answerDraft(true)} className="min-h-9 rounded-full border-0 px-4 text-[12.5px] font-semibold" style={{ background: "var(--amber)", color: "#2B2520" }}>
                복구하기
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmBytes && (
        <div role="alertdialog" aria-label="파일 덮어쓰기 확인" className="absolute inset-0 z-30 flex items-center justify-center p-6" style={{ background: "rgba(0,0,0,0.25)" }}>
          <div className="glass flex max-w-[380px] flex-col gap-3 rounded-2xl p-5">
            <p className="text-[14px] leading-relaxed text-[var(--text)]">
              지금 {MAIN_FILE}을 새 파일로 바꿔요. 바꾼 뒤에는 "한 단계 전으로"로 되돌릴 수 있어요. 바꿀까요?
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmBytes(null)} className="min-h-9 rounded-full px-4 text-[12.5px] font-semibold" style={{ background: "transparent", color: "var(--text)", border: "1px solid var(--line)" }}>
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  const bytes = confirmBytes;
                  setConfirmBytes(null);
                  if (pidRef.current) void doImport(bytes, pidRef.current);
                }}
                className="min-h-9 rounded-full border-0 px-4 text-[12.5px] font-semibold"
                style={{ background: "var(--amber)", color: "#2B2520" }}
              >
                바꾸기
              </button>
            </div>
          </div>
        </div>
      )}
      <input ref={fileInput} type="file" accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation" className="hidden" onChange={onFileInput} />
    </section>
  );
}

function Center({ text, children }: { text?: string; children?: React.ReactNode }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-[14px] text-[var(--text)]" style={{ background: "var(--bg1)" }}>
      {text ? <span className="text-ink-2">{text}</span> : children}
    </div>
  );
}
