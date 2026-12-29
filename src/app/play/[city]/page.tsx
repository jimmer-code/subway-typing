"use client";

import {
  useState,
  use,
  useEffect,
  useRef,
  useTransition,
  useMemo,
  Suspense,
  type CSSProperties,
  type FormEvent,
} from "react";
import { flushSync } from "react-dom";
import TransferPlanner from "@/components/TransferPlanner";
import type { TransferRoute } from "@/lib/transfer-route";
import { useRouter, useSearchParams } from "next/navigation";
import { CITY_ORDER, getCityData, searchStations } from "@/lib/metro-data";
import {
  clearPracticeRecords,
  getUnlockedData,
  type PersonalRecord,
  recordPlayResult,
  getSettings,
  clearedLineKey,
  saveSettings,
  setSelectedCity,
} from "@/lib/storage";
import {
  createRankedRun,
  finishRankedRun,
  solvePow,
  LeaderboardApiError,
  updateLeaderboardNickname,
} from "@/lib/leaderboard";
import {
  ADVENTURE_MIN_TARGET_UNITS,
  adventureRouteIsRanked,
  countAdventureTargetUnits,
} from "@/lib/adventure-ranking";
import { preloadCityMapScene } from "@/lib/map-scene-loader";
import { getStationReading } from "@/lib/typing-engine";
import TypingGame from "@/components/TypingGame";
import type {
  Station,
  GameMode,
  CityData,
  InputMethod,
  MetroLine,
  ShuangpinScheme,
  CityMapScene,
  PracticeStats,
  UnlockedData,
} from "@/lib/types";
import {
  leaderboardArena,
  type Arena,
  type RankedInputEvent,
  type RankedRun,
  type RankedSubmissionState,
} from "@/lib/leaderboard-types";
import {
  normalizeInputMethodForCity,
  preferredInputMethodForCitySelection,
} from "@/lib/input-method";

