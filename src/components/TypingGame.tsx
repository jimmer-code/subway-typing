"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  createMatchState,
  matchInput,
  handleBackspace,
  createTypingSession,
  recordKey,
  recordStation,
  calculateStats,
  getElapsedSeconds,
  getStationTarget,
} from "@/lib/typing-engine";
import type { MatchState, TypingSession } from "@/lib/typing-engine";
import { getSettings, getTheme, setTheme as setThemeStore } from "@/lib/storage";
import { getCityData } from "@/lib/metro-data";
import type { Station, InputMethod, ShuangpinScheme, Theme, MetroLine } from "@/lib/types";
import MetroMap, { type MetroMapHandle } from "@/components/MetroMap";
import { initAudio, playSfx, setVolume } from "@/lib/sfx";

interface TypingGameProps {
  stations: Station[];
  lineColor: string;
  lineName: string;
  lineId?: string;
  cityPinyin?: string;
  onComplete?: (stats: {
    wpm: number;
    accuracy: number;
    score: number;
    stationsCompleted: number;
  }) => void;
  onExit?: () => void;
  timeLimit?: number;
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
  onComplete,
  onExit,
  timeLimit,
}: TypingGameProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const settings = getSettings();
  const inputMethod = settings.inputMethod as InputMethod;
  const scheme = settings.shuangpinScheme as ShuangpinScheme;

  const [matchState, setMatchState] = useState<MatchState>(() =>
    createMatchState(
      stations[0]
        ? getStationTarget(stations[0], inputMethod, scheme)
        : ""
    )
  );
  const [session, setSession] = useState<TypingSession>(() =>
    createTypingSession()
  );
  const [showResult, setShowResult] = useState(false);
  const [timeLeft, setTimeLeft] = useState(timeLimit ?? 0);
  const [shakeKey, setShakeKey] = useState(0);
  const [recentWpm, setRecentWpm] = useState(0);
  const [streak, setStreak] = useState(0);
  const [typingProgress, setTypingProgress] = useState(0);
  const [perfectStations, setPerfectStations] = useState(0);
  const [stationPhase, setStationPhase] = useState<"entering" | "idle" | "exiting">(
    "entering"
  );
  const [popKey, setPopKey] = useState(0);
  const [theme, setThemeState] = useState<Theme>("day");
  const [mounted, setMounted] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recentKeys = useRef<{ time: number; correct: boolean }[]>([]);
  const mapRef = useRef<MetroMapHandle | null>(null);
  const prevStationIndex = useRef(0);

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
    return createMatchState(
      getStationTarget(station, inputMethodRef.current, schemeRef.current)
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
    inputRef.current?.focus();
    const t = setTimeout(() => setStationPhase("idle"), 300);
    return () => clearTimeout(t);
  }, []);

  const toggleTheme = () => {
    const next = theme === "day" ? "night" : "day";
    setThemeStore(next);
    setThemeState(next);
  };

  const updateRecentWpm = useCallback(() => {
    const now = Date.now();
    const windowMs = 10000;
    recentKeys.current = recentKeys.current.filter(
      (k) => now - k.time < windowMs
    );
    const correctInWindow = recentKeys.current.filter((k) => k.correct).length;
    const wpm = Math.round((correctInWindow / 5) * (60000 / windowMs));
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
      setSession(finalSession);
      setShowResult(true);
      setTypingProgress(0);
      const stats = calculateStats(finalSession);
      onComplete?.({
        wpm: stats.wpm,
        accuracy: stats.accuracy,
        score: stats.score,
        stationsCompleted: nextIndex,
      });
      return;
    }

    setTypingProgress(0);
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

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (showResultRef.current) return;

      if (e.key === "Escape") {
        onExit?.();
        return;
      }

      if (e.key === "F11" || (e.key === "f" && e.shiftKey)) {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      // 进入/过站动画期间仍允许输入（和原版一样不卡手感）
      if (matchStateRef.current.isComplete) return;

      if (e.key === "Backspace") {
        e.preventDefault();
        const backspaced = handleBackspace(matchStateRef.current);
        matchStateRef.current = backspaced;
        setMatchState(backspaced);
        if (backspaced.target.length > 0) {
          setTypingProgress(backspaced.typed.length / backspaced.target.length);
        }
        mapRef.current?.setMiss(false);
        return;
      }

      if (e.key.length !== 1 || !/[a-z]/i.test(e.key)) return;

      e.preventDefault();

      const now = Date.now();
      const currentMatchState = matchStateRef.current;
      const newState = matchInput(currentMatchState, e.key);
      // 原版语义：错键不写入 typed；对键 typed 变长
      const isCorrect = newState.typed.length > currentMatchState.typed.length;
      const isMiss = !isCorrect;

      matchStateRef.current = newState;
      const newSession = recordKey(sessionRef.current, isCorrect);
      sessionRef.current = newSession;

      recentKeys.current.push({ time: now, correct: isCorrect });
      setSession(newSession);
      setMatchState(newState);
      updateRecentWpm();

      if (newState.target.length > 0) {
        setTypingProgress(newState.typed.length / newState.target.length);
      }

      if (isCorrect) {
        setPopKey((k) => k + 1);
        mapRef.current?.setMiss(false);
        playSfx("hit", 0.3);
      } else if (isMiss) {
        // 错键：不吞入字符，下一待敲字符红闪 + 列车抖动（对齐 densyatyping）
        setShakeKey((k) => k + 1);
        setStreak(0);
        mapRef.current?.setMiss(true);
        playSfx("miss", 0.5);
        setTimeout(() => {
          // 若期间没有新的 miss，收起列车红态；文字 miss 由 state.missFlash 控制
          if (!matchStateRef.current.missFlash) {
            mapRef.current?.setMiss(false);
          } else {
            mapRef.current?.setMiss(false);
          }
        }, 320);
      }

      if (newState.isComplete) {
        const finalSession = recordStation(newSession);
        sessionRef.current = finalSession;

        const currentSta = stations[currentIndexRef.current];
        if (currentSta?.x != null && currentSta?.y != null) {
          mapRef.current?.triggerRipple(currentSta.x, currentSta.y);
        }

        playSfx("arrival", 0.7);

        const nextIndex = currentIndexRef.current + 1;
        if (nextIndex >= stations.length) {
          playSfx("finish", 1.0);
        }

        // 本站是否全对：本站 missCount===0
        if (newState.missCount === 0) {
          setPerfectStations((p) => p + 1);
          setStreak((s) => s + 1);
        } else {
          setStreak(0);
        }

        if (nextIndex >= stations.length) {
          setSession(finalSession);
          setShowResult(true);
          setTypingProgress(0);
          const stats = calculateStats(finalSession);
          onComplete?.({
            wpm: stats.wpm,
            accuracy: stats.accuracy,
            score: stats.score,
            stationsCompleted: nextIndex,
          });
          return;
        }

        setTypingProgress(0);
        const nextStation = stations[nextIndex];
        const newMatchState = makeMatchState(nextStation);
        matchStateRef.current = newMatchState;
        currentIndexRef.current = nextIndex;
        setMatchState(newMatchState);
        setCurrentIndex(nextIndex);
        setSession(finalSession);
        setStationPhase("entering");
        stationPhaseRef.current = "idle";
        setTimeout(() => {
          setStationPhase("idle");
          stationPhaseRef.current = "idle";
        }, 200);
      }
    },
    [stations, onExit, toggleFullscreen, updateRecentWpm, onComplete, makeMatchState]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  useEffect(() => {
    if (!timeLimit) return;
    if (timeLeft <= 0) return;

    // Play countdown sound in last 5 seconds
    if (timeLeft <= 5 && timeLeft > 0) {
      playSfx("countdown", 0.4);
    }

    const timer = setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          clearInterval(timer);
          return 0;
        }
        return t - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [timeLimit, timeLeft]);

  useEffect(() => {
    if (timeLimit && timeLeft === 0 && !showResult) {
      setShowResult(true);
      const stats = calculateStats(session);
      onComplete?.({
        wpm: stats.wpm,
        accuracy: stats.accuracy,
        score: stats.score,
        stationsCompleted: session.stationsCompleted,
      });
    }
  }, [timeLeft, timeLimit, showResult, session, onComplete]);

  const currentStation = stations[currentIndex];
  const nextStation = stations[currentIndex + 1];
  const stats = calculateStats(session);
  const elapsed = getElapsedSeconds(session);
  const isErrorFree = matchState.missCount === 0;
  const currentWpm = recentWpm || stats.wpm;
  const typedChars = matchState.typed.split("");
  const remainingChars = matchState.remaining.split("");
  const showMiss = matchState.missFlash;

  const handleRetry = () => {
    setCurrentIndex(0);
    setMatchState(makeMatchState(stations[0]));
    setSession(createTypingSession());
    setShowResult(false);
    setStreak(0);
    setPerfectStations(0);
    setShakeKey(0);
    setPopKey(0);
    setTimeLeft(timeLimit ?? 0);
    setStationPhase("entering");
    recentKeys.current = [];
    inputRef.current?.focus();
    setTimeout(() => setStationPhase("idle"), 300);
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
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className="h-full w-full overflow-hidden relative"
      style={{ background: "var(--scene-bg)" }}
      onClick={() => inputRef.current?.focus()}
    >
      <input
        ref={inputRef}
        type="text"
        className="absolute opacity-0 pointer-events-none -z-10"
        style={{ width: 1, height: 1, top: 0, left: 0 }}
        value=""
        onChange={() => {}}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
      />

      {/* Metro map background with train animation */}
      {allLines.length > 0 && (
        <div style={{ position: "fixed", inset: 0, zIndex: 0, background: "var(--map-bg)" }}>
          <div style={{ position: "absolute", inset: 0, zIndex: 1 }}>
            <MetroMap
              lines={allLines}
              currentLineId={lineId ?? null}
              currentStations={stations}
              lineColor={lineColor}
              currentStationIndex={currentIndex}
              typingProgress={typingProgress}
              onReady={(handle) => {
                mapRef.current = handle;
              }}
            />
          </div>
          {/* 与原版 reveal-fade 同思路：中心清晰、边缘压暗，UI 可读 */}
          <div
            className="reveal-fade"
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 2,
              pointerEvents: "none",
              opacity: 0.55,
            }}
          />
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
      <div className="theme-toggle" style={{ opacity: mounted ? 1 : 0, top: 16 }}>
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
        ← 返回首页（ESC）
      </button>

      {/* 顶部票卡 — 对齐 densyatyping .ticket */}
      <div className="game-ticket-wrap">
        <div className="game-ticket">
          <div className="game-ticket-inner">
            <span className="game-ticket-badge">
              {timeLimit ? "环线挑战" : "冒险模式"}
            </span>
            <div className="game-ticket-station">
              {currentStation?.name}
              {nextStation ? (
                <span
                  style={{
                    color: "var(--text-muted)",
                    fontWeight: 700,
                    fontSize: "0.72em",
                    marginLeft: 10,
                  }}
                >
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

      {/* 底部：timebar + 站牌 */}
      <div className="game-play" style={{ ["--line" as string]: lineColor }}>
        <div
          className={`game-timebar ${timeLimit && timeLeft <= 10 ? "danger" : ""}`}
        >
          {timeLimit ? (
            <>
              <span className="t-label">剩余</span>
              <span className="t-value">{timeLeft}</span>
              <span className="t-label" style={{ letterSpacing: "0.05em", marginLeft: -4 }}>
                秒
              </span>
            </>
          ) : (
            <>
              <span className="t-label">用时</span>
              <span className="t-value">
                {Math.floor(elapsed / 60)}:
                {(elapsed % 60).toString().padStart(2, "0")}
              </span>
            </>
          )}
          <span className="t-meta" style={{ marginLeft: 4 }}>
            {session.stationsCompleted} 站到达
          </span>
          <span className="t-wpm">{currentWpm} WPM</span>
        </div>

        <div
          key={`signboard-${shakeKey}`}
          className={`game-signboard ${showMiss || shakeKey > 0 ? "miss-flash" : ""}`}
          style={{ ["--line" as string]: lineColor }}
        >
          {/* 上一站 */}
          <div className="neighbor prev">
            {currentIndex > 0 ? (
              <>
                <span className="n-name">{stations[currentIndex - 1].name}</span>
                <span className="n-romaji">
                  {stations[currentIndex - 1].fullPinyin}
                </span>
              </>
            ) : null}
          </div>

          {/* 当前站 */}
          <div
            key={currentIndex}
            className={`current ${stationPhase === "entering" ? "animate-station-enter" : ""}`}
          >
            <div className="location">{lineName}</div>
            <div className="name">{currentStation?.name}</div>
            <div className="yomi">{currentStation?.fullPinyin}</div>
          </div>

          {/* 下一站 */}
          <div className="neighbor next">
            {nextStation ? (
              <>
                <span className="n-name">{nextStation.name}</span>
                <span className="n-romaji">{nextStation.fullPinyin}</span>
                <span className="arrow">→</span>
              </>
            ) : null}
          </div>

          {/* 拼音输入行 */}
          <div
            key={`pinyin-${currentIndex}`}
            className="typing"
            style={{
              opacity: stationPhase === "exiting" ? 0 : 1,
              transition: "opacity 0.3s",
            }}
          >
            {typedChars.map((char, i) => {
              const isLastTyped = i === typedChars.length - 1;
              return (
                <span
                  key={isLastTyped ? `pop-${popKey}` : `typed-${i}`}
                  className={`ok ${isLastTyped ? "animate-char-pop" : ""}`}
                >
                  {char}
                </span>
              );
            })}
            {!matchState.isComplete && (
              <span className="caret-svg" style={{ background: lineColor }} />
            )}
            {!matchState.isComplete &&
              remainingChars.map((char, i) => (
                <span
                  key={`rest-${i}`}
                  className={
                    i === 0 && showMiss
                      ? "rest next-char miss"
                      : "rest"
                  }
                >
                  {char}
                </span>
              ))}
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
  const ss = (elapsed % 60).toString().padStart(2, "0");
  const endName = stationsCompleted > 0 ? toStation : fromStation;
  const isPerfect =
    perfectStations === stationsCompleted && stationsCompleted > 0;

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

  return (
    <div className="result-overlay">
      {/* 可截图主卡：信息克制、居中、一张图看懂 */}
      <div className="share-card animate-fade-in">
        <div className="share-card-brand">地铁打字</div>

        <div className="share-card-route">
          <span className="share-card-dot" style={{ background: lineColor }} />
          <span className="share-card-line">{lineName}</span>
          <span className="share-card-mode">
            {timeLimit ? `${timeLimit}s 挑战` : "冒险"}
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
          {stationsCompleted}/{totalStations} 站 · {mm}:{ss}
          {isPerfect ? " · 全完美" : ""}
        </div>

        <div className="share-card-tier">{grade.tier}</div>
        <h2 className="share-card-title font-display">{grade.name}</h2>
        <p className="share-card-blurb">{tierBlurb[grade.tier] ?? ""}</p>

        <div className="share-card-score">
          <span className="share-card-score-label">总分</span>
          <span className="share-card-score-num">{score}</span>
          {next ? (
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

        <div className="share-card-foot">
          总分 = WPM × 准确率² · 地铁打字
        </div>
      </div>

      {/* 操作区不进截图视觉中心：放在卡外、弱化 */}
      <div className="share-card-actions">
        <button type="button" className="result-btn result-btn-primary" onClick={onRetry}>
          再来一局
        </button>
        <button type="button" className="result-btn result-btn-home" onClick={onExit}>
          返回首页
        </button>
      </div>
    </div>
  );
}

