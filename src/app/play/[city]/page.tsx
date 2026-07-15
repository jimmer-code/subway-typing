"use client";

import { useState, use, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getCityData, searchStations } from "@/lib/metro-data";
import {
  unlockStation,
  recordPlayResult,
  clearLine,
} from "@/lib/storage";
import TypingGame from "@/components/TypingGame";
import type { Station, GameMode, CityData, MetroLine } from "@/lib/types";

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

function PlayPageInner({ city }: { city: string }) {
  const searchParams = useSearchParams();
  const mode = (searchParams.get("mode") as GameMode) || "adventure";
  const router = useRouter();

  const [gameState, setGameState] = useState<
    "setup" | "playing" | "selecting"
  >("setup");
  const [stations, setStations] = useState<Station[]>([]);
  const [lineColor, setLineColor] = useState<string>("#00ab39");
  const [lineName, setLineName] = useState<string>("");
  const [lineId, setLineId] = useState<string>("");

  const cityData = getCityData(city);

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

  // Setup based on mode
  const startGame = (selectedStations: Station[], color: string, name: string, id: string = "") => {
    if (selectedStations.length === 0) return;
    setStations(selectedStations);
    setLineColor(color);
    setLineName(name);
    setLineId(id);
    setGameState("playing");
  };

  const handleComplete = (stats: {
    wpm: number;
    accuracy: number;
    score: number;
    stationsCompleted: number;
  }) => {
    const id = lineId || lineName;
    recordPlayResult({
      mode: gameMode,
      lineId: id,
      stationsCompleted: stats.stationsCompleted,
      totalStations: stations.length,
      wpm: stats.wpm,
      accuracy: stats.accuracy,
      score: stats.score,
      timestamp: Date.now(),
    });

    // 冒险：解锁经过的站
    if (gameMode === "adventure") {
      stations.slice(0, stats.stationsCompleted).forEach((s) => {
        unlockStation(s.name, id);
      });
    }

    // 打完整条线（环线挑战选线即整线；冒险若贯通全线）→ 首页地图官方色点亮
    const line = cityData.lines.find((l) => l.id === lineId);
    const finishedAll =
      stats.stationsCompleted >= stations.length && stations.length > 0;
    if (finishedAll && lineId && isFullLineRun(line, stations)) {
      clearLine(city, lineId);
    }
  };

  if (gameState === "playing" && stations.length > 0) {
    return (
      <div className="h-full">
        <TypingGame
          stations={stations}
          lineColor={lineColor}
          lineName={lineName}
          lineId={lineId}
          cityPinyin={city}
          onComplete={handleComplete}
          onExit={() => router.push("/")}
          timeLimit={gameMode === "loop" ? 60 : undefined}
        />
      </div>
    );
  }

  // Setup screens per mode
  return (
    <ModeSetup
      cityData={cityData}
      mode={gameMode}
      onStart={startGame}
      onBack={() => router.push("/")}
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

function ModeSetup({
  cityData,
  mode,
  onStart,
  onBack,
}: {
  cityData: CityData;
  mode: GameMode;
  onStart: (stations: Station[], color: string, name: string, lineId?: string) => void;
  onBack: () => void;
}) {
  const modeTitles: Record<GameMode, string> = {
    adventure: "冒险模式",
    loop: "环线挑战",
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

  // 目前只开放：冒险 + 环线
  if (mode === "adventure") {
    return (
      <AdventureSetup
        cityData={cityData}
        onStart={onStart}
        onBack={onBack}
      />
    );
  }

  if (mode === "loop") {
    return (
      <div className="mode-setup-page flex flex-col items-center justify-center">
        <div className="mode-setup-card">
          <h2 className="text-2xl font-bold mb-2 text-center">{modeTitles[mode]}</h2>
          <p className="text-sm text-[var(--muted)] text-center mb-6">{modeDescs[mode]}</p>

          <div className="space-y-2">
            <p className="text-sm font-bold text-[var(--fg)] mb-2">选择线路</p>
            {cityData.lines.map((l) => (
              <button
                key={l.id}
                onClick={() => {
                  const stations = [...l.stations];
                  onStart(stations, l.color, l.name, l.id);
                }}
                className="mode-line-btn"
              >
                <span
                  className="line-badge flex-shrink-0"
                  style={{ background: l.color }}
                >
                  {l.id}
                </span>
                <div className="flex-1">
                  <div className="font-bold text-[var(--fg)]">{l.name}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {l.stations.length} 站 · {l.stations[0]?.name} → {l.stations[l.stations.length - 1]?.name}
                  </div>
                </div>
                <svg viewBox="0 0 24 24" className="w-5 h-5 text-[var(--muted)]" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            ))}
          </div>

          <button
            onClick={onBack}
            className="mt-6 w-full py-3 rounded-xl glass-panel border border-[var(--border-color)] text-[var(--muted)] hover:text-[var(--fg)] transition-colors"
          >
            ← 返回首页
          </button>
        </div>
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

function AdventureSetup({
  cityData,
  onStart,
  onBack,
}: {
  cityData: CityData;
  onStart: (stations: Station[], color: string, name: string, lineId?: string) => void;
  onBack: () => void;
}) {
  type Tab = "search" | "line";
  type PickedStation = {
    name: string;
    pinyin: string;
    fullPinyin: string;
    x?: number;
    y?: number;
  };

  const [tab, setTab] = useState<Tab>("line");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<PickedStation | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);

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
      : "← 返回（ESC）";

  return (
    <div
      className="mode-setup-page"
      style={{
        position: "fixed",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        background: "var(--scene-bg)",
      }}
    >
      <div
        className="animate-fade-in"
        style={{
          width: "min(520px, 100%)",
          borderRadius: 20,
          border: "1px solid var(--surface-border)",
          background: "var(--surface)",
          boxShadow: "0 24px 64px rgba(7,17,31,0.18)",
          overflow: "hidden",
          maxHeight: "min(90dvh, 720px)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* 顶栏 */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 16px",
            borderBottom: "1px solid var(--surface-border)",
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            onClick={goBack}
            className="auth-btn"
            style={{ padding: "6px 12px" }}
          >
            {backLabel}
          </button>
          <span
            className="font-display"
            style={{ fontWeight: 900, fontSize: 14, color: "var(--text)" }}
          >
            冒险模式
          </span>
          <span style={{ width: 88 }} />
        </div>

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
              {picked.fullPinyin} · 选择线路与方向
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
                      <span className="line-badge" style={{ background: line.color }}>
                        {line.id}
                      </span>
                      <span style={{ fontWeight: 800, fontSize: 14 }}>{line.name}</span>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {idx < line.stations.length - 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            onStart(
                              line.stations.slice(idx),
                              line.color,
                              line.name,
                              line.id
                            );
                          }}
                          style={{
                            flex: 1,
                            minWidth: 140,
                            padding: "10px 12px",
                            borderRadius: 12,
                            border: "none",
                            cursor: "pointer",
                            color: "#fff",
                            fontWeight: 800,
                            fontSize: 13,
                            background: line.color,
                          }}
                        >
                          往 {line.stations[line.stations.length - 1].name}
                          {next ? `（经 ${next.name}）` : ""} →
                        </button>
                      )}
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            onStart(
                              line.stations.slice(0, idx + 1).reverse(),
                              line.color,
                              line.name,
                              line.id
                            );
                          }}
                          style={{
                            flex: 1,
                            minWidth: 140,
                            padding: "10px 12px",
                            borderRadius: 12,
                            border: `1px solid ${line.color}`,
                            cursor: "pointer",
                            color: line.color,
                            fontWeight: 800,
                            fontSize: 13,
                            background: "var(--surface)",
                          }}
                        >
                          ← 往 {line.stations[0].name}
                          {prev ? `（经 ${prev.name}）` : ""}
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
              }}
            >
              <span className="line-badge" style={{ background: selectedLine.color }}>
                {selectedLine.id}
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
            </p>

            {(() => {
              const first = selectedLine.stations[0];
              const last = selectedLine.stations[selectedLine.stations.length - 1];
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <button
                    type="button"
                    onClick={() =>
                      onStart(
                        [...selectedLine.stations],
                        selectedLine.color,
                        selectedLine.name,
                        selectedLine.id
                      )
                    }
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
                        {first.fullPinyin} → {last.fullPinyin}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onStart(
                        [...selectedLine.stations].reverse(),
                        selectedLine.color,
                        selectedLine.name,
                        selectedLine.id
                      )
                    }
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
                        {last.fullPinyin} → {first.fullPinyin}
                      </div>
                    </div>
                  </button>
                </div>
              );
            })()}
          </div>
        ) : (
          /* —— 入口：搜索 or 选线路 —— */
          <div
            style={{
              padding: 16,
              overflowY: "auto",
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
            }}
          >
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
            <p
              style={{
                margin: "0 0 14px",
                textAlign: "center",
                fontSize: 12.5,
                color: "var(--text-muted)",
                lineHeight: 1.6,
              }}
            >
              选线路从始发/终点站开打，或搜索任意站点
            </p>

            {/* Tab */}
            <div
              className="im-toggle"
              style={{
                alignSelf: "center",
                marginBottom: 14,
                width: "fit-content",
              }}
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                className={`im-opt ${tab === "line" ? "on" : ""}`}
                onClick={() => {
                  setTab("line");
                  setQuery("");
                }}
              >
                选线路
              </button>
              <button
                type="button"
                role="tab"
                className={`im-opt ${tab === "search" ? "on" : ""}`}
                onClick={() => setTab("search")}
              >
                搜索站
              </button>
            </div>

            {tab === "line" ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                  overflowY: "auto",
                  minHeight: 0,
                  flex: 1,
                  alignContent: "start",
                }}
              >
                {cityData.lines.map((line) => {
                  const first = line.stations[0];
                  const last = line.stations[line.stations.length - 1];
                  return (
                    <button
                      key={line.id}
                      type="button"
                      onClick={() => setSelectedLineId(line.id)}
                      className="mode-line-btn"
                      style={{
                        marginBottom: 0,
                        flexDirection: "column",
                        alignItems: "stretch",
                        gap: 6,
                        padding: "12px",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span
                          className="line-badge"
                          style={{ background: line.color, minWidth: 28 }}
                        >
                          {line.id}
                        </span>
                        <span style={{ fontWeight: 900, fontSize: 14 }}>{line.name}</span>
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
                    </button>
                  );
                })}
              </div>
            ) : (
              <>
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") onBack();
                  }}
                  placeholder="搜索站名 / 拼音，如 车公庙"
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    padding: "12px 14px",
                    borderRadius: 12,
                    border: "1px solid var(--surface-border)",
                    background: "var(--surface-soft)",
                    color: "var(--text)",
                    fontSize: 14,
                    fontWeight: 600,
                    outline: "none",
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
                      输入站名或拼音开始搜索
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
                          setPicked({
                            name: s.name,
                            pinyin: s.pinyin,
                            fullPinyin: s.fullPinyin,
                            x: s.x,
                            y: s.y,
                          })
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
                            {s.fullPinyin}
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
      </div>
    </div>
  );
}


