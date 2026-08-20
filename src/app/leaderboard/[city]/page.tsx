"use client";

import Link from "next/link";
import {
  Suspense,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { CITY_ORDER, getCityData } from "@/lib/metro-data";
import {
  claimHuman,
  fetchLeaderboard,
  fetchLeaderboardMe,
  leaderboardUrl,
  LeaderboardApiError,
  updateLeaderboardNickname,
} from "@/lib/leaderboard";
import { schemeNames } from "@/lib/shuangpin";
import type {
  Arena,
  LeaderboardPeriod,
  RankedMode,
} from "@/lib/leaderboard-types";
import type { InputMethod, ShuangpinScheme } from "@/lib/types";
import {
  INPUT_METHOD_LABELS,
  INPUT_METHODS,
  inputMethodsForCity,
  normalizeInputMethodForCity,
  preferredInputMethodForCitySelection,
} from "@/lib/input-method";

const VALID_METHODS = new Set<InputMethod>(INPUT_METHODS);

function LeaderboardPageInner({ city }: { city: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isOverall = city === "all";
  const cityData = isOverall ? undefined : getCityData(city);
  const requestedLineId = searchParams.get("lineId") ?? "";
  const requestedArena = searchParams.get("arena") ?? "human";
  const requestedMode = searchParams.get("mode") ?? "adventure";
  const requestedMethod =
    searchParams.get("method") ??
    preferredInputMethodForCitySelection(city, "quanpin");
  const requestedPeriod = searchParams.get("period") ?? "week";
  const lineId =
    cityData?.lines.some((line) => line.id === requestedLineId)
      ? requestedLineId
      : cityData?.lines[0]?.id ?? "";
  const method = normalizeInputMethodForCity(
    city,
    VALID_METHODS.has(requestedMethod as InputMethod)
      ? (requestedMethod as InputMethod)
      : "quanpin"
  );
  const period: LeaderboardPeriod =
    requestedPeriod === "all" ? "all" : "week";
  const mode: RankedMode =
    requestedMode === "adventure" ? "adventure" : "loop";
  const arena: Arena =
    requestedArena === "ai" ? "ai" : "human";

  const boardUrl =
    isOverall || arena === "ai" || mode === "adventure" || lineId
      ? leaderboardUrl({
          arena,
          mode,
          city,
          lineId: !isOverall && mode === "loop" ? lineId : undefined,
          method,
          period,
          limit: 50,
        })
      : null;
  const { data, error, isLoading, mutate } = useSWR(
    boardUrl,
    fetchLeaderboard,
    { refreshInterval: 15_000, revalidateOnFocus: true }
  );
  const { data: me, error: meError, mutate: mutateMe } = useSWR(
    "leaderboard-me",
    fetchLeaderboardMe,
    { shouldRetryOnError: false, revalidateOnFocus: false }
  );
  const [nickname, setNickname] = useState("");
  const [nicknameMessage, setNicknameMessage] = useState("");
  const [isSavingNickname, startSavingNickname] = useTransition();
  const [claimingTag, setClaimingTag] = useState<string | null>(null);
  const [isClaiming, startClaiming] = useTransition();
  const cityTabsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (me?.player.nickname) setNickname(me.player.nickname);
  }, [me?.player.nickname]);

  useLayoutEffect(() => {
    const tabs = cityTabsRef.current;
    const activeTab = tabs?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!tabs || !activeTab) return;

    tabs.scrollLeft =
      activeTab.offsetLeft - (tabs.clientWidth - activeTab.clientWidth) / 2;
  }, [city]);

  if (!isOverall && !cityData) {
    return (
      <main className="leaderboard-page">
        <div className="leaderboard-shell leaderboard-empty">未找到该城市</div>
      </main>
    );
  }

  const updateBoardQuery = (changes: {
    arena?: Arena;
    mode?: RankedMode;
    lineId?: string;
    method?: InputMethod;
    period?: LeaderboardPeriod;
  }) => {
    const nextArena = changes.arena ?? arena;
    const nextMode = changes.mode ?? mode;
    const next = new URLSearchParams({
      arena: nextArena,
      mode: nextMode,
      method: normalizeInputMethodForCity(
        city,
        changes.method ?? method
      ),
      period: changes.period ?? period,
    });
    if (!isOverall && nextMode === "loop") {
      next.set("lineId", changes.lineId ?? lineId);
    }
    router.replace(`/leaderboard/${city}?${next}`, { scroll: false });
  };

  const saveNickname = () => {
    setNicknameMessage("");
    startSavingNickname(async () => {
      try {
        const updated = await updateLeaderboardNickname(nickname);
        await mutateMe(updated, { revalidate: false });
        await mutate();
        setNicknameMessage("昵称已更新");
      } catch (saveError) {
        setNicknameMessage(
          saveError instanceof LeaderboardApiError
            ? saveError.message
            : "昵称更新失败"
        );
      }
    });
  };

  const handleClaimHuman = (entry: {
    playerTag: string;
    wpm: number;
    city?: string;
    lineId?: string;
  }) => {
    setClaimingTag(entry.playerTag);
    startClaiming(async () => {
      try {
        await claimHuman({
          mode,
          city: entry.city ?? city,
          lineId: mode === "loop" ? entry.lineId ?? lineId : undefined,
          method,
          period: "all",
        });
        await mutate();
        setClaimingTag(null);
      } catch {
        setClaimingTag(null);
      }
    });
  };

  const currentTag = me?.player.tag;
  const guestMissing =
    meError instanceof LeaderboardApiError && meError.status === 401;

  return (
    <main className="leaderboard-page">
      <div className="leaderboard-map-glow" aria-hidden="true" />
      <div className="leaderboard-shell">
        <header className="leaderboard-header">
          <div>
            <Link className="leaderboard-back" href="/">
              ← 返回地铁图
            </Link>
            <p className="leaderboard-eyebrow">SUBWAY TYPING · RANKED</p>
            <h1>{arena === "ai" ? "AI 竞技场" : mode === "loop" ? "限时挑战排行榜" : "自由模式排行榜"}</h1>
            <p className="leaderboard-intro">
              {arena === "ai"
                ? "最强 AI 争霸 · 用你的脚本一决高下"
                : isOverall
                  ? mode === "loop"
                    ? "比较所有城市、所有线路的限时最好成绩。每位乘客只保留一条。"
                    : "比较所有城市的自由模式最好成绩。每位乘客只保留一条。"
                  : mode === "loop"
                    ? "每条线路、每种输入方式独立排名。每位匿名乘客只保留最好成绩。"
                    : "旅程分同时衡量速度、准确率、持续时间和有效路线长度。每位乘客只保留最好成绩。"}
            </p>
          </div>

          <div className="leaderboard-player-card">
            {me ? (
              <>
                <span>我的匿名车票</span>
                <div className="leaderboard-name-row">
                  <input
                    aria-label="排行榜昵称"
                    value={nickname}
                    maxLength={24}
                    onChange={(event) => setNickname(event.target.value)}
                  />
                  <button
                    type="button"
                    disabled={isSavingNickname || nickname === me.player.nickname}
                    onClick={saveNickname}
                  >
                    {isSavingNickname ? "保存中" : "保存"}
                  </button>
                </div>
                <small>
                  编号 {me.player.tag}
                  {nicknameMessage ? ` · ${nicknameMessage}` : ""}
                </small>
              </>
            ) : guestMissing ? (
              <>
                <span>匿名车票尚未签发</span>
                <strong>完成一局并主动发榜后即可设置昵称</strong>
              </>
            ) : (
              <span>正在读取匿名车票…</span>
            )}
          </div>
        </header>

        <nav
          ref={cityTabsRef}
          className="leaderboard-city-tabs"
          aria-label="城市排行榜"
        >
          <Link
            className={isOverall ? "active" : ""}
            aria-current={isOverall ? "page" : undefined}
            href={`/leaderboard/all?arena=${arena}&mode=${mode}&method=${method}&period=${period}`}
          >
            全部
          </Link>
          {CITY_ORDER.map((item) => (
            <Link
              key={item.id}
              className={item.id === city ? "active" : ""}
              aria-current={item.id === city ? "page" : undefined}
              href={`/leaderboard/${item.id}?arena=${arena}&mode=${mode}&method=${preferredInputMethodForCitySelection(item.id, method)}&period=${period}`}
            >
              {item.name}
            </Link>
          ))}
        </nav>

        <section className={`leaderboard-controls mode-${mode}`} aria-label="排行榜筛选">
          <div className="leaderboard-segment leaderboard-arena-segment" role="group" aria-label="赛道">
            <button
              type="button"
              className={arena === "human" ? "active" : ""}
              aria-pressed={arena === "human"}
              onClick={() => updateBoardQuery({ arena: "human" })}
            >
              人类榜
            </button>
            <button
              type="button"
              className={arena === "ai" ? "active" : ""}
              aria-pressed={arena === "ai"}
              onClick={() => updateBoardQuery({ arena: "ai" })}
            >
              AI 竞技场
            </button>
          </div>

          <div className="leaderboard-segment leaderboard-mode-segment" role="group" aria-label="游戏模式">
            <button
              type="button"
              className={mode === "adventure" ? "active" : ""}
              aria-pressed={mode === "adventure"}
              onClick={() => updateBoardQuery({ mode: "adventure" })}
            >
              自由模式
            </button>
            <button
              type="button"
              className={mode === "loop" ? "active" : ""}
              aria-pressed={mode === "loop"}
              onClick={() => updateBoardQuery({ mode: "loop" })}
            >
              限时挑战
            </button>
          </div>

          {mode === "loop" && cityData ? (
            <select
              className="leaderboard-line-select"
              value={lineId}
              onChange={(event) => updateBoardQuery({ lineId: event.target.value })}
              aria-label="线路"
            >
              {cityData.lines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.name}
                </option>
              ))}
            </select>
          ) : null}

          <div className="leaderboard-segment" role="group" aria-label="输入方式">
            {inputMethodsForCity(city).map((value) => (
              <button
                key={value}
                type="button"
                className={method === value ? "active" : ""}
                aria-pressed={method === value}
                onClick={() => updateBoardQuery({ method: value })}
              >
                {INPUT_METHOD_LABELS[value]}
              </button>
            ))}
          </div>

          <div className="leaderboard-segment" role="group" aria-label="排行榜周期">
            <button
              type="button"
              className={period === "week" ? "active" : ""}
              aria-pressed={period === "week"}
              onClick={() => updateBoardQuery({ period: "week" })}
            >
              本周
            </button>
            <button
              type="button"
              className={period === "all" ? "active" : ""}
              aria-pressed={period === "all"}
              onClick={() => updateBoardQuery({ period: "all" })}
            >
              历史
            </button>
          </div>
        </section>

        <section className="leaderboard-board">
          <div className="leaderboard-board-head">
            <div>
              <span className={`leaderboard-line-dot ${mode === "adventure" ? "adventure" : ""}`} />
              <strong>
                {data?.board.lineName ??
                  (isOverall
                    ? mode === "loop"
                      ? "跨城限时"
                      : "跨城总榜"
                    : mode === "loop"
                      ? cityData?.lines.find((line) => line.id === lineId)?.name
                      : "全城冒险")}
              </strong>
              <em>{INPUT_METHOD_LABELS[method]}</em>
            </div>
            <span>{data ? `${data.totalPlayers} 位乘客` : "读取中"}</span>
          </div>

          {isLoading ? (
            <div className="leaderboard-empty">列车进站中，正在读取成绩…</div>
          ) : error ? (
            <div className="leaderboard-empty leaderboard-error">
              <strong>排行榜服务没有响应</strong>
              <span>请确认本地排行榜 API 已启动，然后刷新页面。</span>
            </div>
          ) : data && data.items.length > 0 ? (
            <ol className="leaderboard-list">
              {data.items.map((entry) => {
                const isMe = currentTag === entry.playerTag;
                return (
                  <li key={entry.playerTag} className={isMe ? "is-me" : ""}>
                    <span className={`leaderboard-rank rank-${entry.rank}`}>
                      {entry.rank}
                    </span>
                    <div className="leaderboard-person">
                      <strong>{entry.nickname}</strong>
                      <span>
                        {entry.playerTag}
                        {arena === "ai" && entry.botName
                          ? ` · ${entry.botName}`
                          : ""}
                        {method === "shuangpin" && entry.scheme
                          ? ` · ${schemeNames[entry.scheme as ShuangpinScheme]}`
                          : ""}
                        {entry.cityName
                          ? ` · ${entry.cityName}${
                              mode === "loop" && entry.lineName
                                ? ` ${entry.lineName}`
                                : ""
                            }`
                          : ""}
                        {isMe ? " · 我" : ""}
                      </span>
                    </div>
                    <div className="leaderboard-metrics">
                      {mode === "adventure" ? (
                        <>
                          <strong>{entry.score}</strong>
                          <span>
                            {entry.stationsCompleted} 站 · {entry.wpm} WPM · {entry.accuracy}%
                          </span>
                        </>
                      ) : (
                        <>
                          <strong>{entry.score}</strong>
                          <span>
                            {entry.wpm} WPM · {entry.accuracy}% · {entry.stationsCompleted} 站
                          </span>
                        </>
                      )}
                    </div>
                    {arena === "ai" && isMe && entry.wpm <= 600 && (
                      <button
                        type="button"
                        className="claim-human-btn"
                        disabled={isClaiming && claimingTag === entry.playerTag}
                        onClick={() => handleClaimHuman(entry)}
                      >
                        {isClaiming && claimingTag === entry.playerTag
                          ? "移动中…"
                          : "我不是 AI"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="leaderboard-empty">
              <strong>
                {isOverall ? "还没有跨城成绩" : "这班车还没人上榜"}
              </strong>
              <span>
                {isOverall
                  ? "去任意城市完成一局并主动发榜。"
                  : `去完成一局${mode === "loop" ? "限时挑战" : "自由模式"}，成为第一位乘客。`}
              </span>
              <Link href={isOverall ? "/" : `/play/${city}?mode=${mode}`}>
                {isOverall ? "返回首页 →" : "开始挑战 →"}
              </Link>
            </div>
          )}
        </section>

        <p className="leaderboard-footnote">
          {arena === "ai"
            ? "AI 竞技场 · 不设速度上限"
            : mode === "loop"
              ? "限时榜按总分排序：WPM × 准确率²"
              : "自由榜按旅程分排序：基础分 × 30 秒持续系数 × 路线系数"}
          {" · 成绩由服务端重放输入轨迹后计算"}
        </p>
      </div>
    </main>
  );
}

export default function LeaderboardPage({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city } = use(params);
  return (
    <Suspense
      fallback={
        <main className="leaderboard-page">
          <div className="leaderboard-shell leaderboard-empty">排行榜加载中…</div>
        </main>
      }
    >
      <LeaderboardPageInner city={city} />
    </Suspense>
  );
}
