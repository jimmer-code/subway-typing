"use client";

import { useRef, useEffect, useCallback } from "react";
import type { MetroLine } from "@/lib/types";
import shenzhenBoundaryData from "@/data/shenzhen-boundary.json";
import cityBoundariesData from "@/data/city-boundaries.json";

interface HomeCanvasProps {
  lines: MetroLine[];
  theme?: "day" | "night";
  /** 当前城市，用于选择行政边界与铺轨枢纽 */
  cityId?: string;
  /** 已通关线路 id（打完整条线后点亮官方色） */
  clearedLineIds?: string[];
}

interface Edge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  dist: number;
  len: number;
}

/** 彩色通关线段（官方线路色） */
interface ColoredSeg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  color: string;
  lineId: string;
  /** 两端站 Dijkstra 距离，用于铺轨动画同步点亮 */
  unlockDist: number;
}

type Pt = [number, number];

interface LandPoly {
  exterior: Pt[];
  holes: Pt[][];
}

function isNightTheme(theme?: "day" | "night"): boolean {
  if (theme === "night" || theme === "day") return theme === "night";
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.theme === "night";
}

/** densyatyping 首页：淡陆地轮廓托底 + 单色灰轨嵌在地界内 */
const COLORS = {
  day: {
    bg: "#f7f7f5",
    // densya: --map-land #00000009 / --map-border #00000029，略加强使深圳轮廓可读
    landFill: "rgba(0, 0, 0, 0.055)",
    landStroke: "rgba(0, 0, 0, 0.18)",
    landGlow: "rgba(0, 0, 0, 0.05)",
    rail: "#c3cad1",
    tip: "#9aa3ad",
    dot: "#b0b6bd",
    hub: "#8b939c",
  },
  night: {
    bg: "#091421",
    landFill: "rgba(91, 124, 154, 0.16)",
    landStroke: "rgba(133, 165, 194, 0.32)",
    landGlow: "rgba(91, 124, 154, 0.08)",
    rail: "#627386",
    tip: "#85a5c2",
    dot: "#718196",
    hub: "#9bb4cc",
  },
};

const shenzhenLandPolygons = (
  shenzhenBoundaryData as unknown as { polygons: LandPoly[] }
).polygons;
const generatedCityBoundaries = cityBoundariesData as unknown as Record<
  string,
  { polygons: LandPoly[] }
>;

function getLandPolygons(cityId: string): LandPoly[] {
  if (cityId === "shenzhen") return shenzhenLandPolygons;
  return generatedCityBoundaries[cityId]?.polygons ?? [];
}

