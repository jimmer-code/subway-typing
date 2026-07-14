"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { getCityData } from "@/lib/metro-data";
import {
  getSettings,
  saveSettings,
  getTheme,
  setTheme,
  type GameSettings,
} from "@/lib/storage";
import { schemeNames } from "@/lib/shuangpin";
import type { Theme } from "@/lib/types";
import HomeCanvas from "@/components/HomeCanvas";

export default function Home() {
  const [theme, setThemeState] = useState<Theme>("day");
  const [settings, setSettingsState] = useState<GameSettings>({
    inputMethod: "quanpin",
    shuangpinScheme: "xiaohe",
    soundEnabled: false,
    volume: 0,
  });
  const [mounted, setMounted] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  // 当前只做深圳
  const selectedCity = "shenzhen";
  const cityData = getCityData(selectedCity);
  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
    setThemeState(getTheme());
    setSettingsState(getSettings());
  }, []);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setShowSettings(false);
      }
    }
    if (showSettings) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [showSettings]);

  const totalStations = cityData
    ? new Set(cityData.lines.flatMap((l) => l.stations.map((s) => s.name))).size
    : 0;
  const totalLines = cityData?.lines.length ?? 0;

  const applyTheme = (next: Theme) => {
    // 先写 DOM，再写 state，避免 Canvas / CSS 不同步
    setTheme(next);
    setThemeState(next);
  };

  const toggleTheme = () => {
    applyTheme(theme === "day" ? "night" : "day");
  };

  const updateSettings = (partial: Partial<GameSettings>) => {
    const next = { ...settings, ...partial };
    saveSettings(next);
    setSettingsState(next);
  };

  if (!mounted) return null;

  return (
    <main className="home-root" style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
      {/* 全屏地图背景 */}
      <div className="reveal-bg" style={{ position: "fixed", inset: 0, zIndex: 0 }}>
        {cityData && <HomeCanvas lines={cityData.lines} theme={theme} />}
        <div className="reveal-fade" />
      </div>

      {/* 音量控件暂时隐藏，默认静音 — 以后再放出来 */}

      {/* 右上：昼夜（音量隐藏后顶到原音量位置） */}
      <div
        className="theme-toggle"
        style={{ pointerEvents: "auto", top: 16 }}
        role="group"
        aria-label="昼夜显示"
      >
        <button
          type="button"
          className={`theme-btn ${theme === "day" ? "active" : ""}`}
          onClick={() => applyTheme("day")}
          aria-label="昼"
          aria-pressed={theme === "day"}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
          </svg>
        </button>
        <button
          type="button"
          className={`theme-btn ${theme === "night" ? "active" : ""}`}
          onClick={() => applyTheme("night")}
          aria-label="夜"
          aria-pressed={theme === "night"}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" />
          </svg>
        </button>
      </div>

      {/* 右上：设置 */}
      <div ref={settingsRef} style={{ position: "fixed", top: 60, right: 16, zIndex: 4, pointerEvents: "auto" }}>
        <div
          style={{
            display: "flex",
            gap: 4,
            padding: 5,
            borderRadius: 999,
            background: "rgba(17,17,17,0.72)",
            boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
          }}
        >
          <button
            type="button"
            className="theme-btn"
            onClick={() => setShowSettings((v) => !v)}
            aria-label="设置"
            style={{ width: 24, height: 24 }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>

        {showSettings && (
          <div
            className="glass-panel animate-fade-in"
            style={{
              position: "absolute",
              top: 40,
              right: 0,
              width: 260,
              borderRadius: 14,
              border: "1px solid var(--surface-border)",
              background: "var(--surface)",
              padding: 16,
              boxShadow: "0 12px 36px rgba(0,0,0,0.2)",
            }}
          >
            <h3 className="font-display" style={{ fontSize: 13, fontWeight: 900, margin: "0 0 14px", color: "var(--text)" }}>
              输入设置
            </h3>
            <div style={{ marginBottom: 14 }}>
              <span className="im-label" style={{ display: "block", marginBottom: 6 }}>
                输入方式
              </span>
              <div className="im-toggle">
                <button
                  type="button"
                  className={`im-opt ${settings.inputMethod === "quanpin" ? "on" : ""}`}
                  onClick={() => updateSettings({ inputMethod: "quanpin" })}
                >
                  全拼
                </button>
                <button
                  type="button"
                  className={`im-opt ${settings.inputMethod === "shuangpin" ? "on" : ""}`}
                  onClick={() => updateSettings({ inputMethod: "shuangpin" })}
                >
                  双拼
                </button>
              </div>
            </div>
            {settings.inputMethod === "shuangpin" && (
              <div className="animate-fade-in" style={{ marginBottom: 14 }}>
                <span className="im-label" style={{ display: "block", marginBottom: 6 }}>
                  双拼方案
                </span>
                <select
                  className="language-select"
                  value={settings.shuangpinScheme}
                  onChange={(e) => updateSettings({ shuangpinScheme: e.target.value })}
                  style={{ width: "100%", borderRadius: 8 }}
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
        )}
      </div>

      {/* 左上 Hero — 仅深圳，未开发功能全部隐藏 */}
      <div style={{ position: "fixed", top: 36, left: 30, zIndex: 3, pointerEvents: "auto" }}>
        <div className="country-switch" style={{ marginBottom: 12 }} role="group" aria-label="城市">
          <button type="button" className="country-btn active" aria-pressed="true">
            深圳
          </button>
        </div>

        <h1 className="home-title font-display">
          地铁<em>打字</em>
        </h1>
        <p className="home-lead">
          深圳地铁 {totalLines} 条线路 · {totalStations}{" "}
          个车站的真实站名，免费打字练习。支持全拼与双拼输入，在「坐地铁」的过程中提升打字速度。
        </p>
      </div>

      {/* 底部 Dock — 对齐 densyatyping */}
      <div className="home-dock">
        <div className="home-dock-main">
          <div className="home-dock-controls">
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className="im-label">输入方式</span>
              <div className="im-toggle">
                <button
                  type="button"
                  className={`im-opt ${settings.inputMethod === "quanpin" ? "on" : ""}`}
                  onClick={() => updateSettings({ inputMethod: "quanpin" })}
                >
                  全拼
                </button>
                <button
                  type="button"
                  className={`im-opt ${settings.inputMethod === "shuangpin" ? "on" : ""}`}
                  onClick={() => updateSettings({ inputMethod: "shuangpin" })}
                >
                  双拼
                </button>
              </div>
            </div>
            {/* 双拼时露出方案选择 */}
            {settings.inputMethod === "shuangpin" && (
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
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

          <Link
            href={`/play/${selectedCity}?mode=adventure`}
            className="mode-hero-btn"
            style={{ textDecoration: "none" }}
          >
            <span className="hero-ja">冒险模式</span>
            <span className="hero-en">
              ADVENTURE · 从任意站出发 · 逐站解锁
            </span>
          </Link>

          <div className="home-sub-btns">
            <Link
              href={`/play/${selectedCity}?mode=loop`}
              className="sub-mode-btn loop"
              title="60 秒内尽可能多打站名"
            >
              环线挑战
            </Link>
            <Link
              href={`/lines/${selectedCity}`}
              className="sub-mode-btn stats"
              title="查看线路与车站"
            >
              线路一览
            </Link>
          </div>

          <nav className="legal-links" aria-label="站点链接">
            <Link href={`/lines/${selectedCity}`}>线路·站一览</Link>
          </nav>
        </div>
      </div>
    </main>
  );
}