function SectionSetup({
  cityData,
  onStart,
  onBack,
}: {
  cityData: CityData;
  onStart: (stations: Station[], color: string, name: string, lineId?: string) => void;
  onBack: () => void;
}) {
  const [fromQuery, setFromQuery] = useState("");
  const [toQuery, setToQuery] = useState("");
  const [fromResult, setFromResult] = useState<{
    lineId: string;
    lineName: string;
    station: Station;
    index: number;
  } | null>(null);
  const [toResult, setToResult] = useState<{
    lineId: string;
    lineName: string;
    station: Station;
    index: number;
  } | null>(null);
  const [searchingFrom, setSearchingFrom] = useState(false);
  const [searchingTo, setSearchingTo] = useState(false);

  const fromResults = fromQuery
    ? searchStations(cityData.cityPinyin, fromQuery, 8)
    : [];
  const toResults = toQuery
    ? searchStations(cityData.cityPinyin, toQuery, 8)
    : [];

  const handleStart = () => {
    if (!fromResult || !toResult) return;
    if (fromResult.lineId !== toResult.lineId) {
      alert("请选择同一条线路上的两个站点");
      return;
    }
    const line = cityData.lines.find((l) => l.id === fromResult.lineId);
    if (!line) return;

    const fromIdx = Math.min(fromResult.index, toResult.index);
    const toIdx = Math.max(fromResult.index, toResult.index);
    const stations = line.stations.slice(fromIdx, toIdx + 1);

    onStart(stations, line.color, line.name, line.id);
  };

  return (
    <div className="mode-setup-page flex flex-col items-center justify-center">
      <div className="w-full max-w-md">
        <h2 className="text-2xl font-bold mb-2 text-center">区间指定</h2>
        <p className="text-sm text-[var(--muted)] text-center mb-6">
          选择同一条线路上的起点和终点
        </p>

        {/* From station */}
        <div className="mb-4">
          <label className="text-sm font-bold text-[var(--fg)] block mb-2">
            起点站
          </label>
          {fromResult ? (
            <div className="flex items-center justify-between p-3 rounded-xl glass-panel border border-[var(--accent)]">
              <div>
                <span className="font-bold">{fromResult.station.name}</span>
                <span className="text-xs text-[var(--muted)] ml-2">
                  {fromResult.lineName}
                </span>
              </div>
              <button
                onClick={() => {
                  setFromResult(null);
                  setFromQuery("");
                }}
                className="text-[var(--muted)] hover:text-[var(--error)]"
              >
                ✕
              </button>
            </div>
          ) : (
            <input
              type="text"
              value={fromQuery}
              onChange={(e) => setFromQuery(e.target.value)}
              onFocus={() => setSearchingFrom(true)}
              onBlur={() => setTimeout(() => setSearchingFrom(false), 200)}
              placeholder="输入站名或拼音搜索..."
              className="w-full p-3 rounded-xl glass-panel border border-[var(--border-color)] text-[var(--fg)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)]"
            />
          )}
          {searchingFrom && fromResults.length > 0 && (
            <div className="mt-1 space-y-1 max-h-48 overflow-y-auto">
              {fromResults.map((r, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setFromResult(r);
                    setFromQuery("");
                    setSearchingFrom(false);
                  }}
                  className="w-full text-left p-2 rounded-lg glass-panel border border-[var(--border-color)] hover:border-[var(--accent)] transition-colors"
                >
                  <span className="font-medium">{r.station.name}</span>
                  <span className="text-xs text-[var(--muted)] ml-2">
                    {r.lineName}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* To station */}
        <div className="mb-6">
          <label className="text-sm font-bold text-[var(--fg)] block mb-2">
            终点站
          </label>
          {toResult ? (
            <div className="flex items-center justify-between p-3 rounded-xl glass-panel border border-[var(--accent)]">
              <div>
                <span className="font-bold">{toResult.station.name}</span>
                <span className="text-xs text-[var(--muted)] ml-2">
                  {toResult.lineName}
                </span>
              </div>
              <button
                onClick={() => {
                  setToResult(null);
                  setToQuery("");
                }}
                className="text-[var(--muted)] hover:text-[var(--error)]"
              >
                ✕
              </button>
            </div>
          ) : (
            <input
              type="text"
              value={toQuery}
              onChange={(e) => setToQuery(e.target.value)}
              onFocus={() => setSearchingTo(true)}
              onBlur={() => setTimeout(() => setSearchingTo(false), 200)}
              placeholder="输入站名或拼音搜索..."
              className="w-full p-3 rounded-xl glass-panel border border-[var(--border-color)] text-[var(--fg)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--accent)]"
            />
          )}
          {searchingTo && toResults.length > 0 && (
            <div className="mt-1 space-y-1 max-h-48 overflow-y-auto">
              {toResults.map((r, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setToResult(r);
                    setToQuery("");
                    setSearchingTo(false);
                  }}
                  className="w-full text-left p-2 rounded-lg glass-panel border border-[var(--border-color)] hover:border-[var(--accent)] transition-colors"
                >
                  <span className="font-medium">{r.station.name}</span>
                  <span className="text-xs text-[var(--muted)] ml-2">
                    {r.lineName}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={handleStart}
          disabled={!fromResult || !toResult}
          className="w-full py-4 rounded-xl bg-[var(--accent)] text-white font-bold text-lg disabled:opacity-40 disabled:cursor-not-allowed hover:scale-105 transition-transform"
        >
          开始练习
        </button>

        <button
          onClick={onBack}
          className="mt-4 w-full py-3 rounded-xl glass-panel border border-[var(--border-color)] text-[var(--muted)] hover:text-[var(--fg)] transition-colors"
        >
          ← 返回首页
        </button>
      </div>
    </div>
  );
}
