"use client";

import { useRef, useEffect, useCallback } from "react";
import type { MetroLine } from "@/lib/types";

interface HomeCanvasProps {
  lines: MetroLine[];
  /** 显式传入主题，保证切换时立刻重绘（不只依赖 dataset） */
  theme?: "day" | "night";
}

interface Edge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  color: string;
  dist: number;
  len: number;
}

function isNightTheme(theme?: "day" | "night"): boolean {
  if (theme === "night" || theme === "day") return theme === "night";
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.theme === "night";
}

export default function HomeCanvas({ lines, theme }: HomeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const startTimeRef = useRef(0);
  const edgesRef = useRef<Edge[]>([]);
  const stationMapRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const boundsRef = useRef({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
  const animDoneRef = useRef(false);
  const themeRef = useRef(theme);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  const paint = useCallback((drawnDist: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext("2d");
    if (!c) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = window.innerWidth;
    const ch = window.innerHeight;
    // 仅在尺寸变化时重置 buffer，避免每帧清空 DPR 变换
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      canvas.style.width = `${cw}px`;
      canvas.style.height = `${ch}px`;
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { minX, maxX, minY, maxY } = boundsRef.current;
    const edges = edgesRef.current;
    const stationMap = stationMapRef.current;
    const night = isNightTheme(themeRef.current);

    const padding = 0.08;
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const scale = Math.min((cw * (1 - 2 * padding)) / w, (ch * (1 - 2 * padding)) / h);
    const offsetX = (cw - w * scale) / 2;
    const offsetY = (ch - h * scale) / 2;

    const project = (wx: number, wy: number) => ({
      x: offsetX + (wx - minX) * scale,
      y: offsetY + (wy - minY) * scale,
    });

    c.clearRect(0, 0, cw, ch);
    c.fillStyle = night ? "#091421" : "#f7f7f5";
    c.fillRect(0, 0, cw, ch);

    // 夜间线网稍提亮，白天保持淡
    const lineAlpha = night ? 0.32 : 0.18;
    const dotAlpha = night ? 0.45 : 0.3;

    for (const edge of edges) {
      const t = (drawnDist - edge.dist) / (edge.len || 1);
      const clampedT = Math.max(0, Math.min(1, t));
      if (clampedT <= 0) continue;

      const a = project(edge.ax, edge.ay);
      const b = project(edge.bx, edge.by);
      const ex = a.x + (b.x - a.x) * clampedT;
      const ey = a.y + (b.y - a.y) * clampedT;

      c.strokeStyle = edge.color;
      c.lineWidth = 1.35;
      c.globalAlpha = lineAlpha;
      c.lineCap = "round";
      c.lineJoin = "round";
      c.setLineDash([]);
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(ex, ey);
      c.stroke();
    }

    c.globalAlpha = dotAlpha;
    c.fillStyle = night ? "#718196" : "#c4c4c4";
    for (const [, coords] of stationMap) {
      const p = project(coords.x, coords.y);
      c.beginPath();
      c.arc(p.x, p.y, 2, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
  }, []);

  // 构建图数据（lines 变化时）
  useEffect(() => {
    const stationMap = new Map<string, { x: number; y: number }>();
    for (const line of lines) {
      for (const s of line.stations) {
        if (s.x != null && !stationMap.has(s.name)) {
          stationMap.set(s.name, { x: s.x, y: s.y! });
        }
      }
    }
    if (stationMap.size === 0) {
      edgesRef.current = [];
      stationMapRef.current = stationMap;
      return;
    }

    const xs = [...stationMap.values()].map((s) => s.x);
    const ys = [...stationMap.values()].map((s) => s.y);
    boundsRef.current = {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    };

    const edges: Edge[] = [];
    for (const line of lines) {
      for (let i = 0; i < line.stations.length - 1; i++) {
        const s1 = line.stations[i];
        const s2 = line.stations[i + 1];
        if (s1.x != null && s2.x != null) {
          const len = Math.hypot(s2.x - s1.x, (s2.y ?? 0) - (s1.y ?? 0));
          edges.push({
            ax: s1.x,
            ay: s1.y!,
            bx: s2.x,
            by: s2.y!,
            color: line.color,
            dist: 0,
            len,
          });
        }
      }
    }

    const firstStation = lines[0]?.stations[0];
    if (!firstStation?.x) {
      edgesRef.current = edges;
      stationMapRef.current = stationMap;
      return;
    }

    const distMap = new Map<string, number>();
    const queue: { name: string; dist: number }[] = [
      { name: firstStation.name, dist: 0 },
    ];
    distMap.set(firstStation.name, 0);

    const adj = new Map<string, { neighbor: string; dist: number }[]>();
    for (const line of lines) {
      for (let i = 0; i < line.stations.length - 1; i++) {
        const s1 = line.stations[i];
        const s2 = line.stations[i + 1];
        const d = Math.hypot(
          (s2.x ?? 0) - (s1.x ?? 0),
          (s2.y ?? 0) - (s1.y ?? 0)
        );
        if (!adj.has(s1.name)) adj.set(s1.name, []);
        if (!adj.has(s2.name)) adj.set(s2.name, []);
        adj.get(s1.name)!.push({ neighbor: s2.name, dist: d });
        adj.get(s2.name)!.push({ neighbor: s1.name, dist: d });
      }
    }

    while (queue.length > 0) {
      queue.sort((a, b) => a.dist - b.dist);
      const { name, dist } = queue.shift()!;
      for (const { neighbor, dist: edgeDist } of adj.get(name) || []) {
        const newDist = dist + edgeDist;
        if (!distMap.has(neighbor) || newDist < distMap.get(neighbor)!) {
          distMap.set(neighbor, newDist);
          queue.push({ name: neighbor, dist: newDist });
        }
      }
    }

    const stationCoords = new Map(stationMap);
    for (const edge of edges) {
      let nameA: string | null = null;
      let nameB: string | null = null;
      for (const [name, coords] of stationCoords) {
        if (Math.abs(coords.x - edge.ax) < 0.1 && Math.abs(coords.y - edge.ay) < 0.1)
          nameA = name;
        if (Math.abs(coords.x - edge.bx) < 0.1 && Math.abs(coords.y - edge.by) < 0.1)
          nameB = name;
      }
      const dA = nameA ? distMap.get(nameA) ?? Infinity : Infinity;
      const dB = nameB ? distMap.get(nameB) ?? Infinity : Infinity;
      edge.dist = Math.min(dA, dB);
    }

    edges.sort((a, b) => a.dist - b.dist);
    edgesRef.current = edges;
    stationMapRef.current = stationMap;
  }, [lines]);

  // 铺轨动画 + resize；主题变化由另一个 effect 触发静态重绘
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const DRAW_SPEED = 24000;
    startTimeRef.current = performance.now();
    animDoneRef.current = reducedMotion;

    const maxDist =
      edgesRef.current.length > 0
        ? edgesRef.current[edgesRef.current.length - 1].dist + 10000
        : 0;

    function tick(now: number) {
      const elapsed = reducedMotion
        ? Infinity
        : (now - startTimeRef.current) / 1000;
      const drawnDist = elapsed * DRAW_SPEED;
      paint(drawnDist);

      if (!reducedMotion && drawnDist < maxDist) {
        animRef.current = requestAnimationFrame(tick);
      } else {
        animDoneRef.current = true;
        paint(Infinity); // 最终满图
      }
    }

    animRef.current = requestAnimationFrame(tick);

    const onResize = () => {
      // 动画结束后 resize 也要重画满图
      if (animDoneRef.current) {
        paint(Infinity);
      }
    };
    window.addEventListener("resize", onResize);

    // 监听 html[data-theme]（layout 脚本 / 其它页面切主题时也能同步）
    const mo = new MutationObserver(() => {
      if (animDoneRef.current) {
        paint(Infinity);
      }
      // 动画进行中下一帧会读到新 theme，无需额外处理
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => {
      cancelAnimationFrame(animRef.current);
      window.removeEventListener("resize", onResize);
      mo.disconnect();
    };
  }, [lines, paint]);

  // React 侧 theme prop 变化 → 立即重绘（不重跑铺轨动画）
  useEffect(() => {
    if (!animDoneRef.current && edgesRef.current.length === 0) return;
    // 动画中：下一帧会吃到新 theme；结束后：立刻重画
    if (animDoneRef.current) {
      paint(Infinity);
    }
  }, [theme, paint]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        display: "block",
      }}
      aria-hidden="true"
    />
  );
}