function lineStyle(color: string) {
  const [red, green, blue] = [1, 3, 5].map(offset => {
    const channel = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return { background: color, color: luminance > 0.179 ? "#000" : "#fff" };
}

/** 本次站点序列是否覆盖整条线路（正序或逆序） */
function isFullLineRun(line: MetroLine | undefined, stations: Station[]): boolean {
  if (!line || stations.length === 0) return false;
  if (stations.length !== line.stations.length) return false;
  const full = line.stations.map((s) => s.name);
  const names = stations.map((s) => s.name);
  const fwd = names.every((n, i) => n === full[i]);
  const rev = names.every((n, i) => n === full[full.length - 1 - i]);
  return fwd || rev;
}

function hasGeneratedGuestName(player: RankedRun["player"]): boolean {
  return player.nickname === `乘客·${player.tag}`;
}

function NicknameDialog({
  tag,
  nickname,
  error,
  isSaving,
  onNicknameChange,
  onCancel,
  onSubmit,
}: {
  tag: string;
  nickname: string;
  error: string;
  isSaving: boolean;
  onNicknameChange: (nickname: string) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <div className="ranked-nickname-backdrop">
      <form
        className="ranked-nickname-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ranked-nickname-title"
        onSubmit={onSubmit}
      >
        <div className="ranked-nickname-ticket" aria-hidden="true">
          RANKED TICKET · {tag}
        </div>
        <h2 id="ranked-nickname-title">先取一个上榜昵称</h2>
        <p>无需登录。以后这台设备会记住你，点击即可直接发榜。</p>

        <label className="ranked-nickname-field">
          <span>排行榜昵称</span>
          <input
            autoFocus
            value={nickname}
            minLength={2}
            maxLength={12}
            placeholder="例如：南山早班车"
            disabled={isSaving}
            onChange={(event) => onNicknameChange(event.target.value)}
          />
        </label>

        <div className="ranked-nickname-hint" aria-live="polite">
          {error || "2–12 个字符，之后可在排行榜里修改"}
        </div>

        <div className="ranked-nickname-actions">
          <button type="button" disabled={isSaving} onClick={onCancel}>
            暂不发布
          </button>
          <button type="submit" className="primary" disabled={isSaving}>
            {isSaving ? "正在发榜…" : "保存昵称并发榜"}
          </button>
        </div>
      </form>
    </div>
  );
}

function PlayPageInner({ city }: { city: string }) {
  const searchParams = useSearchParams();
  const mode = (searchParams.get("mode") as GameMode) || "adventure";
  const router = useRouter();

  const [ride, setRide] = useState<
    | { kind: "line"; line: MetroLine; stations: Station[] }
    | ({ kind: "transfer" } & TransferRoute)
    | { kind: "drill"; stations: Station[]; sequence: number }
    | null
  >(null);
  const [record, setRecord] = useState<PersonalRecord | null>(null);
  const lineId = ride?.kind === "line" ? ride.line.id : "";
  const [gameMapScene, setGameMapScene] = useState<
    CityMapScene | undefined
  >();
  const [startingLineId, setStartingLineId] = useState<string | null>(null);
  const [rankedRun, setRankedRun] = useState<RankedRun | null>(null);
  const [rankedInputMethod, setRankedInputMethod] =
    useState<InputMethod | null>(null);
  const [pendingRankedEvents, setPendingRankedEvents] = useState<
    RankedInputEvent[] | null
  >(null);
  const [rankedSubmission, setRankedSubmission] =
    useState<RankedSubmissionState>({ status: "idle" });
  const [selectedArena, setSelectedArena] = useState<Arena>("human");
  const [botName, setBotName] = useState("");
  const [isNicknameDialogOpen, setIsNicknameDialogOpen] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [nicknameError, setNicknameError] = useState("");
  const [isSavingNickname, startSavingNickname] = useTransition();
  const rankedIdempotencyKeyRef = useRef<string | null>(null);
  const [setupInput, setSetupInput] = useState<{
    method: InputMethod;
    scheme: ShuangpinScheme;
  }>({ method: "quanpin", scheme: "xiaohe" });

  const cityData = getCityData(city);

  useEffect(() => {
    const settings = getSettings();
    setSetupInput({
      method: normalizeInputMethodForCity(city, settings.inputMethod),
      scheme: settings.shuangpinScheme as ShuangpinScheme,
    });
  }, [city]);

  useEffect(() => {
    let active = true;
    void preloadCityMapScene(city).then(scene => {
      if (active) setGameMapScene(scene);
    });
    return () => { active = false; };
  }, [city]);

  if (!cityData) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center">
          <p className="text-[var(--muted)]">未找到该城市数据</p>
          <button
            onClick={() => router.push("/")}
            className="mt-4 px-4 py-2 rounded-lg bg-[var(--accent)] text-white"
          >
            返回首页
          </button>
        </div>
      </div>
    );
  }

  const gameMode = mode;

  const startGame = async (selectedStations: Station[], line: MetroLine) => {
    if (selectedStations.length === 0) return;
    const id = line.id;
    setStartingLineId(id);
    setRecord(null);
    setRankedRun(null);
    setRankedInputMethod(null);
    setPendingRankedEvents(null);
    setRankedSubmission({ status: "idle" });
    setSelectedArena("human");
    setBotName("");
    setIsNicknameDialogOpen(false);
    setNicknameDraft("");
    setNicknameError("");
    rankedIdempotencyKeyRef.current = null;

    const settings = getSettings();
    const inputMethod = normalizeInputMethodForCity(city, settings.inputMethod);
    const scheme = settings.shuangpinScheme as ShuangpinScheme;
    const eligible = gameMode === "loop" || (
      gameMode === "adventure" && adventureRouteIsRanked(
        countAdventureTargetUnits(selectedStations, inputMethod, scheme),
        inputMethod
      )
    );
    if (eligible) {
      try {
        const run = await createRankedRun({
          mode: gameMode,
          arena: "human",
          city,
          lineId: id,
          inputMethod,
          shuangpinScheme: scheme,
          stationNames:
            gameMode === "adventure"
              ? selectedStations.map((station) => station.name)
              : undefined,
        });
        setRankedRun(run);
        setRankedInputMethod(inputMethod);
      } catch (error) {
        const message =
          error instanceof LeaderboardApiError
            ? error.message
            : "排行榜服务未连接，本局仍可正常练习";
        setRankedSubmission({ status: "error", message });
      }
    }

    setRide({ kind: "line", line, stations: selectedStations });
    setStartingLineId(null);
  };

  const startDrill = (stations: Station[]) => {
    // 同步挂载输入框，保留移动端点击手势。
    flushSync(() => {
      setRecord(null);
      setRankedRun(null);
      setRankedSubmission({ status: "idle" });
      setPendingRankedEvents(null);
      const sequence = ride?.kind === "drill" ? ride.sequence + 1 : 1;
      setRide({ kind: "drill", stations, sequence });
    });
  };

  const handleComplete = (
    stats: {
      wpm: number;
      accuracy: number;
      score: number;
      stationsCompleted: number;
    },
    rankedEvents: RankedInputEvent[] = []
  ) => {
    if (!ride) return;
    const { stations } = ride;
    const fullLine = ride.kind === "line" &&
      stats.stationsCompleted === stations.length && isFullLineRun(ride.line, stations);
    setRecord(recordPlayResult({
      ...stats,
      city,
      mode: gameMode,
      practice: ride.kind === "line" ? undefined : ride.kind,
      lineId,
      totalStations: stations.length,
      timestamp: Date.now(),
    }, stations.slice(0, stats.stationsCompleted).map(s => s.name), fullLine));

    if (rankedRun) {
      setPendingRankedEvents(rankedEvents);
    }
  };

  const submitRankedResult = async () => {
    if (
      !rankedRun ||
      pendingRankedEvents === null ||
      rankedSubmission.status === "submitting" ||
      rankedSubmission.status === "accepted"
    ) {
      return;
    }

    setRankedSubmission({ status: "submitting" });
    try {
      rankedIdempotencyKeyRef.current ??= crypto.randomUUID();
      const result = await finishRankedRun(
        rankedRun.runId,
        pendingRankedEvents,
        rankedIdempotencyKeyRef.current,
        {
          arena: selectedArena,
          botName: selectedArena === "ai" ? botName.trim() || undefined : undefined,
          powSolution:
            selectedArena === "ai" && rankedRun.powChallenge
              ? await solvePow(rankedRun.powChallenge)
              : undefined,
        }
      );
      setRankedSubmission({ status: "accepted", result });
      const leaderboardQuery = new URLSearchParams({
        arena: leaderboardArena(selectedArena, {
          status: "accepted",
          result,
        }),
        mode: rankedRun.mode,
        method:
          rankedInputMethod ??
          normalizeInputMethodForCity(city, getSettings().inputMethod),
        period: "week",
      });
      if (rankedRun.mode === "loop") {
        leaderboardQuery.set("lineId", lineId);
      }
      router.push(`/leaderboard/${city}?${leaderboardQuery}`);
    } catch (error) {
      const message =
        error instanceof LeaderboardApiError
          ? error.message
          : "成绩上传失败，本地成绩已经保留";
      setRankedSubmission({ status: "error", message });
    }
  };

  const handlePublishRanked = () => {
    if (!rankedRun || pendingRankedEvents === null) return;

    if (hasGeneratedGuestName(rankedRun.player)) {
      setNicknameDraft("");
      setNicknameError("");
      setIsNicknameDialogOpen(true);
      return;
    }

    void submitRankedResult();
  };

  const handleNicknameSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nickname = nicknameDraft.trim();
    if (nickname.length < 2 || nickname.length > 12) {
      setNicknameError("昵称需为 2–12 个字符");
      return;
    }

    setNicknameError("");
    startSavingNickname(async () => {
      try {
        const updated = await updateLeaderboardNickname(nickname);
        setRankedRun((current) =>
          current ? { ...current, player: updated.player } : current
        );
        setIsNicknameDialogOpen(false);
        await submitRankedResult();
      } catch (error) {
        setNicknameError(
          error instanceof LeaderboardApiError
            ? error.message
            : "昵称保存失败，请稍后再试"
        );
      }
    });
  };

  if (ride) {
    const drillKey = ride.kind === "drill" ? `drill-${ride.sequence}` : undefined;
    const line = ride.kind === "line" ? ride.line : undefined;
    return (
      <div className="h-full">
        <TypingGame
          key={drillKey ?? rankedRun?.runId ?? ride.kind}
          stations={ride.stations}
          lineColor={line?.color ?? "#207253"}
          lineName={line?.name ?? (drillKey ? "专项加练" : "自定义行程")}
          lineId={line?.id}
          legs={ride.kind === "transfer" ? ride.legs : undefined}
          personalRecord={record}
          onDrill={startDrill}
          autoStartKey={drillKey}
          onRetry={drillKey ? () => startDrill(ride.stations) : undefined}
          cityPinyin={city}
          mapScene={gameMapScene}
          onComplete={handleComplete}
          onExit={() => router.push("/")}
          timeLimit={line && gameMode === "loop" ? 60 : undefined}
          rankedRunId={rankedRun?.runId}
          rankedMode={rankedRun?.mode}
          rankedSubmission={rankedSubmission}
          selectedArena={selectedArena}
          botName={botName}
          onArenaChange={setSelectedArena}
          onBotNameChange={setBotName}
          onPublishRanked={
            rankedRun && pendingRankedEvents !== null
              ? handlePublishRanked
              : undefined
          }
          onRankedRetry={() => {
            setRide(null);
            setRankedRun(null);
            setRankedInputMethod(null);
            setPendingRankedEvents(null);
            setRankedSubmission({ status: "idle" });
            setSelectedArena("human");
            setBotName("");
            setIsNicknameDialogOpen(false);
            rankedIdempotencyKeyRef.current = null;
          }}
        />
        {isNicknameDialogOpen && rankedRun ? (
          <NicknameDialog
            tag={rankedRun.player.tag}
            nickname={nicknameDraft}
            error={nicknameError}
            isSaving={isSavingNickname}
            onNicknameChange={setNicknameDraft}
            onCancel={() => setIsNicknameDialogOpen(false)}
            onSubmit={handleNicknameSubmit}
          />
        ) : null}
      </div>
    );
  }

  // Setup screens per mode
  return (
    <ModeSetup
      cityData={cityData}
      mode={gameMode}
      onStart={startGame}
      onPlan={(route) => {
        setRecord(null);
        setRide({ kind: "transfer", ...route });
      }}
      onBack={() => router.push("/")}
      onCityChange={(nextCity) => {
        if (nextCity === city) return;
        const settings = getSettings();
        const inputMethod = preferredInputMethodForCitySelection(
          nextCity,
          settings.inputMethod
        );
        if (inputMethod !== settings.inputMethod) {
          saveSettings({ ...settings, inputMethod });
        }
        setSelectedCity(nextCity);
        router.push(`/play/${nextCity}?mode=${gameMode}`);
      }}
      startingLineId={startingLineId}
      inputMethod={setupInput.method}
      shuangpinScheme={setupInput.scheme}
    />
  );
}

