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

const VIEWPORT_W = 1280;
const VIEWPORT_H = 720;
const ANCHOR_Y_RATIO = 0.5;
const BASE_ZOOM = 2.5;
const CAM_LAMBDA = 6;
const VEL_LAMBDA = 8;
const ZOOM_THRESHOLD = 1.08;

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

  // ALL live values stored in refs — rAF reads these, never closure props
  const stationsRef = useRef(currentStations);
  const indexRef = useRef(currentStationIndex);
  const progressRef = useRef(typingProgress);
  const colorRef = useRef(lineColor);

  useEffect(() => { stationsRef.current = currentStations; }, [currentStations]);
  useEffect(() => { indexRef.current = currentStationIndex; }, [currentStationIndex]);
  useEffect(() => { progressRef.current = typingProgress; }, [typingProgress]);
  useEffect(() => { colorRef.current = lineColor; }, [lineColor]);

  // Camera state
  const camX = useRef(0);
  const camY = useRef(0);
  const zoom = useRef(BASE_ZOOM);
  const smoothCamX = useRef(0);
  const smoothCamY = useRef(0);
  const smoothZoom = useRef(BASE_ZOOM);
  const velocity = useRef(0);
  const lastFrame = useRef(0);
  const introProgress = useRef(0);
  const introActive = useRef(true);
  const rafId = useRef<number>(0);
  const initialized = useRef(false);

  // Precompute all stations and segments (only when lines change)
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

  // ONE rAF loop — starts once, runs forever, reads everything from refs
  useEffect(() => {
    function frame(now: number) {
      const dt = lastFrame.current ? (now - lastFrame.current) / 1000 : 0;
      lastFrame.current = now;

      // Read live values from refs
      const stations = stationsRef.current;
      const currIdx = indexRef.current;
      const progress = Math.max(0, Math.min(1, progressRef.current));

      const currStation = stations[currIdx];
      const nextStation = stations[currIdx + 1];

      // Target: interpolate from current station toward next station by typing progress
      // When progress=0, train sits at current station
      // When progress=1, train arrives at next station
      let targetX: number;
      let targetY: number;

      if (currStation?.x != null) {
        if (nextStation?.x != null && progress > 0) {
          // Smoothstep easing for natural acceleration/deceleration
          const eased = progress * progress * (3 - 2 * progress);
          targetX = lerp(currStation.x, nextStation.x, eased);
          targetY = lerp(currStation.y ?? 0, nextStation.y ?? 0, eased);
        } else {
          targetX = currStation.x;
          targetY = currStation.y ?? 0;
        }
      } else {
        targetX = camX.current;
        targetY = camY.current;
      }

      // Initialize camera on first frame
      if (!initialized.current && currStation?.x != null) {
        camX.current = currStation.x;
        camY.current = currStation.y ?? 0;
        smoothCamX.current = currStation.x;
        smoothCamY.current = currStation.y ?? 0;
        initialized.current = true;
      }

      // Intro camera animation (cubic ease, 500ms)
      if (introActive.current && initialized.current) {
        introProgress.current = Math.min(1, introProgress.current + dt / 0.5);
        const eased = easeInOutCubic(introProgress.current);
        camX.current = lerp(camX.current, targetX, eased);
        camY.current = lerp(camY.current, targetY, eased);
        zoom.current = BASE_ZOOM;
        if (introProgress.current >= 1) {
          introActive.current = false;
        }
      } else if (initialized.current) {
        // Exponential smoothing — THE silky core
        camX.current = expSmooth(camX.current, targetX, dt, CAM_LAMBDA);
        camY.current = expSmooth(camY.current, targetY, dt, CAM_LAMBDA);
      }

      // Velocity smoothing
      const instVel = Math.hypot(
        camX.current - smoothCamX.current,
        camY.current - smoothCamY.current
      ) / Math.max(dt, 0.001);
      velocity.current = expSmooth(velocity.current, instVel, dt, VEL_LAMBDA);

      // Update smooth camera only when moved enough
      const moved = Math.hypot(
        camX.current - smoothCamX.current,
        camY.current - smoothCamY.current
      );
      const zoomRatio = zoom.current / smoothZoom.current;
      if (moved > 0.1 || zoomRatio > ZOOM_THRESHOLD || zoomRatio < 1 / ZOOM_THRESHOLD) {
        smoothCamX.current = camX.current;
        smoothCamY.current = camY.current;
        smoothZoom.current = zoom.current;
      }

      // Apply world transform — GPU composited
      const anchorY = VIEWPORT_H * ANCHOR_Y_RATIO;
      const wx = VIEWPORT_W / 2 - zoom.current * smoothCamX.current;
      const wy = anchorY - zoom.current * smoothCamY.current;

      if (worldRef.current) {
        worldRef.current.setAttribute(
          "transform",
          `translate(${wx} ${wy}) scale(${zoom.current})`
        );
      }

      // Player fixed at screen anchor
      if (playerRef.current) {
        playerRef.current.setAttribute(
          "transform",
          `translate(${VIEWPORT_W / 2} ${anchorY})`
        );
      }

      // Train heading — direction from current to next station
      if (currStation?.x != null && nextStation?.x != null) {
        const dx = nextStation.x - currStation.x;
        const dy = (nextStation.y ?? 0) - (currStation.y ?? 0);
        const angle = Math.atan2(dy, dx) * 180 / Math.PI;
        if (playerBodyRef.current) {
          playerBodyRef.current.setAttribute("transform", `rotate(${angle})`);
        }
      }

      rafId.current = requestAnimationFrame(frame);
    }

    rafId.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId.current);
  }, []); // Empty deps — rAF runs once for the component's lifetime

  // Expose handle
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
      style={{ width: "100%", height: "100%", display: "block", background: "var(--map-bg)" }}
      aria-hidden="true"
    >
      <g ref={worldRef}>
        {/* Line segments */}
        <g>
          {allSegments.map((seg, i) => {
            const isHighlight = currentLineId !== null && seg.lineId === currentLineId;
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

        {/* Station dots */}
        <g>
          {allStations.map((s, i) => {
            const isRoute = routeStationCoords.some((rs) => rs.name === s.name);
            const isCurrent = currentStations[currentStationIndex]?.name === s.name;
            return (
              <circle
                key={`sta-${i}`}
                cx={s.x}
                cy={s.y}
                r={isCurrent ? "2.6" : isRoute ? "2" : "1.1"}
                fill={isCurrent ? lineColor : isRoute ? "#fff" : "var(--station-dot)"}
                stroke={isRoute ? lineColor : "none"}
                strokeWidth={isRoute ? "0.6" : "0"}
                vectorEffect="non-scaling-stroke"
                shapeRendering="optimizeSpeed"
              />
            );
          })}
        </g>

        {/* Ripple layer */}
        <g ref={rippleLayerRef} />

        {/* Current station pulse */}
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

      {/* Player — 固定屏幕中心；transform 仅由 rAF 驱动，禁止 CSS transition 抢手感 */}
      <g ref={playerRef} className="player">
        <circle className="player-halo" r="12" fill="#ef4444" opacity="0.16" />
        <g ref={playerBodyRef} className="player-body">
          <rect
            className="train-car"
            x="-11" y="-6" width="22" height="12" rx="4"
            fill="var(--train-car)" stroke="#ffffff" strokeWidth="1.8"
            style={{ transition: "fill 80ms ease-out" }}
          />
          <rect className="train-window" x="-6.5" y="-3.2" width="4.5" height="6.4" rx="1" fill="var(--train-window)" />
          <rect className="train-window" x="0.5" y="-3.2" width="4.5" height="6.4" rx="1" fill="var(--train-window)" />
          <circle className="train-headlight" cx="8.4" cy="0" r="1.7" fill="#ffe14d" />
        </g>
      </g>
    </svg>
  );
}
