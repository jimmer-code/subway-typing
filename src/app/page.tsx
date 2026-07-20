"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { getCityData, CITY_ORDER } from "@/lib/metro-data";
import {
  getSettings,
  saveSettings,
  getTheme,
  setTheme,
  getSelectedCity,
  setSelectedCity,
  getClearedLineIds,
  type GameSettings,
} from "@/lib/storage";
import { schemeNames } from "@/lib/shuangpin";
import {
  normalizeInputMethodForCity,
  preferredInputMethodForCitySelection,
} from "@/lib/input-method";
import type { Theme } from "@/lib/types";
import HomeCanvas from "@/components/HomeCanvas";

export default function Home() {
  const [theme, setThemeState] = useState<Theme>("day");
  const [settings, setSettingsState] = useState<GameSettings>({
    inputMethod: "jyutping",
    shuangpinScheme: "xiaohe",
    soundEnabled: false,
    volume: 0,
  });
  const [selectedCity, setSelectedCityState] = useState("hongkong");
  const [clearedLineIds, setClearedLineIds] = useState<string[]>([]);
  const [mounted, setMounted] = useState(false);

  const cityData = getCityData(selectedCity);

  useEffect(() => {
    setMounted(true);
    setThemeState(getTheme());
    const city = getSelectedCity();
    const storedSettings = getSettings();
    const inputMethod = normalizeInputMethodForCity(
      city,
      storedSettings.inputMethod
    );
    const nextSettings = { ...storedSettings, inputMethod };
    if (inputMethod !== storedSettings.inputMethod) saveSettings(nextSettings);
    setSettingsState(nextSettings);
    setSelectedCityState(city);
    setClearedLineIds(getClearedLineIds(city));
  }, []);

  // 切城时刷新已点亮线路；回首页时 localStorage 可能刚更新
  useEffect(() => {
    if (!mounted) return;
    setClearedLineIds(getClearedLineIds(selectedCity));
  }, [selectedCity, mounted]);

  useEffect(() => {
    if (!mounted) return;
    const onFocus = () => setClearedLineIds(getClearedLineIds(selectedCity));
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [selectedCity, mounted]);

  const totalStations = cityData
    ? new Set(cityData.lines.flatMap((l) => l.stations.map((s) => s.name))).size
    : 0;
  const totalLines = cityData?.lines.length ?? 0;

  const applyTheme = (next: Theme) => {
    setTheme(next);
    setThemeState(next);
  };

  const selectCity = (id: string) => {
    const inputMethod = preferredInputMethodForCitySelection(
      id,
      settings.inputMethod
    );
    if (inputMethod !== settings.inputMethod) {
      updateSettings({ inputMethod });
    }
    setSelectedCity(id);
    setSelectedCityState(id);
  };

  const updateSettings = (partial: Partial<GameSettings>) => {
    const next = { ...settings, ...partial };
    saveSettings(next);
    setSettingsState(next);
  };

  if (!mounted) return null;

  return (
    <main className="home-root" style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
      <div className="reveal-bg" style={{ position: "fixed", inset: 0, zIndex: 0 }}>
        {cityData && (
          <HomeCanvas
            key={selectedCity}
            lines={cityData.lines}
            theme={theme}
            cityId={selectedCity}
            clearedLineIds={clearedLineIds}
          />
        )}
        <div className="reveal-fade" />
      </div>

      {/* 左上 Hero + 城市切换 */}
      <div
        className="home-hero"
        style={{ position: "fixed", top: 36, left: 30, zIndex: 3, pointerEvents: "auto" }}
      >
        <div className="country-switch" style={{ marginBottom: 12 }} role="group" aria-label="城市">
          {CITY_ORDER.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`country-btn ${selectedCity === c.id ? "active" : ""}`}
              aria-pressed={selectedCity === c.id}
              onClick={() => selectCity(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>

        <h1 className="home-title font-display">
          地铁<em>打字</em>
        </h1>
        <p className="home-lead">
          {cityData?.city ?? ""}地铁 {totalLines} 条线路 · {totalStations}{" "}
          个车站的真实站名，免费打字练习。支持全拼、双拼与汉字输入
          {selectedCity === "hongkong" ? "，香港另有免声调粤拼" : ""}。
          {clearedLineIds.length > 0
            ? ` 已点亮 ${clearedLineIds.length} 条线路。`
            : " 打完整条线路后会在地图上按官方色点亮。"}
        </p>
      </div>

      <div className="home-dock">
        <div className="home-dock-main">
          <div className="home-dock-controls">
            <div className="home-control-group">
              <span className="im-label">输入方式</span>
              <div className="im-toggle">
                <button
                  type="button"
                  className={`im-opt ${settings.inputMethod === "quanpin" ? "on" : ""}`}
                  onClick={() => updateSettings({ inputMethod: "quanpin" })}
                >
                  全拼
                </button>
                {selectedCity === "hongkong" && (
                  <button
                    type="button"
                    className={`im-opt ${settings.inputMethod === "jyutping" ? "on" : ""}`}
                    onClick={() => updateSettings({ inputMethod: "jyutping" })}
                    title="香港语言学学会粤拼；比赛时不输入声调数字"
                  >
                    粤拼
                  </button>
                )}
                <button
                  type="button"
                  className={`im-opt ${settings.inputMethod === "shuangpin" ? "on" : ""}`}
                  onClick={() => updateSettings({ inputMethod: "shuangpin" })}
                >
                  双拼
                </button>
                <button
                  type="button"
                  className={`im-opt ${settings.inputMethod === "hanzi" ? "on" : ""}`}
                  onClick={() => updateSettings({ inputMethod: "hanzi" })}
                >
                  汉字
                </button>
              </div>
            </div>
            <div className="home-control-group">
              <span className="im-label">显示</span>
              <div className="home-theme-toggle" role="group" aria-label="昼夜显示">
                <button
                  type="button"
                  className={`home-theme-btn ${theme === "day" ? "active" : ""}`}
                  onClick={() => applyTheme("day")}
                  aria-pressed={theme === "day"}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
                  </svg>
                  昼
                </button>
                <button
                  type="button"
                  className={`home-theme-btn ${theme === "night" ? "active" : ""}`}
                  onClick={() => applyTheme("night")}
                  aria-pressed={theme === "night"}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" />
                  </svg>
                  夜
                </button>
              </div>
            </div>
            {settings.inputMethod === "shuangpin" && (
              <div className="home-control-group">
                <span className="im-label">双拼方案</span>
                <select
                  className="language-select"
                  value={settings.shuangpinScheme}
                  onChange={(e) => updateSettings({ shuangpinScheme: e.target.value })}
                  title="双拼方案"
                >
                  {Object.entries(schemeNames).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="home-mode-choices" aria-label="选择游戏模式">
            <Link
              href={`/play/${selectedCity}?mode=adventure`}
              className="home-mode-btn free"
              title="不限时，自选起点和方向完成路线"
            >
              <span className="home-mode-name">自由模式</span>
              <span className="home-mode-desc">不限时 · 自选路线完整通关</span>
            </Link>
            <Link
              href={`/play/${selectedCity}?mode=loop`}
              className="home-mode-btn timed"
              title="60 秒内尽可能多打站名"
            >
              <span className="home-mode-name">限时挑战</span>
              <span className="home-mode-desc">60 秒 · 尽可能多打站名</span>
            </Link>
            <Link
              href={`/pk/${selectedCity}`}
              className="home-mode-btn pk"
              title="用配对码和朋友进行 1 对 1 速度比赛"
            >
              <span className="home-mode-name">联机对战</span>
              <span className="home-mode-desc">1 对 1 · 配对码实时竞速</span>
            </Link>
          </div>

          <div className="home-sub-btns">
            <Link
              href={`/lines/${selectedCity}`}
              className="sub-mode-btn stats"
              title="查看线路与车站"
            >
              线路一览
            </Link>
            <Link
              href={`/leaderboard/${selectedCity}?arena=human&mode=adventure&method=${settings.inputMethod}&period=week`}
              className="sub-mode-btn rank"
              title="查看排行榜"
            >
              排行榜
            </Link>
          </div>

        </div>
      </div>
    </main>
  );
}