export default function HomeCanvas({
  lines,
  theme,
  cityId = "shenzhen",
  clearedLineIds = [],
}: HomeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const startTimeRef = useRef(0);
  const edgesRef = useRef<Edge[]>([]);
  const coloredSegsRef = useRef<ColoredSeg[]>([]);
  const stationMapRef = useRef<
    Map<string, { x: number; y: number; dist: number }>
  >(new Map());
  const landPolygonsRef = useRef<LandPoly[]>(getLandPolygons(cityId));
  const boundsRef = useRef({ minX: 0, maxX: 1, minY: 0, maxY: 1 });
  const hubRef = useRef<{ name: string; x: number; y: number } | null>(null);
  const maxEdgeDistRef = useRef(0);
  const animDoneRef = useRef(false);
  const themeRef = useRef(theme);
  const clearedRef = useRef<Set<string>>(new Set(clearedLineIds));

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    landPolygonsRef.current = getLandPolygons(cityId);
  }, [cityId]);

  useEffect(() => {
    clearedRef.current = new Set(clearedLineIds);
  }, [clearedLineIds]);

  const paint = useCallback((drawnDist: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext("2d");
    if (!c) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = window.innerWidth;
    const ch = window.innerHeight;
    if (
      canvas.width !== Math.round(cw * dpr) ||
      canvas.height !== Math.round(ch * dpr)
    ) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      canvas.style.width = `${cw}px`;
      canvas.style.height = `${ch}px`;
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { minX, maxX, minY, maxY } = boundsRef.current;
    const edges = edgesRef.current;
    const stationMap = stationMapRef.current;
    const landPolygons = landPolygonsRef.current;
    const hub = hubRef.current;
    const night = isNightTheme(themeRef.current);
    const pal = night ? COLORS.night : COLORS.day;

    // 视图：地铁网络 + 地界一起 fit（略偏上，底部给 dock）
    const padX = 0.04;
    const padTop = 0.05;
    const padBottom = 0.16;
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const scale = Math.min(
      (cw * (1 - 2 * padX)) / w,
      (ch * (1 - padTop - padBottom)) / h
    );
    const s = scale * 0.98;
    const offsetX = (cw - w * s) / 2;
    const offsetY =
      ch * padTop +
      (ch * (1 - padTop - padBottom) - h * s) / 2;

    const project = (wx: number, wy: number) => ({
      x: offsetX + (wx - minX) * s,
      y: offsetY + (wy - minY) * s,
    });

    c.clearRect(0, 0, cw, ch);
    c.fillStyle = pal.bg;
    c.fillRect(0, 0, cw, ch);

    // ── 1) 城市边界 ──
    c.lineJoin = "round";
    c.lineCap = "round";
    if (landPolygons.some((p) => p.exterior?.length)) {
      c.beginPath();
      for (const poly of landPolygons) {
        if (!poly.exterior?.length) continue;
        poly.exterior.forEach(([wx, wy], i) => {
          const p = project(wx, wy);
          if (i === 0) c.moveTo(p.x, p.y);
          else c.lineTo(p.x, p.y);
        });
        c.closePath();
        for (const hole of poly.holes ?? []) {
          hole.forEach(([wx, wy], i) => {
            const p = project(wx, wy);
            if (i === 0) c.moveTo(p.x, p.y);
            else c.lineTo(p.x, p.y);
          });
          c.closePath();
        }
      }
      c.fillStyle = pal.landFill;
      c.fill("evenodd");
      c.strokeStyle = pal.landGlow;
      c.lineWidth = 5.5;
      c.globalAlpha = 1;
      c.stroke();
      c.strokeStyle = pal.landStroke;
      c.lineWidth = 1.25;
      c.stroke();
    }

    // ── 2) 地铁：从枢纽 Dijkstra 单色铺轨 ──
    const lineW = 2.2;
    for (const edge of edges) {
      const t =
        edge.len > 0
          ? (drawnDist - edge.dist) / edge.len
          : drawnDist >= edge.dist
            ? 1
            : 0;
      const clampedT = Math.max(0, Math.min(1, t));
      if (clampedT <= 0) continue;

      const a = project(edge.ax, edge.ay);
      const b = project(edge.bx, edge.by);
      const ex = a.x + (b.x - a.x) * clampedT;
      const ey = a.y + (b.y - a.y) * clampedT;

      const growing = clampedT < 1;
      c.strokeStyle = growing ? pal.tip : pal.rail;
      c.globalAlpha = growing ? 0.95 : 0.78;
      c.lineWidth = growing ? lineW + 0.35 : lineW;
      c.setLineDash([]);
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(ex, ey);
      c.stroke();
    }

    // ── 2b) 已通关线路：官方色点亮（叠在灰轨上）──
    const cleared = clearedRef.current;
    if (cleared.size > 0) {
      for (const seg of coloredSegsRef.current) {
        if (!cleared.has(seg.lineId)) continue;
        if (seg.unlockDist > drawnDist) continue;
        const a = project(seg.ax, seg.ay);
        const b = project(seg.bx, seg.by);
        c.strokeStyle = seg.color;
        c.globalAlpha = night ? 0.88 : 0.92;
        c.lineWidth = lineW + 0.9;
        c.lineCap = "round";
        c.lineJoin = "round";
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      }
    }

    // ── 3) 已到达站点 ──
    for (const [, st] of stationMap) {
      if (st.dist > drawnDist) continue;
      const p = project(st.x, st.y);
      const isHub = hub && st.x === hub.x && st.y === hub.y;

      c.globalAlpha = 0.95;
      c.fillStyle = night ? "#0b1522" : "#ffffff";
      c.beginPath();
      c.arc(p.x, p.y, isHub ? 4 : 2.5, 0, Math.PI * 2);
      c.fill();

      c.globalAlpha = isHub ? 1 : 0.78;
      c.fillStyle = isHub ? pal.hub : pal.dot;
      c.beginPath();
      c.arc(p.x, p.y, isHub ? 2.2 : 1.35, 0, Math.PI * 2);
      c.fill();
    }

    // 枢纽脉冲
    if (hub && drawnDist < maxEdgeDistRef.current) {
      const p = project(hub.x, hub.y);
      const pulse = 0.3 + 0.22 * Math.sin(performance.now() / 280);
      c.globalAlpha = pulse;
      c.strokeStyle = pal.tip;
      c.lineWidth = 1.15;
      c.beginPath();
      c.arc(
        p.x,
        p.y,
        6.5 + 1.8 * Math.sin(performance.now() / 280),
        0,
        Math.PI * 2
      );
      c.stroke();
    }

    c.globalAlpha = 1;
  }, []);

  // 建图 + 计算视图 bounds（地铁 ∪ 地界）
  useEffect(() => {
    const landPolygons = getLandPolygons(cityId);
    landPolygonsRef.current = landPolygons;
    const stationMap = new Map<
      string,
      { x: number; y: number; dist: number }
    >();
    for (const line of lines) {
      for (const s of line.stations) {
        if (s.x != null && s.y != null && !stationMap.has(s.name)) {
          stationMap.set(s.name, { x: s.x, y: s.y, dist: Infinity });
        }
      }
    }
    if (stationMap.size === 0) {
      edgesRef.current = [];
      stationMapRef.current = stationMap;
      hubRef.current = null;
      return;
    }

    const xs = [...stationMap.values()].map((s) => s.x);
    const ys = [...stationMap.values()].map((s) => s.y);
    let minX = Math.min(...xs);
    let maxX = Math.max(...xs);
    let minY = Math.min(...ys);
    let maxY = Math.max(...ys);

    if (landPolygons.length > 0) {
      // 并入当前城市边界：略留地铁权重，避免极端飞地挤线网
      const metroW = maxX - minX || 1;
      const metroH = maxY - minY || 1;
      const softMaxX = maxX + metroW * (cityId === "shenzhen" ? 0.42 : 0.3);
      const softMinX = minX - metroW * (cityId === "shenzhen" ? 0.28 : 0.3);
      const softMaxY = maxY + metroH * (cityId === "shenzhen" ? 0.32 : 0.3);
      const softMinY = minY - metroH * (cityId === "shenzhen" ? 0.28 : 0.3);

      for (const poly of landPolygons) {
        for (const [x, y] of poly.exterior) {
          if (x < softMinX || x > softMaxX || y < softMinY || y > softMaxY)
            continue;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
    }

    const padX = (maxX - minX) * 0.03;
    const padY = (maxY - minY) * 0.03;
    boundsRef.current = {
      minX: minX - padX,
      maxX: maxX + padX,
      minY: minY - padY,
      maxY: maxY + padY,
    };

    // 枢纽：各城换乘核心 → 否则几何中心
    const preferredHubs = [
      // 深圳
      "车公庙",
      "福田",
      "会展中心",
      "购物公园",
      "市民中心",
      // 北京
      "国贸",
      "西直门",
      "东直门",
      "宋家庄",
      "海淀黄庄",
      // 上海
      "人民广场",
      "世纪大道",
      "徐家汇",
      "静安寺",
      "南京东路",
      // 广州
      "体育西路",
      "公园前",
      "广州东站",
      "珠江新城",
      "客村",
      // 成都
      "天府广场",
      "春熙路",
      // 西安
      "小寨",
      "北大街",
      "钟楼",
      // 重庆
      "两路口",
      "红旗河沟",
      "沙坪坝",
      // 南京
      "新街口",
      "南京南站",
      "大行宫",
      // 杭州
      "武林广场",
      "火车东站",
      "钱江路",
      // 长沙
      "五一广场",
      "长沙火车站",
      "溁湾镇",
      // 青岛
      "五四广场",
      "青岛北站",
      "李村",
    ];
    let hubName: string | null = null;
    for (const n of preferredHubs) {
      if (stationMap.has(n)) {
        hubName = n;
        break;
      }
    }
    if (!hubName) {
      const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
      let best = Infinity;
      for (const [name, st] of stationMap) {
        const d = Math.hypot(st.x - cx, st.y - cy);
        if (d < best) {
          best = d;
          hubName = name;
        }
      }
    }
    const hub = stationMap.get(hubName!)!;
    hubRef.current = { name: hubName!, x: hub.x, y: hub.y };

    const adj = new Map<string, { to: string; w: number }[]>();
    const undirected: {
      a: string;
      b: string;
      ax: number;
      ay: number;
      bx: number;
      by: number;
      len: number;
    }[] = [];

    for (const line of lines) {
      for (let i = 0; i < line.stations.length - 1; i++) {
        const s1 = line.stations[i];
        const s2 = line.stations[i + 1];
        if (s1.x == null || s1.y == null || s2.x == null || s2.y == null)
          continue;
        if (!stationMap.has(s1.name) || !stationMap.has(s2.name)) continue;
        const len = Math.hypot(s2.x - s1.x, s2.y - s1.y);
        if (len <= 0) continue;
        undirected.push({
          a: s1.name,
          b: s2.name,
          ax: s1.x,
          ay: s1.y,
          bx: s2.x,
          by: s2.y,
          len,
        });
        if (!adj.has(s1.name)) adj.set(s1.name, []);
        if (!adj.has(s2.name)) adj.set(s2.name, []);
        adj.get(s1.name)!.push({ to: s2.name, w: len });
        adj.get(s2.name)!.push({ to: s1.name, w: len });
      }
    }

    const distMap = new Map<string, number>();
    distMap.set(hubName!, 0);
    const queue: { name: string; dist: number }[] = [
      { name: hubName!, dist: 0 },
    ];
    while (queue.length > 0) {
      queue.sort((a, b) => a.dist - b.dist);
      const cur = queue.shift()!;
      if (cur.dist > (distMap.get(cur.name) ?? Infinity)) continue;
      for (const { to, w } of adj.get(cur.name) ?? []) {
        const nd = cur.dist + w;
        if (nd < (distMap.get(to) ?? Infinity)) {
          distMap.set(to, nd);
          queue.push({ name: to, dist: nd });
        }
      }
    }

    for (const [name, st] of stationMap) {
      st.dist = distMap.get(name) ?? Infinity;
    }

    const edges: Edge[] = [];
    for (const e of undirected) {
      const da = distMap.get(e.a) ?? Infinity;
      const db = distMap.get(e.b) ?? Infinity;
      if (da <= db) {
        edges.push({
          ax: e.ax,
          ay: e.ay,
          bx: e.bx,
          by: e.by,
          dist: da,
          len: e.len,
        });
      } else {
        edges.push({
          ax: e.bx,
          ay: e.by,
          bx: e.ax,
          by: e.ay,
          dist: db,
          len: e.len,
        });
      }
    }
    edges.sort((a, b) => a.dist - b.dist);
    edgesRef.current = edges;
    stationMapRef.current = stationMap;
    maxEdgeDistRef.current =
      edges.length > 0
        ? Math.max(...edges.map((e) => e.dist + e.len))
        : 0;

    // 彩色通关线段：各线路几何 + 解锁距离
    const colored: ColoredSeg[] = [];
    for (const line of lines) {
      for (let i = 0; i < line.stations.length - 1; i++) {
        const s1 = line.stations[i];
        const s2 = line.stations[i + 1];
        if (s1.x == null || s1.y == null || s2.x == null || s2.y == null)
          continue;
        const d1 = distMap.get(s1.name) ?? Infinity;
        const d2 = distMap.get(s2.name) ?? Infinity;
        colored.push({
          ax: s1.x,
          ay: s1.y,
          bx: s2.x,
          by: s2.y,
          color: line.color,
          lineId: line.id,
          unlockDist: Math.max(d1, d2),
        });
      }
    }
    coloredSegsRef.current = colored;
  }, [lines, cityId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const DRAW_SPEED = 9000;
    startTimeRef.current = performance.now();
    animDoneRef.current = reducedMotion;
    const maxDist = maxEdgeDistRef.current + 800;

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
        paint(Infinity);
      }
    }

    animRef.current = requestAnimationFrame(tick);

    const onResize = () => {
      if (animDoneRef.current) paint(Infinity);
      else {
        const elapsed = (performance.now() - startTimeRef.current) / 1000;
        paint(elapsed * DRAW_SPEED);
      }
    };
    window.addEventListener("resize", onResize);

    const mo = new MutationObserver(() => {
      if (animDoneRef.current) paint(Infinity);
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

  useEffect(() => {
    if (animDoneRef.current) paint(Infinity);
  }, [theme, paint, clearedLineIds]);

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
