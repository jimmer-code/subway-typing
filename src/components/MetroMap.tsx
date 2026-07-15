"use client";

import { useRef, useEffect, useMemo } from "react";
import type { Station, MetroLine } from "@/lib/types";

export interface MetroMapHandle {
  triggerRipple: (x: number, y: number) => void;
  setMiss: (miss: boolean) => void;
}

interface MetroMapProps {
  lines: MetroLine[];
  currentLineId: string | null;
  currentStations: Station[];
  lineColor: string;
  currentStationIndex: number;
  typingProgress: number;
  onReady?: (handle: MetroMapHandle) => void;
}

/**
 * 对齐 densyatyping 游玩地图相机：
 * - 列车固定屏幕锚点，移动 world transform
 * - 位置指数平滑 λ=6：cam += (target-cam)*(1-exp(-λ·dt))
 * - 速度指数平滑 λ=8（可驱动后续效果）
 * - sticky 参考点仅在位移>40 或 zoom 比>1.08 时刷新（原版用于裁剪）
 * - 默认 zoom=2.5；开局/切站 500ms cubic ease 对焦
 * - transform 每帧用「实时 cam」，不用 sticky（原版关键）
 */
const VIEWPORT_W = 1280;
const VIEWPORT_H = 720;
const ANCHOR_Y_RATIO = 0.5;
/** densya: var hn = 2.5 */
const BASE_ZOOM = 2.5;
const CAM_LAMBDA = 6;
const VEL_LAMBDA = 8;
/** densya sticky 刷新阈值 */
const STICKY_MOVE = 40;
const ZOOM_RATIO_THRESH = 1.08;
const INTRO_MS = 500;

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function expSmooth(current: number, target: number, dt: number, lambda: number) {
  if (dt <= 0) return current;
  const k = 1 - Math.exp(-lambda * dt);
  return current + (target - current) * k;
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * densya En(): 在 t∈[0,1] 间从当前相机插值到「以点为中心、目标 zoom」
 * o = e.zoom * (a/e.zoom)^t
 */
function focusCamera(
  cam: { cx: number; cy: number; zoom: number },
  point: { x: number; y: number },
  vw: number,
  vh: number,
  t: number,
  targetZoom: number = BASE_ZOOM
): { cx: number; cy: number; zoom: number } {
  const tt = Math.max(0, Math.min(1, t));
  const zoom = cam.zoom * (targetZoom / cam.zoom) ** tt;
  // 当前点在屏幕上的位置
  const sx = vw / 2 - cam.zoom * cam.cx;
  const sy = vh / 2 - cam.zoom * cam.cy;
  const px = sx + cam.zoom * point.x;
  const py = sy + cam.zoom * point.y;
  // 向屏幕中心插值
  const nx = px + (vw / 2 - px) * tt;
  const ny = py + (vh / 2 - py) * tt;
  return {
    zoom,
    cx: point.x - (nx - vw / 2) / zoom,
    cy: point.y - (ny - vh / 2) / zoom,
  };
}

export default function MetroMap({
  lines,
  currentLineId,
  currentStations,
  lineColor,
  currentStationIndex,
  typingProgress,
  onReady,
}: MetroMapProps) {
  const worldRef = useRef<SVGGElement>(null);
  const playerRef = useRef<SVGGElement>(null);
  const playerBodyRef = useRef<SVGGElement>(null);
  const rippleLayerRef = useRef<SVGGElement>(null);

  const stationsRef = useRef(currentStations);
  const indexRef = useRef(currentStationIndex);
  const progressRef = useRef(typingProgress);
  const colorRef = useRef(lineColor);

  useEffect(() => {
    stationsRef.current = currentStations;
  }, [currentStations]);
  useEffect(() => {
    progressRef.current = typingProgress;
  }, [typingProgress]);
  useEffect(() => {
    colorRef.current = lineColor;
  }, [lineColor]);

  // 实时相机（每帧 exp smooth → 直接写 transform）
  const camX = useRef(0);
  const camY = useRef(0);
  const zoom = useRef(BASE_ZOOM);
  // sticky 参考（原版用于视口裁剪，位移大时才跳）
  const stickyX = useRef(0);
  const stickyY = useRef(0);
  const stickyZoom = useRef(BASE_ZOOM);
  const velocity = useRef(0);
  const lastFrame = useRef(0);
  const lastCamX = useRef(0);
  const lastCamY = useRef(0);
  const rafId = useRef(0);
  const initialized = useRef(false);

  // 对焦动画（开局 / 大幅跳站）
  const focusActive = useRef(false);
  const focusT0 = useRef(0);
  const focusFrom = useRef({ cx: 0, cy: 0, zoom: BASE_ZOOM });
  const focusPoint = useRef({ x: 0, y: 0 });

  // 站索引变化：若跳得远则启动对焦动画
  useEffect(() => {
    const prev = indexRef.current;
    indexRef.current = currentStationIndex;
    if (!initialized.current) return;
    const stations = stationsRef.current;
    const st = stations[currentStationIndex];
    if (st?.x == null) return;
    const dist = Math.hypot(st.x - camX.current, (st.y ?? 0) - camY.current);
    // 跳站距离大（换线路/换方向）时 cubic 对焦；邻站短距靠 exp smooth 即可
    if (dist > STICKY_MOVE || Math.abs(currentStationIndex - prev) > 1) {
      focusFrom.current = {
        cx: camX.current,
        cy: camY.current,
        zoom: zoom.current,
      };
      focusPoint.current = { x: st.x, y: st.y ?? 0 };
      focusT0.current = performance.now();
      focusActive.current = true;
    }
  }, [currentStationIndex]);

  const { allStations, allSegments, routeStationCoords } = useMemo(() => {
    const stationMap = new Map<string, { x: number; y: number }>();
    const segments: { d: string; color: string; lineId: string }[] = [];

    for (const line of lines) {
      for (let i = 0; i < line.stations.length - 1; i++) {
        const s1 = line.stations[i];
        const s2 = line.stations[i + 1];
        if (s1.x != null && s2.x != null) {
          segments.push({
            d: `M ${s1.x} ${s1.y} L ${s2.x} ${s2.y}`,
            color: line.color,
            lineId: line.id,
          });
        }
      }
      for (const s of line.stations) {
        if (s.x != null && !stationMap.has(s.name)) {
          stationMap.set(s.name, { x: s.x!, y: s.y! });
        }
      }
    }

    const allStations = [...stationMap.entries()].map(([name, coords]) => ({
      name,
      ...coords,
    }));

    const routeStationCoords: { x: number; y: number; name: string }[] = [];
    for (const s of currentStations) {
      if (s.x != null) {
        routeStationCoords.push({ x: s.x!, y: s.y!, name: s.name });
      }
    }

    return { allStations, allSegments: segments, routeStationCoords };
  }, [lines, currentStations]);

  useEffect(() => {
    function frame(now: number) {
      const dt = lastFrame.current ? (now - lastFrame.current) / 1000 : 0;
      // 限制 dt，避免切后台后一帧飞太远
      const dtc = Math.min(dt, 0.05);
      lastFrame.current = now;

      const stations = stationsRef.current;
      const currIdx = indexRef.current;
      // densya: segmentProgress 线性，不用 smoothstep
      const progress = Math.max(0, Math.min(1, progressRef.current));

      const currStation = stations[currIdx];
      const nextStation = stations[currIdx + 1];

      let targetX: number;
      let targetY: number;

      if (currStation?.x != null) {
        if (nextStation?.x != null && progress > 0) {
          targetX = lerp(currStation.x, nextStation.x, progress);
          targetY = lerp(currStation.y ?? 0, nextStation.y ?? 0, progress);
        } else {
          targetX = currStation.x;
          targetY = currStation.y ?? 0;
        }
      } else {
        targetX = camX.current;
        targetY = camY.current;
      }

      // 首帧初始化 + 开局对焦
      if (!initialized.current && currStation?.x != null) {
        camX.current = currStation.x;
        camY.current = currStation.y ?? 0;
        stickyX.current = camX.current;
        stickyY.current = camY.current;
        stickyZoom.current = BASE_ZOOM;
        zoom.current = BASE_ZOOM;
        lastCamX.current = camX.current;
        lastCamY.current = camY.current;
        initialized.current = true;
        // 从略远 zoom 飞入（对焦感）
        focusFrom.current = {
          cx: currStation.x,
          cy: currStation.y ?? 0,
          zoom: BASE_ZOOM * 0.55,
        };
        focusPoint.current = { x: currStation.x, y: currStation.y ?? 0 };
        focusT0.current = now;
        focusActive.current = true;
      }

      if (initialized.current) {
        if (focusActive.current) {
          const t = Math.min(1, (now - focusT0.current) / INTRO_MS);
          const eased = easeInOutCubic(t);
          const next = focusCamera(
            focusFrom.current,
            focusPoint.current,
            VIEWPORT_W,
            VIEWPORT_H,
            eased,
            BASE_ZOOM
          );
          // 对焦过程中仍向实时 target 微调，避免对焦结束时弹一下
          camX.current = lerp(next.cx, targetX, eased * 0.15);
          camY.current = lerp(next.cy, targetY, eased * 0.15);
          zoom.current = next.zoom;
          if (t >= 1) {
            focusActive.current = false;
            camX.current = targetX;
            camY.current = targetY;
            zoom.current = BASE_ZOOM;
          }
        } else {
          // densya Yn λ=6
          camX.current = expSmooth(camX.current, targetX, dtc, CAM_LAMBDA);
          camY.current = expSmooth(camY.current, targetY, dtc, CAM_LAMBDA);
          // 正常游玩 zoom 钉在 2.5（原版 hn）
          zoom.current = expSmooth(zoom.current, BASE_ZOOM, dtc, CAM_LAMBDA);
        }
      }

      // 速度平滑 λ=8
      const instVel =
        Math.hypot(camX.current - lastCamX.current, camY.current - lastCamY.current) /
        Math.max(dtc, 0.001);
      velocity.current = expSmooth(velocity.current, instVel, dtc, VEL_LAMBDA);
      lastCamX.current = camX.current;
      lastCamY.current = camY.current;

      // sticky 参考刷新（原版 >40 或 zoom 比超阈值）— 供裁剪用，不进 transform
      const stickyMoved = Math.hypot(
        camX.current - stickyX.current,
        camY.current - stickyY.current
      );
      const zRatio =
        stickyZoom.current === 0 ? Infinity : zoom.current / stickyZoom.current;
      if (
        stickyMoved > STICKY_MOVE ||
        zRatio > ZOOM_RATIO_THRESH ||
        zRatio < 1 / ZOOM_RATIO_THRESH
      ) {
        stickyX.current = camX.current;
        stickyY.current = camY.current;
        stickyZoom.current = zoom.current;
      }

      // ★ transform 用实时 cam + zoom（densya: Tn(liveCamera)）
      const z = zoom.current;
      const anchorY = VIEWPORT_H * ANCHOR_Y_RATIO;
      const wx = VIEWPORT_W / 2 - z * camX.current;
      const wy = anchorY - z * camY.current;

      if (worldRef.current) {
        worldRef.current.setAttribute(
          "transform",
          `translate(${wx} ${wy}) scale(${z})`
        );
      }

      if (playerRef.current) {
        playerRef.current.setAttribute(
          "transform",
          `translate(${VIEWPORT_W / 2} ${anchorY})`
        );
      }

      // 车头朝向：当前→下一站
      if (currStation?.x != null && nextStation?.x != null) {
        const dx = nextStation.x - currStation.x;
        const dy = (nextStation.y ?? 0) - (currStation.y ?? 0);
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (playerBodyRef.current) {
          playerBodyRef.current.setAttribute("transform", `rotate(${angle})`);
        }
      }

      rafId.current = requestAnimationFrame(frame);
    }

    rafId.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId.current);
  }, []);

  useEffect(() => {
    const handle: MetroMapHandle = {
      triggerRipple: (x: number, y: number) => {
        if (!rippleLayerRef.current) return;
        const ns = "http://www.w3.org/2000/svg";

        const ripple = document.createElementNS(ns, "circle");
        ripple.setAttribute("cx", String(x));
        ripple.setAttribute("cy", String(y));
        ripple.setAttribute("r", "6");
        ripple.setAttribute("fill", "none");
        ripple.setAttribute("stroke", colorRef.current);
        ripple.setAttribute("stroke-width", "2");
        ripple.setAttribute("opacity", "0.85");
        ripple.style.animation = "ripple-spread 0.6s ease-out forwards";
        rippleLayerRef.current.appendChild(ripple);

        const ripple2 = ripple.cloneNode() as SVGCircleElement;
        ripple2.style.animationDelay = "0.12s";
        rippleLayerRef.current.appendChild(ripple2);

        setTimeout(() => ripple.remove(), 800);
        setTimeout(() => ripple2.remove(), 900);
      },
      setMiss: (miss: boolean) => {
        if (playerRef.current) {
          playerRef.current.classList.toggle("miss", miss);
        }
      },
    };

    onReady?.(handle);
  }, [onReady]);

  return (
    <svg
      viewBox={`0 0 ${VIEWPORT_W} ${VIEWPORT_H}`}
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        background: "var(--map-bg)",
      }}
      aria-hidden="true"
    >
      {/* world：禁止 CSS transition，transform 仅 rAF 驱动 */}
      <g ref={worldRef} style={{ willChange: "transform" }}>
        <g>
          {allSegments.map((seg, i) => {
            const isHighlight =
              currentLineId !== null && seg.lineId === currentLineId;
            return (
              <path
                key={`seg-${i}`}
                d={seg.d}
                fill="none"
                stroke={isHighlight ? seg.color : "var(--map-border)"}
                strokeWidth={isHighlight ? "3.2" : "1.6"}
                opacity={isHighlight ? "0.95" : "0.55"}
                strokeDasharray={isHighlight ? undefined : "6 5"}
                strokeLinecap={isHighlight ? "round" : "butt"}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                shapeRendering="optimizeSpeed"
              />
            );
          })}
        </g>

        <g>
          {allStations.map((s, i) => {
            const isRoute = routeStationCoords.some((rs) => rs.name === s.name);
            const isCurrent =
              currentStations[currentStationIndex]?.name === s.name;
            return (
              <circle
                key={`sta-${i}`}
                cx={s.x}
                cy={s.y}
                r={isCurrent ? "2.6" : isRoute ? "2" : "1.1"}
                fill={
                  isCurrent
                    ? lineColor
                    : isRoute
                      ? "#fff"
                      : "var(--station-dot)"
                }
                stroke={isRoute ? lineColor : "none"}
                strokeWidth={isRoute ? "0.6" : "0"}
                vectorEffect="non-scaling-stroke"
                shapeRendering="optimizeSpeed"
              />
            );
          })}
        </g>

        <g ref={rippleLayerRef} />

        {currentStations[currentStationIndex]?.x != null && (
          <circle
            cx={currentStations[currentStationIndex].x}
            cy={currentStations[currentStationIndex].y}
            r="4"
            fill="none"
            stroke={lineColor}
            strokeWidth="1.5"
            opacity="0.5"
            style={{ animation: "pulse-ring 2s ease-in-out infinite" }}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </g>

      <g ref={playerRef} className="player">
        <circle className="player-halo" r="12" fill="#ef4444" opacity="0.16" />
        <g ref={playerBodyRef} className="player-body">
          <rect
            className="train-car"
            x="-11"
            y="-6"
            width="22"
            height="12"
            rx="4"
            fill="var(--train-car)"
            stroke="#ffffff"
            strokeWidth="1.8"
            style={{ transition: "fill 80ms ease-out" }}
          />
          <rect
            className="train-window"
            x="-6.5"
            y="-3.2"
            width="4.5"
            height="6.4"
            rx="1"
            fill="var(--train-window)"
          />
          <rect
            className="train-window"
            x="0.5"
            y="-3.2"
            width="4.5"
            height="6.4"
            rx="1"
            fill="var(--train-window)"
          />
          <circle
            className="train-headlight"
            cx="8.4"
            cy="0"
            r="1.7"
            fill="#ffe14d"
          />
        </g>
      </g>
    </svg>
  );
}
