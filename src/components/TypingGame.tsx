"use client";

import {
  Fragment,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from "react";
import {
  buildDisplayTargetUnits,
  createMatchState,
  matchInput,
  matchHanziChunk,
  handleBackspace,
  createTypingSession,
  recordKey,
  recordStation,
  calculateStats,
  finishSession,
  getElapsedSeconds,
  getStationDisplayTarget,
  getStationTarget,
} from "@/lib/typing-engine";
import type { MatchState, TypingSession } from "@/lib/typing-engine";
import { getSettings, getTheme, setTheme as setThemeStore } from "@/lib/storage";
import { getCityData } from "@/lib/metro-data";
import type {
  Station,
  InputMethod,
  ShuangpinScheme,
  Theme,
  MetroLine,
  CityMapScene,
} from "@/lib/types";
import {
  leaderboardArena,
  type Arena,
  type RankedInputEvent,
  type RankedMode,
  type RankedSubmissionState,
} from "@/lib/leaderboard-types";
import type {
  PkOpponentView,
  PkProgress,
  PkResultView,
} from "@/lib/pk-types";
import MetroMap, { type MetroMapHandle } from "@/components/MetroMap";
import SpellingReportDialog from "@/components/SpellingReportDialog";
import { initAudio, playSfx, setVolume } from "@/lib/sfx";
import { shouldOfferSoftKeyboard } from "@/lib/input-capabilities";
import {
  INPUT_METHOD_LABELS,
  normalizeInputMethodForCity,
} from "@/lib/input-method";

interface TypingGameProps {
  stations: Station[];
  lineColor: string;
  lineName: string;
  lineId?: string;
  cityPinyin?: string;
  mapScene?: CityMapScene;
  onComplete?: (
    stats: {
      wpm: number;
      accuracy: number;
      score: number;
      stationsCompleted: number;
    },
    rankedEvents?: RankedInputEvent[]
  ) => void;
  onExit?: () => void;
  timeLimit?: number;
  rankedRunId?: string;
  rankedMode?: RankedMode;
  rankedSubmission?: RankedSubmissionState;
  selectedArena?: Arena;
  botName?: string;
  onArenaChange?: (arena: Arena) => void;
  onBotNameChange?: (name: string) => void;
  onPublishRanked?: () => void;
  onRankedRetry?: () => void;
  onRetry?: () => void;
  inputMethodOverride?: InputMethod;
  shuangpinSchemeOverride?: ShuangpinScheme;
  autoStartKey?: string;
  pkOpponent?: PkOpponentView;
  pkResult?: PkResultView;
  onPkProgress?: (progress: PkProgress) => void;
}

const ERROR_COLOR = "#ef3535";
const STREAK_COLOR = "#f6ad55";

const schemeNames: Record<string, string> = {
  xiaohe: "小鹤双拼",
  ziranma: "自然码",
  sogou: "搜狗双拼",
  microsoft: "微软双拼",
  pinyinjiajia: "拼音加加",
  abc: "智能ABC",
};

export default function TypingGame({
  stations,
  lineColor,
  lineName,
  lineId,
  cityPinyin,
  mapScene,
  onComplete,
  onExit,
  timeLimit,
  rankedRunId,
  rankedMode,
  rankedSubmission,
  selectedArena = "human",
  botName = "",
  onArenaChange,
  onBotNameChange,
  onPublishRanked,
  onRankedRetry,
  onRetry,
  inputMethodOverride,
  shuangpinSchemeOverride,
  autoStartKey,
  pkOpponent,
  pkResult,
  onPkProgress,
}: TypingGameProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const settings = getSettings();
  const inputMethod = normalizeInputMethodForCity(
    cityPinyin,
    inputMethodOverride ?? (settings.inputMethod as InputMethod)
  );
  const scheme =
    shuangpinSchemeOverride ??
    (settings.shuangpinScheme as ShuangpinScheme);

  const isHanziMode = inputMethod === "hanzi";
  const textInputLabel =
    inputMethod === "english" ? "英文输入" : isHanziMode ? "站名汉字输入" : "拼音输入";

  const [matchState, setMatchState] = useState<MatchState>(() =>
    createMatchState(
      stations[0]
        ? getStationTarget(stations[0], inputMethod, scheme)
        : "",
      inputMethod === "hanzi"
    )
  );
  const [session, setSession] = useState<TypingSession>(() =>
    createTypingSession(0)
  );
  /** 点击「开始」后才计时 / 收键 */
  const [gameStarted, setGameStarted] = useState(false);
  const gameStartedRef = useRef(false);
  const [elapsedDisplay, setElapsedDisplay] = useState(0);
  const [showResult, setShowResult] = useState(false);
  const [timeLeft, setTimeLeft] = useState(timeLimit ?? 0);
  const [shakeKey, setShakeKey] = useState(0);
  const [recentWpm, setRecentWpm] = useState(0);
  const [streak, setStreak] = useState(0);
  const typingProgressRef = useRef(0);
  const [perfectStations, setPerfectStations] = useState(0);
  const [stationPhase, setStationPhase] = useState<"entering" | "idle" | "exiting">(
    "entering"
  );
  const [popKey, setPopKey] = useState(0);
  const [theme, setThemeState] = useState<Theme>("day");
  const [mounted, setMounted] = useState(false);
  const [spellingReportOpen, setSpellingReportOpen] = useState(false);
  const spellingReportOpenRef = useRef(false);
  useEffect(() => {
    spellingReportOpenRef.current = spellingReportOpen;
  }, [spellingReportOpen]);
  /** 手机/平板：显示软键盘入口；SSR 恒 false 防水合不一致 */
  const [needsSoftKeyboard, setNeedsSoftKeyboard] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recentKeys = useRef<{ time: number; correct: boolean }[]>([]);
  const mapRef = useRef<MetroMapHandle | null>(null);
  const handleMapReady = useCallback((handle: MetroMapHandle) => {
    mapRef.current = handle;
  }, []);
  const prevStationIndex = useRef(0);
  const needsSoftKeyboardRef = useRef(false);
  const rankedEventsRef = useRef<RankedInputEvent[]>([]);
  const rankedStartedAtRef = useRef<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const progressSeqRef = useRef(0);
  const lastAutoStartKeyRef = useRef<string | undefined>(undefined);
  const pkProgressSnapshotRef = useRef<Omit<PkProgress, "seq">>({
    stationsCompleted: 0,
    currentStationIndex: 0,
    currentTargetTyped: 0,
    currentTargetTotal: 0,
    wpm: 0,
    accuracy: 100,
  });

  // Load all metro lines for the map background
  const allLines = useMemo<MetroLine[]>(() => {
    if (cityPinyin) {
      const cityData = getCityData(cityPinyin);
      if (cityData) return cityData.lines;
    }
    return [];
  }, [cityPinyin]);

  // Refs for real-time key handling (avoids stale closures during fast typing)
  const matchStateRef = useRef(matchState);
  const sessionRef = useRef(session);
  const currentIndexRef = useRef(currentIndex);
  const stationPhaseRef = useRef(stationPhase);
  const showResultRef = useRef(showResult);
  const inputMethodRef = useRef(inputMethod);
  const schemeRef = useRef(scheme);

  useEffect(() => { matchStateRef.current = matchState; }, [matchState]);
  useEffect(() => { sessionRef.current = session; }, [session]);
  useEffect(() => { currentIndexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { stationPhaseRef.current = stationPhase; }, [stationPhase]);
  useEffect(() => { showResultRef.current = showResult; }, [showResult]);
  useEffect(() => { inputMethodRef.current = inputMethod; }, [inputMethod]);
  useEffect(() => { schemeRef.current = scheme; }, [scheme]);

  const makeMatchState = useCallback((station: Station | undefined) => {
    if (!station) return createMatchState("");
    const method = inputMethodRef.current;
    return createMatchState(
      getStationTarget(station, method, schemeRef.current),
      method === "hanzi"
    );
  }, []);

  // 音效暂时关闭：默认静音，UI 已隐藏
  useEffect(() => {
    initAudio();
    setVolume(0);
  }, []);

  useEffect(() => {
    setMounted(true);
    setThemeState(getTheme());
    const t = setTimeout(() => setStationPhase("idle"), 300);
    return () => clearTimeout(t);
  }, []);

  // 换局时重置为待开始；真正开表在 beginGame
  useEffect(() => {
    rankedStartedAtRef.current = null;
    rankedEventsRef.current = [];
    deadlineRef.current = null;
    progressSeqRef.current = 0;
    gameStartedRef.current = false;
    setGameStarted(false);
    setTimeLeft(timeLimit ?? 0);
    setElapsedDisplay(0);
    setSession(createTypingSession(0));
    sessionRef.current = createTypingSession(0);
  }, [rankedRunId, timeLimit]);

  const recordRankedEvent = useCallback(
    (type: RankedInputEvent["type"], value?: string) => {
      if (!rankedRunId || rankedStartedAtRef.current == null) return;
      rankedEventsRef.current.push({
        atMs: Math.max(
          0,
          Math.round(performance.now() - rankedStartedAtRef.current)
        ),
        type,
        ...(value === undefined ? {} : { value }),
      });
    },
    [rankedRunId]
  );

  // 平台识别只决定是否展示软键盘入口，不能决定输入框是否允许弹键盘。
  useEffect(() => {
    const navigatorWithHints = navigator as Navigator & {
      userAgentData?: { mobile?: boolean; platform?: string };
    };
    const on = shouldOfferSoftKeyboard({
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      userAgentDataMobile: navigatorWithHints.userAgentData?.mobile,
      userAgentDataPlatform: navigatorWithHints.userAgentData?.platform,
    });
    needsSoftKeyboardRef.current = on;
    setNeedsSoftKeyboard(on);
    document.documentElement.dataset.touch = on ? "1" : "0";
    return () => {
      delete document.documentElement.dataset.touch;
    };
  }, []);

  /**
   * 注意：不要用 visualViewport 去改带焦点 input 的 bottom。
   * 安卓 Chrome 键盘一弹 → 布局位移 → 立刻 blur 收键盘（闪一下就关）。
   * 改由 viewport interactive-widget=resizes-content 让页面随键盘收缩。
   * 下面的紧凑对战态同理：只收缩输入条「上方」的元素，底部输入条
   * 作为 .game-play 末位锚定不动，不会引发焦点位移。
   */

  /**
   * 矮视口（手机弹出软键盘 / 横屏）进入紧凑对战态：
   * 隐藏顶部票卡、对手+计时合并为一条、站牌瘦身，把中间让给双车竞速地图。
   *
   * 触发判定读 visualViewport.height 而不是 max-height 媒体查询：
   * iOS Safari（WebKit）未实现 interactive-widget，键盘弹起时布局视口
   * 不缩、媒体查询永不命中；但 visualViewport.height 会真实缩小。
   * 安卓 Chrome 在 resizes-content 下两者同步缩小，同一判定兼容两端。
   * 只读高度、切换上方元素的紧凑类，不移动带焦点的输入条，安全。
   */
  const [compactPlay, setCompactPlay] = useState(false);
  useEffect(() => {
    const narrowMq = window.matchMedia("(max-width: 720px)");
    const vv = window.visualViewport;
    const apply = () => {
      const height = vv?.height ?? window.innerHeight;
      setCompactPlay(narrowMq.matches && height <= 520);
    };
    apply();
    narrowMq.addEventListener("change", apply);
    vv?.addEventListener("resize", apply);
    vv?.addEventListener("scroll", apply);
    window.addEventListener("resize", apply);
    return () => {
      narrowMq.removeEventListener("change", apply);
      vv?.removeEventListener("resize", apply);
      vv?.removeEventListener("scroll", apply);
      window.removeEventListener("resize", apply);
    };
  }, []);

  const focusInput = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    // 已聚焦时不要再 focus，避免安卓重复拉起/收起
    if (document.activeElement === el) return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }, []);

  useEffect(() => {
    // 开局后再聚焦；未开始时不要抢走「开始」按钮焦点
    if (!needsSoftKeyboard && gameStarted) {
      focusInput();
    }
  }, [needsSoftKeyboard, focusInput, gameStarted]);

  // 换站后只清空残留，不强制 re-focus（强制 focus 在安卓会闪关键盘）
  useEffect(() => {
    if (!needsSoftKeyboard) return;
    if (showResult) return;
    if (inputRef.current) inputRef.current.value = "";
  }, [currentIndex, needsSoftKeyboard, showResult]);

  const toggleTheme = () => {
    const next = theme === "day" ? "night" : "day";
    setThemeStore(next);
    setThemeState(next);
  };

  const beginGame = useCallback(() => {
    if (gameStartedRef.current || showResultRef.current) return;
    // iOS/WebView 只会在当前用户手势的同步调用栈内主动弹出软键盘。
    // 不要放进 requestAnimationFrame / setTimeout。
    focusInput();
    const now = performance.now();
    const wallNow = Date.now();
    rankedStartedAtRef.current = now;
    rankedEventsRef.current = [];
    progressSeqRef.current = 0;
    deadlineRef.current = timeLimit ? now + timeLimit * 1_000 : null;
    const nextSession = createTypingSession(wallNow);
    sessionRef.current = nextSession;
    setSession(nextSession);
    setTimeLeft(timeLimit ?? 0);
    setElapsedDisplay(0);
    recentKeys.current = [];
    setRecentWpm(0);
    gameStartedRef.current = true;
    setGameStarted(true);
    setStationPhase("idle");
  }, [timeLimit, focusInput]);

  useEffect(() => {
    if (
      !autoStartKey ||
      lastAutoStartKeyRef.current === autoStartKey
    ) {
      return;
    }
    lastAutoStartKeyRef.current = autoStartKey;
    beginGame();
  }, [autoStartKey, beginGame]);

  const updateRecentWpm = useCallback(() => {
    const now = Date.now();
    const windowMs = 10000;
    recentKeys.current = recentKeys.current.filter(
      (k) => now - k.time < windowMs
    );
    const correctInWindow = recentKeys.current.filter((k) => k.correct).length;
    if (correctInWindow === 0 || recentKeys.current.length === 0) {
      setRecentWpm(0);
      return;
    }
    // densyatyping: WPM = correctChars / minutes（按键字符数，不除以 5）
    // 窗口不足 10s 时用实际跨度，避免开局被固定分母压低
    const oldest = recentKeys.current[0].time;
    const spanMs = Math.max(now - oldest, 1000);
    const wpm = Math.round(correctInWindow / (spanMs / 60000));
    setRecentWpm(wpm);
  }, []);

  const advanceToNextStation = useCallback(
    (nextIndex: number, finalSession: TypingSession) => {
      setCurrentIndex(nextIndex);
      setMatchState(makeMatchState(stations[nextIndex]));
      setSession(finalSession);
      setStationPhase("entering");
      setTimeout(() => setStationPhase("idle"), 300);
    },
    [stations, makeMatchState]
  );

  const handleComplete = useCallback(() => {
    const finalSession = recordStation(session);
    const hasErrors = matchState.missCount > 0;

    if (!hasErrors) {
      setPerfectStations((p) => p + 1);
      setStreak((s) => s + 1);
    } else {
      setStreak(0);
    }

    // Trigger ripple at current station position
    const currentSta = stations[currentIndex];
    if (currentSta?.x != null && currentSta?.y != null) {
      mapRef.current?.triggerRipple(currentSta.x, currentSta.y);
    }

    const nextIndex = currentIndex + 1;

    if (nextIndex >= stations.length) {
      const done = finishSession(finalSession);
      setSession(done);
      setShowResult(true);
      typingProgressRef.current = 0;
      const stats = calculateStats(done);
      onComplete?.(
        {
          wpm: stats.wpm,
          accuracy: stats.accuracy,
          score: stats.score,
          stationsCompleted: nextIndex,
        },
        rankedEventsRef.current.slice()
      );
      return;
    }

    typingProgressRef.current = 0;
    setStationPhase("exiting");
    setTimeout(() => advanceToNextStation(nextIndex, finalSession), 300);
  }, [
    currentIndex,
    matchState,
    session,
    stations,
    onComplete,
    advanceToNextStation,
  ]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  }, []);

  const wpmFlushTimerRef = useRef<number | null>(null);
  const scheduleWpmFlush = useCallback(() => {
    // 快打时不要每个键都 setRecentWpm / setSession，合并到下一帧，减主线程抢 rAF
    if (wpmFlushTimerRef.current != null) return;
    wpmFlushTimerRef.current = window.setTimeout(() => {
      wpmFlushTimerRef.current = null;
      setSession(sessionRef.current);
      updateRecentWpm();
    }, 80);
  }, [updateRecentWpm]);

  useEffect(
    () => () => {
      if (wpmFlushTimerRef.current != null) {
        window.clearTimeout(wpmFlushTimerRef.current);
      }
    },
    []
  );

  const applyMatchResult = useCallback(
    (newState: MatchState, isCorrect: boolean, isMiss: boolean) => {
      const now = Date.now();
      matchStateRef.current = newState;
      const newSession = recordKey(sessionRef.current, isCorrect);
      sessionRef.current = newSession;

      recentKeys.current.push({ time: now, correct: isCorrect });
      // 站牌字母必须即时更新；session / WPM 展示可合并刷新
      setMatchState(newState);
      scheduleWpmFlush();

      const tLen = [...newState.target].length;
      const typedLen = [...newState.typed].length;
      if (tLen > 0) typingProgressRef.current = typedLen / tLen;

      if (isCorrect) {
        setPopKey((k) => k + 1);
        mapRef.current?.setMiss(false);
        playSfx("hit", 0.3);
      } else if (isMiss) {
        setShakeKey((k) => k + 1);
        setStreak(0);
        mapRef.current?.setMiss(true);
        playSfx("miss", 0.5);
        setTimeout(() => mapRef.current?.setMiss(false), 320);
      }

      if (!newState.isComplete) return;

      // 到站：立刻刷 session，避免 80ms 定时器与换站状态交错
      if (wpmFlushTimerRef.current != null) {
        window.clearTimeout(wpmFlushTimerRef.current);
        wpmFlushTimerRef.current = null;
      }

      const finalSession = recordStation(newSession);
      sessionRef.current = finalSession;

      const currentSta = stations[currentIndexRef.current];
      if (currentSta?.x != null && currentSta?.y != null) {
        mapRef.current?.triggerRipple(currentSta.x, currentSta.y);
      }

      playSfx("arrival", 0.7);

      const nextIndex = currentIndexRef.current + 1;
      if (nextIndex >= stations.length) playSfx("finish", 1.0);

      if (newState.missCount === 0) {
        setPerfectStations((p) => p + 1);
        setStreak((s) => s + 1);
      } else {
        setStreak(0);
      }

      if (nextIndex >= stations.length) {
        const done = finishSession(finalSession);
        setSession(done);
        setShowResult(true);
        typingProgressRef.current = 0;
        const stats = calculateStats(done);
        onComplete?.(
          {
            wpm: stats.wpm,
            accuracy: stats.accuracy,
            score: stats.score,
            stationsCompleted: nextIndex,
          },
          rankedEventsRef.current.slice()
        );
        return;
      }

      typingProgressRef.current = 0;
      const nextSta = stations[nextIndex];
      const newMatchState = makeMatchState(nextSta);
      matchStateRef.current = newMatchState;
      currentIndexRef.current = nextIndex;
      setMatchState(newMatchState);
      setCurrentIndex(nextIndex);
      setSession(finalSession);
      updateRecentWpm();
      setStationPhase("entering");
      stationPhaseRef.current = "idle";
      setTimeout(() => {
        setStationPhase("idle");
        stationPhaseRef.current = "idle";
      }, 200);
    },
    [stations, updateRecentWpm, onComplete, makeMatchState, scheduleWpmFlush]
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (showResultRef.current) return;
      if (e.defaultPrevented) return;
      // 弹窗/输入框内打字不要进游戏匹配
      if (spellingReportOpenRef.current) return;
      // 游戏输入框会持续保持焦点，ESC 必须先于输入框过滤处理。
      if (e.key === "Escape") {
        e.preventDefault();
        onExit?.();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        // 待开始时，输入框里按 Enter 也可开局
        if (
          !gameStartedRef.current &&
          !autoStartKey &&
          (e.key === "Enter" || e.key === " ")
        ) {
          e.preventDefault();
          beginGame();
        }
        return;
      }
      if (
        deadlineRef.current != null &&
        performance.now() >= deadlineRef.current
      ) {
        return;
      }

      if (!gameStartedRef.current) {
        if (!autoStartKey && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          beginGame();
        }
        return;
      }

      if (e.key === "F11" || (e.key === "f" && e.shiftKey && inputMethodRef.current !== "hanzi")) {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (matchStateRef.current.isComplete) return;

      // 汉字模式：字母交给系统 IME，不在此拦截
      if (inputMethodRef.current === "hanzi") {
        return;
      }

      // 软键盘模式：拉丁字符走 onInput，避免 keydown + input 双计
      if (needsSoftKeyboardRef.current) {
        if (e.key === "Backspace") {
          // 输入框里短暂残留字符时交给系统删；空框时回退匹配进度
          const el = inputRef.current;
          if (el && el.value.length > 0) return;
          e.preventDefault();
          recordRankedEvent("backspace");
          const backspaced = handleBackspace(matchStateRef.current);
          matchStateRef.current = backspaced;
          setMatchState(backspaced);
          const tLen = [...backspaced.target].length;
          if (tLen > 0) {
            typingProgressRef.current = [...backspaced.typed].length / tLen;
          }
          mapRef.current?.setMiss(false);
        }
        return;
      }

      if (e.key === "Backspace") {
        e.preventDefault();
        recordRankedEvent("backspace");
        const before = matchStateRef.current;
        const backspaced = handleBackspace(before);
        matchStateRef.current = backspaced;
        setMatchState(backspaced);
        const tLen = [...backspaced.target].length;
        if (tLen > 0) {
          typingProgressRef.current = [...backspaced.typed].length / tLen;
        }
        // miss 态退格：只消红闪，不删字；主动回退正确字时同步清列车 miss
        mapRef.current?.setMiss(false);
        return;
      }

      // 字母 + 数字（虹桥2号…）+ 空格（仅英文）+ 分号（搜狗/微软 ing）
      if (e.key.length !== 1 || !/^[a-z0-9;； ]$/i.test(e.key)) return;

      e.preventDefault();
      if (e.key === " " && inputMethodRef.current !== "english") return;

      const currentMatchState = matchStateRef.current;
      const keyChar =
        e.key === "；"
          ? ";"
          : /[0-9]/.test(e.key)
            ? e.key
            : e.key.toLowerCase();
      recordRankedEvent("key", keyChar);
      const newState = matchInput(currentMatchState, keyChar);
      const isCorrect = newState.typed.length > currentMatchState.typed.length;
      applyMatchResult(newState, isCorrect, !isCorrect);
    },
    [
      onExit,
      toggleFullscreen,
      applyMatchResult,
      recordRankedEvent,
      beginGame,
      autoStartKey,
    ]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  /** 汉字模式：IME 上屏后的字符进入匹配 */
  const composingRef = useRef(false);

  /** 全拼 / 粤拼 / 英文 / 双拼：软键盘 onInput（桌面仍走 keydown） */
  const handleLatinInput = useCallback(
    (e: React.FormEvent<HTMLInputElement>) => {
      if (inputMethodRef.current === "hanzi") return;
      if (!gameStartedRef.current) {
        e.currentTarget.value = "";
        return;
      }
      if (showResultRef.current || matchStateRef.current.isComplete) return;
      if (composingRef.current) return;
      if (
        deadlineRef.current != null &&
        performance.now() >= deadlineRef.current
      ) {
        return;
      }

      const el = e.currentTarget;
      const raw = el.value;
      el.value = "";
      if (!raw) return;
      const inputType = (e.nativeEvent as InputEvent).inputType ?? "";
      if (
        rankedRunId &&
        ["insertFromPaste", "insertFromDrop", "insertReplacementText"].includes(
          inputType
        )
      ) {
        return;
      }

      for (const ch of raw) {
        if (matchStateRef.current.isComplete) break;
        if (!/^[a-z0-9;； ]$/i.test(ch)) continue;
        if (ch === " " && inputMethodRef.current !== "english") continue;
        const keyChar =
          ch === "；" ? ";" : /[0-9]/.test(ch) ? ch : ch.toLowerCase();
        recordRankedEvent("key", keyChar);
        const current = matchStateRef.current;
        const newState = matchInput(current, keyChar);
        const isCorrect = newState.typed.length > current.typed.length;
        applyMatchResult(newState, isCorrect, !isCorrect);
      }
    },
    [applyMatchResult, rankedRunId, recordRankedEvent]
  );

  const handleHanziInput = useCallback(
    (e: React.FormEvent<HTMLInputElement>) => {
      if (inputMethodRef.current !== "hanzi") return;
      if (!gameStartedRef.current) {
        e.currentTarget.value = "";
        return;
      }
      if (showResultRef.current || matchStateRef.current.isComplete) return;
      if (composingRef.current) return;
      if (
        deadlineRef.current != null &&
        performance.now() >= deadlineRef.current
      ) {
        return;
      }

      const el = e.currentTarget;
      const raw = el.value;
      el.value = "";
      if (!raw) return;

      // 汉字 + 半角/全角数字（虹桥2号航站楼 的 "2"）
      const chunk = [...raw]
        .map((c) => {
          const fw = "０１２３４５６７８９".indexOf(c);
          if (fw >= 0) return String(fw);
          return c;
        })
        .filter((c) => /[\u4e00-\u9fff0-9]/.test(c))
        .join("");
      if (!chunk) return;
      recordRankedEvent("commit", chunk);

      const { state: newState, correctCount, wrongCount } = matchHanziChunk(
        matchStateRef.current,
        chunk
      );

      // 按字记键（多字上屏时逐字计入）
      // 重新走一遍以便 apply 动效；上面已算好 newState
      if (correctCount + wrongCount === 0) return;

      // 直接应用最终 state，并按次数写 session
      let sess = sessionRef.current;
      const now = Date.now();
      for (let i = 0; i < correctCount; i++) {
        sess = recordKey(sess, true);
        recentKeys.current.push({ time: now, correct: true });
      }
      for (let i = 0; i < wrongCount; i++) {
        sess = recordKey(sess, false);
        recentKeys.current.push({ time: now, correct: false });
      }
      sessionRef.current = sess;
      setSession(sess);
      updateRecentWpm();

      matchStateRef.current = newState;
      setMatchState(newState);
      const tLen = [...newState.target].length;
      if (tLen > 0) typingProgressRef.current = [...newState.typed].length / tLen;

      if (correctCount > 0) {
        setPopKey((k) => k + 1);
        mapRef.current?.setMiss(false);
        playSfx("hit", 0.3);
      }
      if (wrongCount > 0) {
        setShakeKey((k) => k + 1);
        setStreak(0);
        mapRef.current?.setMiss(true);
        playSfx("miss", 0.5);
        setTimeout(() => mapRef.current?.setMiss(false), 320);
      }

      if (newState.isComplete) {
        // 复用 apply 的通站逻辑（不再重复 recordKey）
        const finalSession = recordStation(sess);
        sessionRef.current = finalSession;
        const currentSta = stations[currentIndexRef.current];
        if (currentSta?.x != null && currentSta?.y != null) {
          mapRef.current?.triggerRipple(currentSta.x, currentSta.y);
        }
        playSfx("arrival", 0.7);
        const nextIndex = currentIndexRef.current + 1;
        if (nextIndex >= stations.length) playSfx("finish", 1.0);
        if (newState.missCount === 0) {
          setPerfectStations((p) => p + 1);
          setStreak((s) => s + 1);
        } else setStreak(0);

        if (nextIndex >= stations.length) {
          const done = finishSession(finalSession);
          setSession(done);
          setShowResult(true);
          typingProgressRef.current = 0;
          const stats = calculateStats(done);
          onComplete?.(
            {
              wpm: stats.wpm,
              accuracy: stats.accuracy,
              score: stats.score,
              stationsCompleted: nextIndex,
            },
            rankedEventsRef.current.slice()
          );
          return;
        }
        typingProgressRef.current = 0;
        const nextSta = stations[nextIndex];
        const nm = makeMatchState(nextSta);
        matchStateRef.current = nm;
        currentIndexRef.current = nextIndex;
        setMatchState(nm);
        setCurrentIndex(nextIndex);
        setSession(finalSession);
        setStationPhase("entering");
        setTimeout(() => setStationPhase("idle"), 200);
      }
    },
    [
      stations,
      updateRecentWpm,
      onComplete,
      makeMatchState,
      recordRankedEvent,
    ]
  );

  useEffect(() => {
    if (!timeLimit || showResult || !gameStarted) return;
    const tick = () => {
      const deadline = deadlineRef.current;
      if (deadline == null) return;
      const next = Math.max(
        0,
        Math.ceil((deadline - performance.now()) / 1_000)
      );
      setTimeLeft((current) => (current === next ? current : next));
    };
    tick();
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [rankedRunId, showResult, timeLimit, gameStarted]);

  useEffect(() => {
    if (!gameStarted) return;
    if (timeLimit && timeLeft <= 5 && timeLeft > 0) {
      playSfx("countdown", 0.4);
    }
  }, [timeLeft, timeLimit, gameStarted]);

  useEffect(() => {
    if (!gameStarted) return;
    if (timeLimit && timeLeft === 0 && !showResult) {
      const done = finishSession(
        session,
        session.startTime + timeLimit * 1_000
      );
      setSession(done);
      setShowResult(true);
      const stats = calculateStats(done);
      onComplete?.(
        {
          wpm: stats.wpm,
          accuracy: stats.accuracy,
          score: stats.score,
          stationsCompleted: done.stationsCompleted,
        },
        rankedEventsRef.current.slice()
      );
    }
  }, [timeLeft, timeLimit, showResult, session, onComplete, gameStarted]);

  // 冒险模式用时：墙钟自走，不依赖按键才 re-render
  useEffect(() => {
    if (showResult || !gameStarted) return;
    const tick = () => {
      setElapsedDisplay(getElapsedSeconds(sessionRef.current));
      // 顺带刷新瞬时/累计 WPM 的展示依赖（墙钟变了分数也会变）
      updateRecentWpm();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [showResult, gameStarted, updateRecentWpm, session.startTime]);

  const currentStation = stations[currentIndex];
  const nextStation = stations[currentIndex + 1];
  const stats = calculateStats(session);
  // 结算用 session 冻结时刻；对局中用墙钟 tick
  const elapsed = showResult ? getElapsedSeconds(session) : elapsedDisplay;
  const isErrorFree = matchState.missCount === 0;
  const currentWpm = recentWpm || stats.wpm;
  const resultArena = leaderboardArena(selectedArena, rankedSubmission);
  const displayTarget = currentStation
    ? getStationDisplayTarget(currentStation, inputMethod, scheme)
    : matchState.target;
  const displayUnits = useMemo(
    () => buildDisplayTargetUnits(matchState.target, displayTarget),
    [displayTarget, matchState.target]
  );
  const typedLength = [...matchState.typed].length;
  const showMiss = matchState.missFlash;
  const opponentProgress = pkOpponent?.progress;
  const opponentRouteProgress = opponentProgress
    ? Math.min(
        100,
        ((opponentProgress.stationsCompleted +
          (opponentProgress.currentTargetTotal > 0
            ? opponentProgress.currentTargetTyped /
              opponentProgress.currentTargetTotal
            : 0)) /
          Math.max(1, stations.length)) *
          100
      )
    : 0;
  // 与对手同口径：完成站数 + 当前站输入比例，供紧凑合并条「你」行使用
  const selfTargetTotal = [...matchState.target].length;
  const selfRouteProgress = Math.min(
    100,
    ((session.stationsCompleted +
      (selfTargetTotal > 0
        ? [...matchState.typed].length / selfTargetTotal
        : 0)) /
      Math.max(1, stations.length)) *
      100
  );

  useEffect(() => {
    pkProgressSnapshotRef.current = {
      stationsCompleted: session.stationsCompleted,
      currentStationIndex: currentIndex,
      currentTargetTyped: [...matchState.typed].length,
      currentTargetTotal: [...matchState.target].length,
      wpm: currentWpm,
      accuracy: stats.accuracy,
    };
  }, [
    currentIndex,
    currentWpm,
    matchState.target,
    matchState.typed,
    session.stationsCompleted,
    stats.accuracy,
  ]);

  useEffect(() => {
    if (!onPkProgress || !gameStarted || showResult) return;
    const emitProgress = () => {
      progressSeqRef.current += 1;
      onPkProgress({
        seq: progressSeqRef.current,
        ...pkProgressSnapshotRef.current,
      });
    };
    emitProgress();
    const timer = window.setInterval(emitProgress, 200);
    return () => window.clearInterval(timer);
  }, [gameStarted, onPkProgress, showResult]);

  const handleRetry = () => {
    if (onRetry) {
      onRetry();
      return;
    }
    if (rankedRunId && onRankedRetry) {
      onRankedRetry();
      return;
    }
    rankedStartedAtRef.current = null;
    rankedEventsRef.current = [];
    deadlineRef.current = null;
    gameStartedRef.current = false;
    setGameStarted(false);
    setCurrentIndex(0);
    setMatchState(makeMatchState(stations[0]));
    const idleSession = createTypingSession(0);
    sessionRef.current = idleSession;
    setSession(idleSession);
    setShowResult(false);
    setStreak(0);
    setPerfectStations(0);
    setShakeKey(0);
    setPopKey(0);
    setTimeLeft(timeLimit ?? 0);
    setElapsedDisplay(0);
    setRecentWpm(0);
    setStationPhase("idle");
    recentKeys.current = [];
    typingProgressRef.current = 0;
  };

  if (showResult) {
    return (
      <GameResult
        wpm={stats.wpm}
        accuracy={stats.accuracy}
        score={stats.score}
        stationsCompleted={session.stationsCompleted}
        totalStations={stations.length}
        elapsed={elapsed}
        perfectStations={perfectStations}
        lineName={lineName}
        lineColor={lineColor}
        fromStation={stations[0]?.name ?? ""}
        toStation={
          stations[Math.max(0, session.stationsCompleted - 1)]?.name ??
          stations[0]?.name ??
          ""
        }
        plannedTo={stations[stations.length - 1]?.name ?? ""}
        timeLimit={timeLimit}
        onExit={onExit}
        onRetry={handleRetry}
        rankedSubmission={rankedSubmission}
        selectedArena={selectedArena}
        botName={botName}
        onArenaChange={onArenaChange}
        onBotNameChange={onBotNameChange}
        onPublishRanked={onPublishRanked}
        pkResult={pkResult}
        leaderboardHref={
          cityPinyin && rankedMode
            ? `/leaderboard/${cityPinyin}?arena=${resultArena}&mode=${rankedMode}${
                rankedMode === "loop" && lineId
                  ? `&lineId=${encodeURIComponent(lineId)}`
                  : ""
              }&method=${inputMethod}`
            : undefined
        }
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className="game-root h-full w-full overflow-hidden relative"
      style={{ background: "var(--scene-bg)" }}
      onPointerDown={(e) => {
        // 移动端：绝不在容器里程序化 focus，避免和系统焦点管理打架闪关键盘
        if (needsSoftKeyboardRef.current) return;
        const t = e.target as HTMLElement;
        if (t.closest("button, a, select, input, label")) return;
        focusInput();
      }}
    >
      {/*
        桌面：透明 input + keydown 收字母
        手机：见底部 mobile-type-bar（用户手势直接点 input 弹键盘）
      */}
      {!needsSoftKeyboard && (
        <input
          ref={inputRef}
          type="text"
          className={isHanziMode ? "hanzi-ime-input" : "desktop-type-input"}
          defaultValue=""
          onChange={isHanziMode ? handleHanziInput : handleLatinInput}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            composingRef.current = false;
            if (isHanziMode) {
              handleHanziInput(
                e as unknown as React.FormEvent<HTMLInputElement>
              );
            } else {
              handleLatinInput(
                e as unknown as React.FormEvent<HTMLInputElement>
              );
            }
          }}
          onKeyDown={(e) => {
            if (!isHanziMode) return;
            if (
              e.key === "Backspace" &&
              !composingRef.current &&
              !e.currentTarget.value
            ) {
              e.preventDefault();
              recordRankedEvent("backspace");
              const backspaced = handleBackspace(matchStateRef.current);
              matchStateRef.current = backspaced;
              setMatchState(backspaced);
              const tLen = [...backspaced.target].length;
              if (tLen > 0) {
                typingProgressRef.current = [...backspaced.typed].length / tLen;
              }
            }
          }}
          onPaste={(e) => {
            if (rankedRunId) e.preventDefault();
          }}
          onDrop={(e) => {
            if (rankedRunId) e.preventDefault();
          }}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="done"
          lang={isHanziMode ? "zh-CN" : "en"}
          inputMode="text"
          aria-label={textInputLabel}
        />
      )}

      {/* Metro map background with train animation */}
      {allLines.length > 0 && (
        <div className="game-map-scene">
          <div className="game-map-canvas">
            <MetroMap
              lines={allLines}
              mapScene={mapScene}
              currentLineId={lineId ?? null}
              currentStations={stations}
              lineColor={lineColor}
              currentStationIndex={currentIndex}
              typingProgressRef={typingProgressRef}
              pkOpponent={pkOpponent}
              onReady={handleMapReady}
            />
          </div>
          <div className="reveal-fade game-map-vignette" />
          <div
            className="game-map-compass"
            role="img"
            aria-label="地图正北朝上"
          >
            <span aria-hidden="true">↑</span>
            <b>北</b>
          </div>
          {mapScene && (
            <a
              className="game-map-attribution"
              href={mapScene.source.licenceUrl}
              target="_blank"
              rel="noreferrer"
            >
              © OpenStreetMap contributors
            </a>
          )}
        </div>
      )}

      {allLines.length === 0 && (
        <div
          className="absolute inset-0 z-0"
          style={{
            background: `radial-gradient(ellipse 80% 60% at 50% 40%, ${lineColor}08, transparent 70%)`,
          }}
        />
      )}

      {/* 音量控件暂时隐藏；昼夜顶到右上 */}
      <div
        className="theme-toggle"
        style={{ opacity: mounted ? 1 : 0, top: 16 }}
      >
        <button
          type="button"
          className={`theme-btn ${theme === "day" ? "active" : ""}`}
          onClick={() => {
            if (theme !== "day") toggleTheme();
          }}
          aria-label="昼"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
          </svg>
        </button>
        <button
          type="button"
          className={`theme-btn ${theme === "night" ? "active" : ""}`}
          onClick={() => {
            if (theme !== "night") toggleTheme();
          }}
          aria-label="夜"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" />
          </svg>
        </button>
      </div>

      {/* 返回 */}
      <button type="button" onClick={onExit} className="game-back">
        <span className="game-back-full">← 返回首页（ESC）</span>
        <span className="game-back-short">← 返回</span>
      </button>

      {/* 顶部票卡 — 对齐 densyatyping .ticket（紧凑对战态隐藏：信息并入合并条与站牌） */}
      {!compactPlay ? (
        <div className="game-ticket-wrap">
          <div className="game-ticket">
            <div className="game-ticket-inner">
              <span className="game-ticket-badge">
                {timeLimit ? "环线挑战" : "冒险模式"}
              </span>
              {cityPinyin && currentStation ? (
                <button
                  type="button"
                  className="spelling-report-ticket-btn"
                  onClick={() => setSpellingReportOpen(true)}
                >
                  拼写有误？
                </button>
              ) : null}
              <div className="game-ticket-station">
                {currentStation?.name}
                {nextStation ? (
                  <span className="game-ticket-next">
                    （下一站 {nextStation.name}）
                  </span>
                ) : null}
              </div>
              <div className="game-ticket-line">
                {lineName}
                <span style={{ margin: "0 8px", opacity: 0.45 }}>·</span>
                第 {currentIndex + 1} / {stations.length} 站
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {!gameStarted && !showResult && !autoStartKey ? (
        <div className="game-start-overlay">
          <button
            type="button"
            className="game-start-btn"
            onClick={beginGame}
            autoFocus
          >
            开始 / Space
          </button>
        </div>
      ) : null}

      {/* 底部：timebar + 站牌 */}
      <div className="game-play" style={{ ["--line" as string]: lineColor }}>
        {pkOpponent && compactPlay ? (
          /* 紧凑对战态：对手 + 你 + 计时合并为一条，双进度颜色对齐地图双车 */
          <div
            className={`pk-duo-bar ${
              timeLimit && gameStarted && timeLeft <= 10 ? "danger" : ""
            }`}
            aria-label={`${pkOpponent.nickname} 与你的实时进度`}
          >
            <div className="pk-duo-row">
              <span className="pk-duo-who">对手 · {pkOpponent.nickname}</span>
              <span className="pk-duo-track" aria-hidden="true">
                <span
                  className="pk-duo-fill opp"
                  style={{ width: `${opponentRouteProgress}%` }}
                />
              </span>
              <span className="pk-duo-stat">
                {opponentProgress
                  ? `${opponentProgress.wpm} · ${opponentProgress.stationsCompleted} 站`
                  : "待出发"}
              </span>
            </div>
            <div className="pk-duo-row">
              <span className="pk-duo-who me">你</span>
              <span className="pk-duo-track" aria-hidden="true">
                <span
                  className="pk-duo-fill me"
                  style={{
                    width: `${selfRouteProgress}%`,
                    background: lineColor,
                  }}
                />
              </span>
              <span className="pk-duo-stat">
                {gameStarted ? currentWpm : 0} · {session.stationsCompleted} 站
              </span>
            </div>
            <div className="pk-duo-time">
              {timeLimit ? (
                <>
                  <span className="pk-duo-t-label">剩余</span>
                  <span className="pk-duo-t-value">
                    {gameStarted ? timeLeft : timeLimit}
                  </span>
                  <span className="pk-duo-t-label">秒</span>
                </>
              ) : (
                <>
                  <span className="pk-duo-t-label">用时</span>
                  <span className="pk-duo-t-value">
                    {gameStarted
                      ? `${Math.floor(elapsed / 60)}:${(elapsed % 60)
                          .toString()
                          .padStart(2, "0")}`
                      : "0:00"}
                  </span>
                </>
              )}
              <span className="pk-duo-t-meta">
                {lineName} · 第 {currentIndex + 1}/{stations.length} 站
              </span>
              <span className="pk-duo-t-wpm">
                {inputMethod === "hanzi"
                  ? "汉字"
                  : inputMethod === "shuangpin"
                    ? schemeNames[scheme] ?? "双拼"
                    : INPUT_METHOD_LABELS[inputMethod]}
              </span>
            </div>
          </div>
        ) : (
          <>
            {pkOpponent ? (
              <div
                className="pk-opponent-strip"
                aria-label={`${pkOpponent.nickname} 的实时进度`}
              >
                <span className="pk-opponent-name">
                  对手 · {pkOpponent.nickname}
                </span>
                <span className="pk-opponent-track" aria-hidden="true">
                  <span
                    className="pk-opponent-fill"
                    style={{
                      width: `${opponentRouteProgress}%`,
                      background: lineColor,
                    }}
                  />
                </span>
                <span className="pk-opponent-stat">
                  {opponentProgress
                    ? `${opponentProgress.wpm} WPM · ${opponentProgress.stationsCompleted} 站`
                    : "等待对手出发"}
                </span>
              </div>
            ) : null}
            <div
              className={`game-timebar ${
                timeLimit && gameStarted && timeLeft <= 10 ? "danger" : ""
              }${compactPlay ? " compact" : ""}`}
            >
              {timeLimit ? (
                <>
                  <span className="t-label">剩余</span>
                  <span className="t-value">
                    {gameStarted ? timeLeft : timeLimit}
                  </span>
                  <span className="t-label" style={{ letterSpacing: "0.05em", marginLeft: -4 }}>
                    秒
                  </span>
                </>
              ) : (
                <>
                  <span className="t-label">用时</span>
                  <span className="t-value">
                    {gameStarted
                      ? `${Math.floor(elapsed / 60)}:${(elapsed % 60)
                          .toString()
                          .padStart(2, "0")}`
                      : "0:00"}
                  </span>
                </>
              )}
              <span className="t-meta" style={{ marginLeft: 4 }}>
                {session.stationsCompleted} 站到达
              </span>
              <span className="t-wpm">{gameStarted ? currentWpm : 0} WPM</span>
            </div>
          </>
        )}

        <div
          key={`signboard-${shakeKey}`}
          className={`game-signboard ${showMiss || shakeKey > 0 ? "miss-flash" : ""}${compactPlay ? " compact" : ""}`}
          style={{ ["--line" as string]: lineColor }}
        >
          {/* 上一站 */}
          <div className="neighbor prev">
            {currentIndex > 0 ? (
              <span className="n-name">{stations[currentIndex - 1].name}</span>
            ) : null}
          </div>

          {/* 当前站 */}
          <div
            key={currentIndex}
            className={`current ${stationPhase === "entering" ? "animate-station-enter" : ""}`}
          >
            <div className="location">
              正在前往
              <span style={{ margin: "0 7px", opacity: 0.5 }}>·</span>
              {lineName}
              <span style={{ marginLeft: 8, opacity: 0.55, fontWeight: 700, fontSize: "0.85em" }}>
                {inputMethod === "hanzi"
                  ? "汉字"
                  : inputMethod === "shuangpin"
                    ? schemeNames[scheme] ?? "双拼"
                    : INPUT_METHOD_LABELS[inputMethod]}
              </span>
            </div>
            <div className="name">{currentStation?.name}</div>
          </div>

          {/* 下一站 */}
          <div className="neighbor next">
            {nextStation ? (
              <>
                <span className="n-name">{nextStation.name}</span>
                <span className="arrow">→</span>
              </>
            ) : null}
          </div>

          {/* 中文罗马字按音节留视觉空格；只有英文空格属于实际输入目标 */}
          <div
            key={`pinyin-${currentIndex}`}
            className="typing"
            style={{
              opacity: stationPhase === "exiting" ? 0 : 1,
              transition: "opacity 0.3s",
              fontSize: isHanziMode ? "1.35em" : undefined,
              letterSpacing: isHanziMode ? "0.12em" : undefined,
            }}
          >
            {displayUnits.map((unit, i) => {
              const isTyped = unit.inputIndex == null
                ? typedLength >= unit.inputOffset
                : unit.inputIndex < typedLength;
              const isNext =
                !matchState.isComplete && unit.inputIndex === typedLength;
              const isLastTyped =
                unit.inputIndex != null &&
                unit.inputIndex === typedLength - 1;
              const isSpace = unit.char === " ";
              return (
                <Fragment
                  key={
                    isLastTyped
                      ? `pop-${unit.inputIndex}-${popKey}`
                      : `display-${i}`
                  }
                >
                  {isNext && (
                    <span
                      className="caret-svg"
                      style={{ background: lineColor }}
                    />
                  )}
                  <span
                    className={[
                      isTyped ? "ok" : "rest",
                      isSpace ? "typing-space" : "",
                      isNext && showMiss ? "next-char miss" : "",
                      isLastTyped ? "animate-char-pop" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {isSpace ? "\u00a0" : unit.char}
                  </span>
                </Fragment>
              );
            })}
            {matchState.isComplete && isErrorFree && (
              <span className="ok" style={{ marginLeft: 8 }}>
                ✓
              </span>
            )}
          </div>

          <div className="band">
            <span className="badge">{lineName}</span>
          </div>

          {streak >= 3 && (
            <div
              className="animate-fade-in"
              style={{
                gridColumn: "1 / -1",
                textAlign: "center",
                marginTop: 4,
                fontSize: 12,
                fontWeight: 800,
                color: STREAK_COLOR,
              }}
            >
              🔥 {streak} 连击
            </div>
          )}

        </div>

        <SpellingReportDialog
          open={spellingReportOpen}
          city={cityPinyin ?? ""}
          cityName={cityPinyin ? getCityData(cityPinyin)?.city : undefined}
          lineId={lineId}
          station={currentStation}
          inputMethod={inputMethod}
          onClose={() => setSpellingReportOpen(false)}
        />

        {/*
          手机软键盘：仅此按钮可弹键盘（label 原生 focus，兼容性最好）
          不做站牌/全屏抢 focus，避免安卓闪关
        */}
        {needsSoftKeyboard && (
          <label className="mobile-kb-btn" htmlFor="game-type-input">
            <input
              id="game-type-input"
              ref={inputRef}
              type="text"
              className="mobile-type-input"
              defaultValue=""
              /* 软键盘优先 onInput（安卓 IME 更稳）；勿同时绑 onChange 以免双计 */
              onInput={isHanziMode ? handleHanziInput : handleLatinInput}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                composingRef.current = false;
                if (isHanziMode) {
                  handleHanziInput(
                    e as unknown as React.FormEvent<HTMLInputElement>
                  );
                } else {
                  handleLatinInput(
                    e as unknown as React.FormEvent<HTMLInputElement>
                  );
                }
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Backspace" &&
                  !composingRef.current &&
                  !e.currentTarget.value
                ) {
                  e.preventDefault();
                  recordRankedEvent("backspace");
                  const backspaced = handleBackspace(matchStateRef.current);
                  matchStateRef.current = backspaced;
                  setMatchState(backspaced);
                  const tLen = [...backspaced.target].length;
                  if (tLen > 0) {
                    typingProgressRef.current = [...backspaced.typed].length / tLen;
                  }
                  mapRef.current?.setMiss(false);
                }
              }}
              onPaste={(e) => {
                if (rankedRunId) e.preventDefault();
              }}
              onDrop={(e) => {
                if (rankedRunId) e.preventDefault();
              }}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              autoSave="off"
              spellCheck={false}
              enterKeyHint="next"
              lang={isHanziMode ? "zh-CN" : "en"}
              inputMode="text"
              aria-label={textInputLabel}
            />
            <span className="mobile-kb-btn-inner" aria-hidden="true">
              <span className="mobile-kb-btn-idle">
                <span className="mobile-kb-icon" aria-hidden="true">
                  ⌨
                </span>
                <span className="mobile-kb-text">轻点打开键盘</span>
              </span>
              <span className="mobile-kb-btn-focus">
                {isHanziMode
                  ? "输入站名汉字…"
                  : inputMethod === "english"
                    ? "请输入英文站名…"
                    : "请用英文键盘输入拼音…"}
              </span>
            </span>
          </label>
        )}
      </div>
    </div>
  );
}

function GameResult({
  wpm,
  accuracy,
  score,
  stationsCompleted,
  totalStations,
  elapsed,
  perfectStations,
  lineName,
  lineColor,
  fromStation,
  toStation,
  plannedTo,
  timeLimit,
  onExit,
  onRetry,
  rankedSubmission,
  selectedArena,
  botName,
  onArenaChange,
  onBotNameChange,
  onPublishRanked,
  pkResult,
  leaderboardHref,
}: {
  wpm: number;
  accuracy: number;
  score: number;
  stationsCompleted: number;
  totalStations: number;
  elapsed: number;
  perfectStations: number;
  lineName: string;
  lineColor: string;
  fromStation: string;
  toStation: string;
  plannedTo: string;
  timeLimit?: number;
  onExit?: () => void;
  onRetry: () => void;
  rankedSubmission?: RankedSubmissionState;
  selectedArena: Arena;
  botName: string;
  onArenaChange?: (arena: Arena) => void;
  onBotNameChange?: (name: string) => void;
  onPublishRanked?: () => void;
  pkResult?: PkResultView;
  leaderboardHref?: string;
}) {
  // score = WPM × accuracy²（准确率用 0–1）
  const grades = [
    { min: 0, name: "步行", tier: "入门" },
    { min: 50, name: "自行车", tier: "入门" },
    { min: 100, name: "电动车", tier: "入门" },
    { min: 150, name: "公交车", tier: "初级" },
    { min: 200, name: "有轨电车", tier: "初级" },
    { min: 250, name: "普通列车", tier: "中级" },
    { min: 300, name: "快速列车", tier: "中级" },
    { min: 350, name: "特快列车", tier: "中级" },
    { min: 400, name: "动车组", tier: "进阶" },
    { min: 450, name: "复兴号", tier: "进阶" },
    { min: 500, name: "和谐号", tier: "进阶" },
    { min: 550, name: "城际动车", tier: "高手" },
    { min: 600, name: "高铁 G 字头", tier: "高手" },
    { min: 650, name: "高铁复兴号", tier: "高手" },
    { min: 700, name: "高铁智能动车", tier: "顶尖" },
    { min: 750, name: "磁悬浮列车", tier: "顶尖" },
    { min: 800, name: "超级磁悬浮", tier: "顶尖" },
    { min: 850, name: "音速列车", tier: "传说" },
    { min: 900, name: "光速列车", tier: "传说" },
    { min: 950, name: "TGV", tier: "传说" },
    { min: 1050, name: "新干线", tier: "传说" },
    { min: 1100, name: "中央新干线", tier: "神话" },
    { min: 1150, name: "超导磁悬浮", tier: "神话" },
    { min: 1200, name: "音速之壁", tier: "神话" },
    { min: 1250, name: "子弹列车", tier: "神话" },
    { min: 1300, name: "流星", tier: "神话" },
    { min: 1350, name: "幻之超特急", tier: "神话" },
    { min: 1400, name: "都市传说特急", tier: "神话" },
    { min: 1450, name: "黄医生号", tier: "神话" },
  ];

  let gi = 0;
  for (let i = 0; i < grades.length; i++) {
    if (score >= grades[i].min) gi = i;
    else break;
  }
  const grade = grades[gi];
  const next = grades[gi + 1] ?? null;
  const needNext = next ? Math.max(0, next.min - score) : 0;

  const mm = Math.floor(elapsed / 60);
  const ss = elapsed % 60;
  const endName = stationsCompleted > 0 ? toStation : fromStation;
  const isPerfect =
    perfectStations === stationsCompleted && stationsCompleted > 0;
  const journeyKind = timeLimit ? "环线" : "旅途";
  // 可读用时：不足 1 分只报秒；否则「M 分 S 秒」
  const elapsedReadable =
    mm > 0
      ? `${mm} 分 ${ss} 秒`
      : `${elapsed} 秒`;

  // 一句话水平解读（给截图看的，不堆表格）
  const tierBlurb: Record<string, string> = {
    入门: "刚起步，继续坐几站就熟了",
    初级: "能稳定完成行程，日常水平",
    中级: "又快又稳，超过多数玩家",
    进阶: "熟练键位，属于进阶玩家",
    高手: "高分区，明显强于平均",
    顶尖: "极限练习区，极少数人",
    传说: "传说级手速",
    神话: "天花板附近",
  };
  const publishedJourneyScore =
    !timeLimit &&
    rankedSubmission?.status === "accepted" &&
    rankedSubmission.result.status === "ranked"
      ? rankedSubmission.result.score
      : null;
  let pkOutcomeReason = "";
  if (pkResult?.status === "complete") {
    const opponent = pkResult.opponentResult;
    const direction = pkResult.outcome === "win" ? "领先" : "落后";
    if (pkResult.outcome === "draw") {
      pkOutcomeReason = "双方总分、准确率和到站数完全相同";
    } else if (score !== opponent.score) {
      pkOutcomeReason = `总分${direction} ${Math.abs(score - opponent.score)} 分`;
    } else if (accuracy !== opponent.accuracy) {
      pkOutcomeReason = `同分，准确率${direction} ${Math.abs(
        accuracy - opponent.accuracy
      )}%`;
    } else {
      pkOutcomeReason = `同分同准确率，到站数${direction} ${Math.abs(
        stationsCompleted - opponent.stationsCompleted
      )}`;
    }
  }

  return (
    <div className="result-overlay">
      {/* 可截图主卡：信息克制、居中、一张图看懂 */}
      <div
        className={`share-card animate-fade-in${
          pkResult
            ? ` is-pk-result is-pk-${
                pkResult.status === "complete"
                  ? pkResult.outcome
                  : "waiting"
              }`
            : ""
        }`}
      >
        <div className="share-card-brand">地铁打字</div>

        {pkResult ? (
          <div
            className={`pk-result-panel ${
              pkResult.status === "complete"
                ? `is-${pkResult.outcome}`
                : "is-waiting"
            }`}
            role="status"
            aria-live="assertive"
          >
            <span className="pk-result-mark" aria-hidden="true">
              {pkResult.status === "waiting"
                ? "…"
                : pkResult.outcome === "win"
                  ? "胜"
                  : pkResult.outcome === "lose"
                    ? "负"
                    : "和"}
            </span>
            <span className="pk-result-kicker">
              {pkResult.status === "waiting" ? "等待结算" : "1v1 对局结束"}
            </span>
            <strong className="pk-result-title">
              {pkResult.status === "waiting"
                ? "你已完成"
                : pkResult.outcome === "win"
                  ? "你赢了"
                  : pkResult.outcome === "lose"
                    ? "你输了"
                    : "打成平局"}
            </strong>
            <small className="pk-result-reason">
              {pkResult.status === "waiting"
                ? `正在等 ${pkResult.opponentNickname} 完成本局`
                : pkOutcomeReason}
            </small>
          </div>
        ) : null}

        <div className="share-card-route">
          <span className="share-card-dot" style={{ background: lineColor }} />
          <span className="share-card-line">{lineName}</span>
          <span className="share-card-mode">
            {pkResult
              ? "1v1 联机"
              : timeLimit
                ? `${timeLimit}s 挑战`
                : "冒险"}
          </span>
        </div>

        <div className="share-card-path">
          <span>{fromStation || "—"}</span>
          <span className="share-card-arrow" style={{ color: lineColor }}>
            →
          </span>
          <span>{endName || "—"}</span>
        </div>
        <div className="share-card-path-sub">
          {stationsCompleted}/{totalStations} 站
          {isPerfect ? " · 全完美" : ""}
        </div>

        {pkResult ? (
          <div className="pk-result-scoreboard">
            <div
              className={`pk-result-player${
                pkResult.status === "complete" &&
                pkResult.outcome === "win"
                  ? " is-winner"
                  : ""
              }`}
            >
              <span className="pk-result-player-name">你</span>
              <strong>{score}</strong>
              <small>总分</small>
              <span className="pk-result-player-stats">
                {wpm} WPM · {accuracy}% · {stationsCompleted} 站
              </span>
            </div>
            <span className="pk-result-vs" aria-hidden="true">
              VS
            </span>
            <div
              className={`pk-result-player${
                pkResult.status === "complete" &&
                pkResult.outcome === "lose"
                  ? " is-winner"
                  : ""
              }`}
            >
              <span
                className="pk-result-player-name"
                title={pkResult.opponentNickname}
              >
                {pkResult.opponentNickname}
              </span>
              {pkResult.status === "complete" ? (
                <>
                  <strong>{pkResult.opponentResult.score}</strong>
                  <small>总分</small>
                  <span className="pk-result-player-stats">
                    {pkResult.opponentResult.wpm} WPM ·{" "}
                    {pkResult.opponentResult.accuracy}% ·{" "}
                    {pkResult.opponentResult.stationsCompleted} 站
                  </span>
                </>
              ) : (
                <>
                  <strong className="is-pending">···</strong>
                  <small>比赛中</small>
                  <span className="pk-result-player-stats">
                    成绩到齐后自动判定
                  </span>
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* 完成时间：分享卡视觉焦点之一 */}
            <div className="share-card-elapsed">
              <p className="share-card-elapsed-line">
                你用时{" "}
                <strong className="share-card-elapsed-num">
                  {elapsedReadable}
                </strong>
              </p>
              <p className="share-card-elapsed-sub">
                完成了本次{journeyKind}
              </p>
            </div>

            <div className="share-card-tier">{grade.tier}</div>
            <h2 className="share-card-title font-display">{grade.name}</h2>
            <p className="share-card-blurb">{tierBlurb[grade.tier] ?? ""}</p>

            <div className="share-card-score">
              <span className="share-card-score-label">
                {publishedJourneyScore == null ? "总分" : "旅程分"}
              </span>
              <span className="share-card-score-num">
                {publishedJourneyScore ?? score}
              </span>
              {publishedJourneyScore != null ? (
                <span className="share-card-score-next">基础分 {score}</span>
              ) : next ? (
                <span className="share-card-score-next">
                  距「{next.name}」还差 {needNext}
                </span>
              ) : (
                <span className="share-card-score-next">已达最高称号</span>
              )}
            </div>

            <div className="share-card-stats">
              <div>
                <b>{wpm}</b>
                <span>WPM</span>
              </div>
              <div>
                <b>{accuracy}%</b>
                <span>准确率</span>
              </div>
              <div>
                <b>{stationsCompleted}</b>
                <span>到站</span>
              </div>
            </div>
          </>
        )}

        {rankedSubmission && rankedSubmission.status !== "idle" ? (
          <div className="ranked-result" role="status" aria-live="polite">
            {rankedSubmission.status === "submitting" ? (
              <>
                <span className="ranked-result-kicker">排位成绩验证中</span>
                <strong>正在重放本局输入轨迹…</strong>
              </>
            ) : rankedSubmission.status === "error" ? (
              <>
                <span className="ranked-result-kicker">本地成绩已保留</span>
                <strong>{rankedSubmission.message}</strong>
              </>
            ) : rankedSubmission.result.status === "quarantined" ? (
              <>
                <span className="ranked-result-kicker">成绩待复核</span>
                <strong>本局暂未进入公开排行榜</strong>
              </>
            ) : (
              <>
                <span className="ranked-result-kicker">
                  {rankedSubmission.result.player.nickname} ·
                  {rankedSubmission.result.player.tag}
                </span>
                <div className="ranked-result-ranks">
                  <span>
                    本周 <b>#{rankedSubmission.result.ranks.week}</b>
                  </span>
                  <span>
                    总榜 <b>#{rankedSubmission.result.ranks.allTime}</b>
                  </span>
                </div>
              </>
            )}
            {leaderboardHref ? (
              <a className="ranked-result-link" href={leaderboardHref}>
                查看排行榜与修改昵称 →
              </a>
            ) : null}
          </div>
        ) : null}

        <div className="share-card-foot">
          {pkResult
            ? "依次比较总分、准确率和到站数"
            : publishedJourneyScore == null
            ? "总分 = WPM × 准确率² · 地铁打字"
            : "旅程分 = 基础分 × 持续系数 × 路线系数 · 地铁打字"}
        </div>
      </div>

      {/* 操作区不进截图视觉中心：放在卡外、弱化 */}
      <div
        className={`share-card-actions${pkResult ? " is-pk-result" : ""}`}
      >
        {onPublishRanked ? (
          <>
            {/* 赛道选择 */}
            {rankedSubmission?.status !== "accepted" && (
              <div className="arena-selector">
                <button
                  type="button"
                  className={`arena-btn ${selectedArena === "human" ? "active" : ""}`}
                  onClick={() => onArenaChange?.("human")}
                >
                  人类榜
                </button>
                <button
                  type="button"
                  className={`arena-btn ${selectedArena === "ai" ? "active" : ""}`}
                  onClick={() => onArenaChange?.("ai")}
                >
                  AI 竞技场
                </button>
              </div>
            )}
            {selectedArena === "ai" && rankedSubmission?.status !== "accepted" && (
              <input
                className="arena-bot-name"
                type="text"
                value={botName}
                onChange={(e) => onBotNameChange?.(e.target.value)}
                placeholder="脚本名称（可选）"
                maxLength={40}
              />
            )}
            <button
              type="button"
              className="result-btn result-btn-rank"
              disabled={
                rankedSubmission?.status === "submitting" ||
                rankedSubmission?.status === "accepted"
              }
              onClick={onPublishRanked}
            >
              {rankedSubmission?.status === "submitting"
                ? "正在发到排行榜…"
                : rankedSubmission?.status === "accepted"
                  ? "已发到排行榜"
                  : rankedSubmission?.status === "error"
                    ? "重试发到排行榜"
                    : selectedArena === "ai"
                      ? "发到 AI 竞技场"
                      : "发到排行榜"}
            </button>
          </>
        ) : null}
        <button type="button" className="result-btn result-btn-primary" onClick={onRetry}>
          {pkResult ? "重新配对" : "再来一局"}
        </button>
        <button type="button" className="result-btn result-btn-home" onClick={onExit}>
          返回首页
        </button>
      </div>
    </div>
  );
}
