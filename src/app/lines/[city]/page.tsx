"use client";

import { use, useState } from "react";
import Link from "next/link";
import { getCityData } from "@/lib/metro-data";

export default function LinesPage({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city } = use(params);
  const cityData = getCityData(city);
  const [expandedLine, setExpandedLine] = useState<string | null>(null);

  if (!cityData) {
    return (
      <div className="h-full flex items-center justify-center">
        <p className="text-[var(--muted)]">未找到该城市数据</p>
      </div>
    );
  }

  const totalStations = new Set(
    cityData.lines.flatMap((l) => l.stations.map((s) => s.name))
  ).size;

  const transferMap = new Map<string, string[]>();
  cityData.transfers.forEach((t) => {
    transferMap.set(t.station, t.lines);
  });

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto px-4 py-8">
        <Link
          href="/"
          className="text-sm text-[var(--muted)] hover:text-[var(--fg)] transition-colors mb-4 inline-block"
        >
          ← 返回首页
        </Link>

        <h1 className="text-3xl font-black mb-2">
          {cityData.city}地铁 · 线路车站一览
        </h1>
        <p className="text-sm text-[var(--muted)] mb-8">
          {cityData.lines.length} 条线路 · {totalStations} 个车站
        </p>

        <div className="space-y-2">
          {cityData.lines.map((line) => (
            <div
              key={line.id}
              className="glass-panel border border-[var(--border-color)] rounded-xl overflow-hidden"
            >
              <button
                onClick={() =>
                  setExpandedLine(
                    expandedLine === line.id ? null : line.id
                  )
                }
                className="w-full flex items-center gap-3 p-4 text-left hover:bg-[var(--border-color)]/10 transition-colors"
              >
                <span
                  className="line-badge flex-shrink-0"
                  style={{ background: line.color }}
                >
                  {line.id}
                </span>
                <div className="flex-1">
                  <div className="font-bold text-[var(--fg)]">{line.name}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {line.stations.length} 站
                  </div>
                </div>
                <svg
                  viewBox="0 0 24 24"
                  className={`w-5 h-5 text-[var(--muted)] transition-transform ${
                    expandedLine === line.id ? "rotate-180" : ""
                  }`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>

              {expandedLine === line.id && (
                <div className="px-4 pb-4 animate-fade-in">
                  <div className="flex flex-wrap gap-1.5">
                    {line.stations.map((s, i) => {
                      const transferLines = transferMap.get(s.name);
                      const isTransfer = transferLines && transferLines.length > 1;

                      return (
                        <div key={i} className="flex items-center">
                          {i > 0 && (
                            <div
                              className="w-3 h-0.5 mx-0.5"
                              style={{ background: line.color, opacity: 0.3 }}
                            />
                          )}
                          <span
                            className={`text-sm px-2 py-0.5 rounded ${
                              isTransfer
                                ? "font-bold text-[var(--accent)]"
                                : "text-[var(--fg)]"
                            }`}
                            title={isTransfer ? `换乘: ${transferLines.join(", ")}` : s.fullPinyin}
                          >
                            {s.name}
                            {isTransfer && (
                              <span className="text-xs ml-0.5">⇄</span>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