export default function PlayPage({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city } = use(params);
  return (
    <Suspense
      fallback={
        <div className="h-full flex items-center justify-center text-[var(--text-muted)]">
          加载中…
        </div>
      }
    >
      <PlayPageInner city={city} />
    </Suspense>
  );
}

function RouteCityPicker({
  city,
  onCityChange,
}: {
  city: string;
  onCityChange: (city: string) => void;
}) {
  return (
    <label className="route-city-picker">
      <span>城市</span>
      <select
        value={city}
        onChange={(event) => onCityChange(event.target.value)}
        aria-label="选择城市"
      >
        {CITY_ORDER.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function LineProgress({ stats }: { stats?: PracticeStats }) {
  if (!stats) return null;
  return (
    <div className="line-progress">
      <b>PB {stats.bestWpm} 字/分</b>
      <span>{stats.bestAccuracy}% · {stats.completions} 次 · {stats.stations} 站</span>
    </div>
  );
}

function ModeSetup({
  cityData,
  mode,
  onStart,
  onPlan,
  onBack,
  onCityChange,
  startingLineId,
  inputMethod,
  shuangpinScheme,
}: {
  cityData: CityData;
  mode: GameMode;
  onStart: (stations: Station[], line: MetroLine) => void;
  onPlan: (route: TransferRoute) => void;
  onBack: () => void;
  onCityChange: (city: string) => void;
  startingLineId: string | null;
  inputMethod: InputMethod;
  shuangpinScheme: ShuangpinScheme;
}) {
  const [profile, setProfile] = useState<UnlockedData | null>(null);
  useEffect(() => {
    const refresh = () => setProfile(getUnlockedData());
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const modeTitles: Record<GameMode, string> = {
    adventure: "自由模式",
    loop: "限时挑战",
    random: "随机模式",
    section: "区间指定",
    fullline: "一线贯通",
  };

  const modeDescs: Record<GameMode, string> = {
    adventure: "选择一条线路和方向，逐站打字，解锁新站点",
    loop: "60秒内尽可能多地打完站点",
    random: "从已解锁站点中随机选择区间",
    section: "选择起点和终点，自定义练习区间",
    fullline: "选择一条线路，从始发站打到终点站",
  };

  if (mode === "adventure") {
    return (
      <AdventureSetup
        cityData={cityData}
        onStart={onStart}
        onPlan={onPlan}
        profile={profile}
        onClear={() => setProfile(getUnlockedData())}
        onBack={onBack}
        onCityChange={onCityChange}
        inputMethod={inputMethod}
        shuangpinScheme={shuangpinScheme}
      />
    );
  }

  if (mode === "loop") {
    return (
      <div className="mode-setup-page route-setup-page">
        <section className="route-setup-shell animate-fade-in">
          <header className="route-setup-topbar">
            <button type="button" className="auth-btn" onClick={onBack}>
              ← 返回首页
            </button>
            <strong>{modeTitles[mode]}</strong>
            <RouteCityPicker
              city={cityData.cityPinyin}
              onCityChange={onCityChange}
            />
          </header>

          <div className="route-setup-content">
            <div className="route-setup-intro">
              <h2>选择城市与线路</h2>
              <p>
                {cityData.city}共 {cityData.lines.length} 条可玩线路，
                {modeDescs[mode]}
              </p>
            </div>

            <div className="route-line-grid">
            {cityData.lines.map((l) => (
              <button
                key={l.id}
                type="button"
                disabled={startingLineId != null}
                onClick={() => {
                  const stations = [...l.stations];
                  void onStart(stations, l);
                }}
                className="mode-line-btn route-line-card"
                style={
                  {
                    ["--line-color" as string]: l.color,
                  } as CSSProperties
                }
              >
                <span
                  className="line-badge flex-shrink-0"
                  style={lineStyle(l.color)}
                >
                  {l.shortName ?? l.id}
                </span>
                <div className="flex-1">
                  <div className="font-bold text-[var(--fg)]">
                    {l.name}
                    {profile?.unlockedLines.includes(clearedLineKey(cityData.cityPinyin, l.id)) &&
                      <span className="adventure-line-star" aria-label="已打卡">✦</span>}
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {startingLineId === l.id
                      ? "正在连接排位…"
                      : `${l.stations.length} 站 · ${l.stations[0]?.name} → ${l.stations[l.stations.length - 1]?.name}`}
                  </div>
                  <LineProgress stats={profile?.lines[clearedLineKey(cityData.cityPinyin, l.id)]} />
                </div>
                <svg viewBox="0 0 24 24" className="w-5 h-5 text-[var(--muted)]" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            ))}
            </div>
          </div>
        </section>
      </div>
    );
  }

  // 未开放模式：直接回首页
  return (
    <div className="mode-setup-page flex flex-col items-center justify-center">
      <div className="mode-setup-card text-center">
        <h2 className="font-display" style={{ fontWeight: 900, fontSize: 22 }}>
          模式开发中
        </h2>
        <p className="desc">当前仅开放冒险模式与环线挑战</p>
        <button type="button" className="mode-setup-back" onClick={onBack}>
          ← 返回首页
        </button>
      </div>
    </div>
  );
}

function AdventureRankHint({
  stations,
  inputMethod,
  shuangpinScheme,
}: {
  stations: Station[];
  inputMethod: InputMethod;
  shuangpinScheme: ShuangpinScheme;
}) {
  const targetUnits = countAdventureTargetUnits(
    stations,
    inputMethod,
    shuangpinScheme
  );
  const minimum = ADVENTURE_MIN_TARGET_UNITS[inputMethod];
  const isRanked = adventureRouteIsRanked(targetUnits, inputMethod);

  return (
    <span
      style={{
        display: "block",
        marginTop: 5,
        fontSize: 11,
        fontWeight: 700,
        color: isRanked ? "var(--practice-accent)" : "var(--text-muted)",
      }}
    >
      {isRanked
        ? `可发冒险榜 · ${targetUnits} 个目标输入`
        : `仅练习 · 还差 ${minimum - targetUnits} 个目标输入`}
    </span>
  );
}

function AdventureSetup({
  cityData,
  profile,
  onClear,
  onStart,
  onPlan,
  onBack,
  onCityChange,
  inputMethod,
  shuangpinScheme,
}: {
  profile: UnlockedData | null;
  onClear: () => void;
  cityData: CityData;
  onStart: (stations: Station[], line: MetroLine) => void;
  onPlan: (route: TransferRoute) => void;
  onBack: () => void;
  onCityChange: (city: string) => void;
  inputMethod: InputMethod;
  shuangpinScheme: ShuangpinScheme;
}) {
  type Tab = "search" | "line" | "transfer";

  const [tab, setTab] = useState<Tab>("line");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Station | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [clearFailed, setClearFailed] = useState(false);

  useEffect(() => {
    setTab("line");
    setQuery("");
    setPicked(null);
    setSelectedLineId(null);
  }, [cityData.cityPinyin]);

  const clearedSet = useMemo(
    () => new Set(profile?.unlockedLines),
    [profile]
  );
  const clearedCount = cityData.lines.filter((line) =>
    clearedSet.has(clearedLineKey(cityData.cityPinyin, line.id))
  ).length;
  const totalLines = cityData.lines.length;
  const cityStats = profile?.cities[cityData.cityPinyin];
  const clearProfile = () => {
    if (!window.confirm("清空所有城市的本地成绩、打卡和解锁记录？此操作无法撤销。")) return;
    const cleared = clearPracticeRecords();
    setClearFailed(!cleared);
    if (cleared) onClear();
  };

  const busiestTransfer = cityData.transfers.length > 0
    ? cityData.transfers.reduce((best, transfer) =>
        transfer.lines.length > best.lines.length ? transfer : best
      )
    : null;
  const searchExample = busiestTransfer?.station ?? cityData.lines[0]?.stations[0]?.name;

  const selectedLine = selectedLineId
    ? cityData.lines.find((l) => l.id === selectedLineId) ?? null
    : null;

  const searchHits = query.trim()
    ? searchStations(cityData.cityPinyin, query.trim(), 30)
    : [];

  // 搜索结果按站名去重
  const uniqueHits = (() => {
    const seen = new Set<string>();
    const out: { station: Station; lines: string[] }[] = [];
    for (const h of searchHits) {
      if (seen.has(h.station.name)) {
        const row = out.find((r) => r.station.name === h.station.name);
        if (row && !row.lines.includes(h.lineName)) row.lines.push(h.lineName);
        continue;
      }
      seen.add(h.station.name);
      out.push({ station: h.station, lines: [h.lineName] });
    }
    return out;
  })();

  // 选中站后：该站所属线路 + 方向
  const stationLineOptions = picked
    ? (cityData.lines
        .map((line) => {
          const idx = line.stations.findIndex((s) => s.name === picked.name);
          if (idx < 0) return null;
          return { line, idx };
        })
        .filter(Boolean) as { line: (typeof cityData.lines)[0]; idx: number }[])
    : [];

  const goBack = () => {
    if (picked) {
      setPicked(null);
      return;
    }
    if (selectedLineId) {
      setSelectedLineId(null);
      return;
    }
    onBack();
  };

  const backLabel = picked
    ? "← 重选站点"
    : selectedLineId
      ? "← 重选线路"
      : "← 返回首页";

  return (
    <div className="mode-setup-page route-setup-page">
      <section className="route-setup-shell animate-fade-in">
        {/* 顶栏 */}
        <header className="route-setup-topbar">
          <button
            type="button"
            onClick={goBack}
            className="auth-btn"
          >
            {backLabel}
          </button>
          <strong>自由模式</strong>
          <RouteCityPicker
            city={cityData.cityPinyin}
            onCityChange={onCityChange}
          />
        </header>

        {/* —— 选中站：选线路方向 —— */}
        {picked ? (
          <div style={{ padding: 16, overflowY: "auto" }}>
            <h2
              className="font-display"
              style={{
                margin: "0 0 4px",
                fontSize: 22,
                fontWeight: 900,
                textAlign: "center",
              }}
            >
              {picked.name}
            </h2>
            <p
              style={{
                margin: "0 0 16px",
                textAlign: "center",
                fontSize: 12,
                color: "var(--text-muted)",
              }}
            >
              {getStationReading(picked, inputMethod, shuangpinScheme)} ·
              选择线路与方向
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {stationLineOptions.map(({ line, idx }) => {
                const prev = line.stations[idx - 1];
                const next = line.stations[idx + 1];
                return (
                  <div
                    key={line.id}
                    style={{
                      border: "1px solid var(--surface-border)",
                      borderRadius: 14,
                      padding: 12,
                      background: "var(--surface-soft)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 10,
                      }}
                    >
                      <span className="line-badge" style={lineStyle(line.color)}>
                        {line.shortName ?? line.id}
                      </span>
                      <span style={{ fontWeight: 800, fontSize: 14 }}>{line.name}</span>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {idx < line.stations.length - 1 && (
                        <button
                          type="button"
                          onClick={() => onStart(line.stations.slice(idx), line)}
                          style={{
                            flex: 1,
                            minWidth: 140,
                            padding: "10px 12px",
                            borderRadius: 12,
                            border: "none",
                            cursor: "pointer",
                            fontWeight: 800,
                            fontSize: 13,
                            ...lineStyle(line.color),
                          }}
                        >
                          往 {line.stations[line.stations.length - 1].name}
                          {next ? `（经 ${next.name}）` : ""} →
                          <AdventureRankHint
                            stations={line.stations.slice(idx)}
                            inputMethod={inputMethod}
                            shuangpinScheme={shuangpinScheme}
                          />
                        </button>
                      )}
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() => onStart(line.stations.slice(0, idx + 1).reverse(), line)}
                          style={{
                            flex: 1,
                            minWidth: 140,
                            padding: "10px 12px",
                            borderRadius: 12,
                            border: `1px solid ${line.color}`,
                            cursor: "pointer",
                            color: "var(--text)",
                            fontWeight: 800,
                            fontSize: 13,
                            background: "var(--surface)",
                          }}
                        >
                          ← 往 {line.stations[0].name}
                          {prev ? `（经 ${prev.name}）` : ""}
                          <AdventureRankHint
                            stations={line.stations.slice(0, idx + 1).reverse()}
                            inputMethod={inputMethod}
                            shuangpinScheme={shuangpinScheme}
                          />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : selectedLine ? (
          /* —— 选中线路：默认始发 / 终点两个方向 —— */
          <div style={{ padding: 16, overflowY: "auto" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                marginBottom: 8,
                flexWrap: "wrap",
              }}
            >
              <span className="line-badge" style={lineStyle(selectedLine.color)}>
                {selectedLine.shortName ?? selectedLine.id}
              </span>
              <h2
                className="font-display"
                style={{ margin: 0, fontSize: 22, fontWeight: 900 }}
              >
                {selectedLine.name}
              </h2>
            </div>
            <p
              style={{
                margin: "0 0 16px",
                textAlign: "center",
                fontSize: 12.5,
                color: "var(--text-muted)",
                lineHeight: 1.6,
              }}
            >
              共 {selectedLine.stations.length} 站 · 从始发站或终点站出发
              {clearedSet.has(clearedLineKey(cityData.cityPinyin, selectedLine.id)) ? (
                <>
                  {" · "}
                  <span className="adventure-line-star-inline" aria-label="已点亮">
                    ✦
                  </span>
                </>
              ) : null}
            </p>

            {(() => {
              const first = selectedLine.stations[0];
              const last = selectedLine.stations[selectedLine.stations.length - 1];
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => onStart([...selectedLine.stations], selectedLine)}
                    className="mode-line-btn"
                    style={{ marginBottom: 0, padding: "14px 16px" }}
                  >
                    <div style={{ flex: 1, textAlign: "left" }}>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 700 }}>
                        始发站出发
                      </div>
                      <div style={{ fontWeight: 900, fontSize: 16, marginTop: 4 }}>
                        {first.name}
                        <span style={{ color: selectedLine.color, margin: "0 8px" }}>→</span>
                        {last.name}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                        {getStationReading(first, inputMethod, shuangpinScheme)} →{" "}
                        {getStationReading(last, inputMethod, shuangpinScheme)}
                      </div>
                      <AdventureRankHint
                        stations={selectedLine.stations}
                        inputMethod={inputMethod}
                        shuangpinScheme={shuangpinScheme}
                      />
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onStart([...selectedLine.stations].reverse(), selectedLine)}
                    className="mode-line-btn"
                    style={{ marginBottom: 0, padding: "14px 16px" }}
                  >
                    <div style={{ flex: 1, textAlign: "left" }}>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 700 }}>
                        终点站出发
                      </div>
                      <div style={{ fontWeight: 900, fontSize: 16, marginTop: 4 }}>
                        {last.name}
                        <span style={{ color: selectedLine.color, margin: "0 8px" }}>→</span>
                        {first.name}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                        {getStationReading(last, inputMethod, shuangpinScheme)} →{" "}
                        {getStationReading(first, inputMethod, shuangpinScheme)}
                      </div>
                      <AdventureRankHint
                        stations={[...selectedLine.stations].reverse()}
                        inputMethod={inputMethod}
                        shuangpinScheme={shuangpinScheme}
                      />
                    </div>
                  </button>
                </div>
              );
            })()}
          </div>
        ) : (
          /* —— 入口：搜索 or 选线路 —— */
          <div className="route-setup-content">
            <h2
              className="font-display"
              style={{
                margin: "0 0 6px",
                fontSize: 22,
                fontWeight: 900,
                textAlign: "center",
              }}
            >
              从哪出发？
            </h2>
            <div className="adventure-source-tabs" role="group" aria-label="选择出发方式">
              {(["line", "search", "transfer"] as const).map(source => (
                <button
                  key={source}
                  type="button"
                  className={`adventure-source-tab ${tab === source ? "active" : ""}`}
                  aria-pressed={tab === source}
                  onClick={() => setTab(source)}
                >
                  {{ line: "选线路", search: "搜索站", transfer: "跨线换乘" }[source]}
                </button>
              ))}
            </div>

            {tab === "line" && (
              <div className="practice-profile">
                <div>
                  <strong>{cityData.city} · 已打卡 {clearedCount} / {totalLines} 条线路</strong>
                  {cityStats ? (
                    <p>完成 {cityStats.completions} 次 · 累计 {cityStats.stations} 站 · 最快 {cityStats.bestWpm} 字/分 · 最高准确率 {cityStats.bestAccuracy}%</p>
                  ) : <p>打完整条线路，点亮首页地图</p>}
                </div>
                {profile && (profile.playHistory.length > 0 || profile.unlockedLines.length > 0) && (
                  <button type="button" onClick={clearProfile}>清空本地记录</button>
                )}
                {clearFailed && <p role="alert">浏览器未能清空记录，请检查存储权限。</p>}
              </div>
            )}
            {tab === "transfer" ? (
              <TransferPlanner key={cityData.cityPinyin} city={cityData} onPlan={onPlan} />
            ) : tab === "line" ? (
              <div className="route-line-grid adventure-route-grid">
                {cityData.lines.map((line) => {
                  const first = line.stations[0];
                  const last = line.stations[line.stations.length - 1];
                  const key = clearedLineKey(cityData.cityPinyin, line.id);
                  const lit = clearedSet.has(key);
                  return (
                    <button
                      key={line.id}
                      type="button"
                      onClick={() => setSelectedLineId(line.id)}
                      className={`mode-line-btn route-line-card adventure-line-card${lit ? " is-cleared" : ""}`}
                      style={
                        {
                          marginBottom: 0,
                          flexDirection: "column",
                          alignItems: "stretch",
                          gap: 6,
                          padding: "12px",
                          ["--line-color" as string]: line.color,
                        } as CSSProperties
                      }
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <span
                          className="line-badge"
                          style={{
                            ...lineStyle(line.color),
                            minWidth: 28,
                          }}
                        >
                          {line.shortName ?? line.id}
                        </span>
                        <span style={{ fontWeight: 900, fontSize: 14, flex: 1 }}>
                          {line.name}
                        </span>
                        {lit ? (
                          <span
                            className="adventure-line-star"
                            title="已点亮"
                            aria-label="已点亮"
                          >
                            ✦
                          </span>
                        ) : null}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "var(--text-muted)",
                          fontWeight: 600,
                          textAlign: "left",
                          lineHeight: 1.4,
                        }}
                      >
                        {first?.name} ↔ {last?.name}
                        <br />
                        {line.stations.length} 站
                      </div>
                      <LineProgress stats={profile?.lines[key]} />
                    </button>
                  );
                })}
              </div>
            ) : (
              <>
                <input
                  autoFocus
                  aria-label="搜索出发站"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") onBack();
                  }}
                  placeholder={`搜索${cityData.city}站名 / 拼音${searchExample ? `，如 ${searchExample}` : ""}`}
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    padding: "12px 14px",
                    borderRadius: 12,
                    border: "1px solid var(--surface-border)",
                    background: "var(--surface-soft)",
                    color: "var(--text)",
                    fontSize: 16,
                    fontWeight: 600,
                    marginBottom: 12,
                    flexShrink: 0,
                  }}
                />

                <div
                  style={{
                    maxHeight: "min(48vh, 420px)",
                    overflowY: "auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    flex: 1,
                    minHeight: 0,
                  }}
                >
                  {!query.trim() && (
                    <p
                      style={{
                        textAlign: "center",
                        color: "var(--text-muted)",
                        fontSize: 13,
                        padding: "28px 12px",
                        margin: 0,
                      }}
                    >
                      输入{cityData.city}站名或拼音开始搜索
                      <br />
                      <span style={{ fontSize: 12, opacity: 0.85 }}>
                        也可切换到「选线路」从始发/终点站出发
                      </span>
                    </p>
                  )}

                  {query.trim() &&
                    uniqueHits.map(({ station: s, lines }) => (
                      <button
                        key={s.name}
                        type="button"
                        onClick={() =>
                          setPicked(s)
                        }
                        className="mode-line-btn"
                        style={{ marginBottom: 0 }}
                      >
                        <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                          <div style={{ fontWeight: 800 }}>{s.name}</div>
                          <div
                            style={{
                              fontSize: 11,
                              color: "var(--text-muted)",
                              marginTop: 2,
                            }}
                          >
                            {getStationReading(s, inputMethod, shuangpinScheme)}
                            {lines.length > 0 ? ` · ${lines.slice(0, 3).join(" / ")}` : ""}
                          </div>
                        </div>
                        <span style={{ color: "var(--text-muted)", fontSize: 12 }}>
                          选择
                        </span>
                      </button>
                    ))}

                  {query.trim() && uniqueHits.length === 0 && (
                    <p
                      style={{
                        textAlign: "center",
                        color: "var(--text-muted)",
                        fontSize: 13,
                        padding: 24,
                        margin: 0,
                      }}
                    >
                      没有匹配「{query}」的车站
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
