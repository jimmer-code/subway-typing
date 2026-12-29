"use client";

import { useRef, useEffect, useMemo, memo } from "react";
import type { CSSProperties, RefObject } from "react";
import type { TransferRoute } from "@/lib/transfer-route";
import type { CityMapScene, Station, MetroLine } from "@/lib/types";
import {
  pkJourneyPosition,
  type PkOpponentView,
} from "@/lib/pk-types";
import {
  prepareMapPath,
  sampleMapPath,
} from "@/lib/map-path";

export interface MetroMapHandle {
  triggerRipple: (x: number, y: number) => void;
  setMiss: (miss: boolean) => void;
}

interface MetroMapProps {
  lines: MetroLine[];
  mapScene?: CityMapScene;
  currentLineId: string | null;
  legs?: TransferRoute["legs"];
  currentStations: Station[];
  lineColor: string;
  currentStationIndex: number;
  typingProgressRef: RefObject<number>;
  pkOpponent?: PkOpponentView;
  onReady?: (handle: MetroMapHandle) => void;
}

interface ScreenLabel {
  id: string;
  text: string;
  kind: "input" | "landmark";
  anchor: "player" | "world";
  x: number;
  y: number;
}

interface LabelNode {
  node: SVGGElement;
  x: number;
  y: number;
  width: number;
  priority: number;
  anchor: "player" | "world";
}

/**
 * 对齐 densyatyping 游玩地图相机：
 * - 列车固定屏幕锚点，移动 world transform
 * - 位置指数平滑 λ=7：cam += (target-cam)*(1-exp(-λ·dt))
 * - 按当前站段长度动态缩放，让不同城市保持接近的视觉跨度
 * - SVG viewBox 跟随容器比例，竖屏不再出现地图只挤在中间一条的情况
 * - 开局/大幅跳站使用短促对焦；减少动态模式下直接定位
 */
const VIEWPORT_W = 1280;
const VIEWPORT_H = 720;
const ANCHOR_Y_RATIO = 0.5;
const TARGET_LEG_SPAN = 300;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.9;
const CAM_LAMBDA = 7;
const ZOOM_LAMBDA = 0.9;
const ZOOM_DEAD_ZONE = 0.1;
const ZOOM_MAX_IDLE_STEP = 0.2;
const CAMERA_IDLE_MS = 1000;
const CRUISE_LOOKAHEAD_LEGS = 3;
const CRUISE_ANCHOR_Y_RATIO = 0.38;
const INTRO_MS = 420;
/** 打字超快时视觉旅程最多追赶的站数/秒，避免后半段镜头高速扫图导致 SVG 大面积重绘掉帧 */
const MAX_JOURNEY_CATCHUP_PER_SEC = 2.8;

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function expSmooth(current: number, target: number, dt: number, lambda: number) {
  if (dt <= 0) return current;
  const k = 1 - Math.exp(-lambda * dt);
  return current + (target - current) * k;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function getCruiseZoom(stations: Station[], startIndex: number) {
  const distances: number[] = [];
  const endIndex = Math.min(
    stations.length - 1,
    startIndex + CRUISE_LOOKAHEAD_LEGS
  );
  for (let index = startIndex; index < endIndex; index += 1) {
    const current = stations[index];
    const next = stations[index + 1];
    if (current?.x == null || next?.x == null) continue;
    const distance = Math.hypot(
      next.x - current.x,
      (next.y ?? 0) - (current.y ?? 0)
    );
    if (distance >= 1) distances.push(distance);
  }
  if (distances.length === 0) return undefined;
  distances.sort((a, b) => a - b);
  const median = distances[Math.floor(distances.length / 2)];
  return clamp(TARGET_LEG_SPAN / median, MIN_ZOOM, MAX_ZOOM);
}

function getCruiseAnchor(viewportHeight: number) {
  return {
    x: VIEWPORT_W / 2,
    y: viewportHeight * CRUISE_ANCHOR_Y_RATIO,
  };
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
  t: number,
  targetZoom: number
): { cx: number; cy: number; zoom: number } {
  const tt = Math.max(0, Math.min(1, t));
  const zoom = cam.zoom * (targetZoom / cam.zoom) ** tt;
  return {
    zoom,
    cx: lerp(cam.cx, point.x, tt),
    cy: lerp(cam.cy, point.y, tt),
  };
}

function MetroMapInner({
  lines,
  mapScene,
  currentLineId,
  legs,
  currentStations,
  lineColor,
  currentStationIndex,
  typingProgressRef,
  pkOpponent,
  onReady,
}: MetroMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const playerRef = useRef<SVGGElement>(null);
  const playerBodyRef = useRef<SVGGElement>(null);
  const opponentRef = useRef<SVGGElement>(null);
  const opponentBodyRef = useRef<SVGGElement>(null);
  const opponentEdgeRef = useRef<SVGGElement>(null);
  const opponentEdgeArrowRef = useRef<SVGGElement>(null);
  const opponentEdgeTextRef = useRef<SVGTextElement>(null);
  const rippleLayerRef = useRef<SVGGElement>(null);
  const labelNodesRef = useRef(new Map<string, LabelNode>());

  const stationsRef = useRef(currentStations);
  const indexRef = useRef(currentStationIndex);
  const opponentProgressRef = useRef(pkOpponent?.progress);
  const visualJourneyRef = useRef(currentStationIndex);
  const opponentJourneyRef = useRef(0);
  const opponentJourneyInitializedRef = useRef(false);
  const lastTypingChangeRef = useRef(0);
  const zoomRetargetedForIdleRef = useRef(false);
  const viewportHeightRef = useRef(VIEWPORT_H);
  const screenScaleRef = useRef(1);
  const reducedMotionRef = useRef(false);
  const prevProgressRef = useRef(0);

  useEffect(() => {
    stationsRef.current = currentStations;
  }, [currentStations]);
  useEffect(() => {
    opponentProgressRef.current = pkOpponent?.progress;
  }, [pkOpponent?.progress]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      reducedMotionRef.current = media.matches;
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const updateViewBox = (width: number, height: number) => {
      if (width <= 0 || height <= 0) return;
      const viewportHeight = VIEWPORT_W * (height / width);
      viewportHeightRef.current = viewportHeight;
      screenScaleRef.current = VIEWPORT_W / width;
      svg.setAttribute("viewBox", `0 0 ${VIEWPORT_W} ${viewportHeight}`);
    };

    const initialRect = svg.getBoundingClientRect();
    updateViewBox(initialRect.width, initialRect.height);

    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      updateViewBox(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  // 实时相机（每帧 exp smooth → 直接写 transform）
  const camX = useRef(0);
  const camY = useRef(0);
  const zoom = useRef(MAX_ZOOM);
  const zoomTarget = useRef(MAX_ZOOM);
  const anchorX = useRef(VIEWPORT_W / 2);
  const anchorY = useRef(VIEWPORT_H * ANCHOR_Y_RATIO);
  const lastFrame = useRef(0);
  const rafId = useRef(0);
  const initialized = useRef(false);

  // 对焦动画（开局 / 大幅跳站）
  const focusActive = useRef(false);
  const focusT0 = useRef(0);
  const focusFrom = useRef({ cx: 0, cy: 0, zoom: MAX_ZOOM });
  const focusPoint = useRef({ x: 0, y: 0 });
  const focusZoom = useRef(MAX_ZOOM);

  // 站索引变化：若跳得远则启动对焦动画
  useEffect(() => {
    const prev = indexRef.current;
    indexRef.current = currentStationIndex;
    lastTypingChangeRef.current = performance.now();
    zoomRetargetedForIdleRef.current = false;
    if (currentStationIndex !== prev + 1) {
      visualJourneyRef.current = currentStationIndex;
    }
    if (!initialized.current) return;
    const stations = stationsRef.current;
    const st = stations[currentStationIndex];
    if (st?.x == null) return;
    if (reducedMotionRef.current) {
      camX.current = st.x;
      camY.current = st.y ?? 0;
      zoom.current = zoomTarget.current;
      focusActive.current = false;
      return;
    }
    // 连续到站保持巡航；只有跨站跳转/重开进度时才重新对焦。
    if (Math.abs(currentStationIndex - prev) > 1) {
      focusFrom.current = {
        cx: camX.current,
        cy: camY.current,
        zoom: zoom.current,
      };
      focusPoint.current = { x: st.x, y: st.y ?? 0 };
      focusZoom.current = zoomTarget.current;
      focusT0.current = performance.now();
      focusActive.current = true;
    }
  }, [currentStationIndex]);

  const { allStations, allSegments, routeSegments, routeIndexByName } =
    useMemo(() => {
      const stationMap = new Map<string, { x: number; y: number }>();
      const segments: { d: string; lineId: string }[] = [];
      const pathsByLine = new Map<string, string[]>();

      for (const line of lines) {
        const scenePaths = mapScene?.lineSegments[line.id];
        const linePaths =
          scenePaths?.length === line.stations.length - 1
            ? scenePaths
            : line.segments?.length === line.stations.length - 1
              ? line.segments
              : undefined;
        if (linePaths) pathsByLine.set(line.id, linePaths);

        for (let index = 0; index < line.stations.length - 1; index++) {
          const start = line.stations[index];
          const end = line.stations[index + 1];
          if (start.x != null && end.x != null) {
            segments.push({
              d:
                linePaths?.[index] ??
                `M ${start.x} ${start.y ?? 0} L ${end.x} ${end.y ?? 0}`,
              lineId: line.id,
            });
          }
        }
        for (const station of line.stations) {
          if (station.x != null && !stationMap.has(station.name)) {
            stationMap.set(station.name, {
              x: station.x,
              y: station.y ?? 0,
            });
          }
        }
      }

      const allStations = [...stationMap.entries()].map(([name, coords]) => ({
        name,
        ...coords,
      }));
      const routeStationCoords = currentStations
        .filter((station) => station.x != null)
        .map((station) => ({
          x: station.x as number,
          y: station.y ?? 0,
          name: station.name,
        }));

      const currentLine = lines.find((line) => line.id === currentLineId);
      const routeSegments = routeStationCoords.slice(0, -1).map((station, index) => {
        const next = routeStationCoords[index + 1];
        const line = legs?.find(leg => index < leg.endIndex)?.line ?? currentLine;
        // Compare pairs, since a branch or ring can visit the same station twice.
        const segmentIndex = line?.stations.findIndex((stop, i, stops) => {
          const other = stops[i + 1];
          return (stop.name === station.name && other?.name === next.name) ||
            (stop.name === next.name && other?.name === station.name);
        }) ?? -1;
        const reverse = line?.stations[segmentIndex]?.name === next.name;
        const fallback = `M ${station.x} ${station.y} L ${next.x} ${next.y}`;
        const path = line && pathsByLine.get(line.id)?.[segmentIndex];
        const prepared = (path && prepareMapPath(path, reverse)) || prepareMapPath(fallback);
        return { d: path ?? fallback, index, prepared, line };
      });
      const routeIndexByName = new Map<string, number>();
      routeStationCoords.forEach((station, index) => {
        if (!routeIndexByName.has(station.name)) {
          routeIndexByName.set(station.name, index);
        }
      });

      return {
        allStations,
        allSegments: segments,
        routeSegments,
        routeIndexByName,
      };
    }, [lines, currentLineId, currentStations, mapScene, legs]);

  const routeSegmentsRef = useRef(routeSegments);
  useEffect(() => {
    routeSegmentsRef.current = routeSegments;
  }, [routeSegments]);

  const screenLabels = useMemo<ScreenLabel[]>(() => {
    const labels: ScreenLabel[] = [];
    const current = currentStations[currentStationIndex];
    if (current) {
      labels.push({
        id: `input-${current.name}`,
        text: `开往 · ${current.name}`,
        kind: "input",
        anchor: "player",
        x: 0,
        y: 0,
      });
    }

    const next = currentStations[currentStationIndex + 1];
    if (current?.x != null && mapScene) {
      const nearby = [...mapScene.landmarks]
        .map((landmark) => ({
          landmark,
          distance: Math.hypot(
            landmark.x - current.x!,
            landmark.y - (current.y ?? 0)
          ),
        }))
        .filter(({ landmark, distance }) => {
          if (distance >= 1200) return false;
          if (
            landmark.id === current.name ||
            landmark.name === current.name ||
            landmark.id === next?.name ||
            landmark.name === next?.name
          ) {
            return false;
          }

          const nextDistance =
            next?.x != null
              ? Math.hypot(
                  landmark.x - next.x,
                  landmark.y - (next.y ?? 0)
                )
              : Number.POSITIVE_INFINITY;
          return distance >= 90 && nextDistance >= 90;
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 2);
      for (const { landmark } of nearby) {
        labels.push({
          id: `landmark-${landmark.id}`,
          text: landmark.name,
          kind: "landmark",
          anchor: "world",
          x: landmark.x,
          y: landmark.y,
        });
      }
    }
    return labels;
  }, [currentStationIndex, currentStations, mapScene]);

  useEffect(() => {
    function frame(now: number) {
      const dt = lastFrame.current ? (now - lastFrame.current) / 1000 : 0;
      // 限制 dt，避免切后台后一帧飞太远
      const dtc = Math.min(dt, 0.05);
      lastFrame.current = now;

      const stations = stationsRef.current;
      const currIdx = indexRef.current;
      // densya: segmentProgress 线性，不用 smoothstep
      const rawProgress = typingProgressRef.current ?? 0;
      const progress = Math.max(0, Math.min(1, rawProgress));
      if (rawProgress !== prevProgressRef.current) {
        prevProgressRef.current = rawProgress;
        lastTypingChangeRef.current = now;
        zoomRetargetedForIdleRef.current = false;
      }
      // 语义对齐站牌「开往 · 当前站」：
      // - 打第 0 站时列车停在起点（打完才出发）
      // - 打第 k 站时在段 (k-1)→k 上驶向第 k 站
      // 旧逻辑 journey = k + progress 会让车提前开向 k+1，和文案错一站
      const journeyTarget = currIdx <= 0 ? 0 : currIdx - 1 + progress;
      if (reducedMotionRef.current) {
        visualJourneyRef.current = journeyTarget;
      } else {
        // 先指数平滑，再限制单帧最大追赶距离。
        // 快速连打时 journeyTarget 会突然领先很多站；若不限速，镜头会沿整城 SVG
        // 高速平移，后半段路径上节点密集时极易掉帧。
        const smoothed = expSmooth(
          visualJourneyRef.current,
          journeyTarget,
          dtc,
          CAM_LAMBDA
        );
        const maxStep = MAX_JOURNEY_CATCHUP_PER_SEC * dtc;
        const delta = smoothed - visualJourneyRef.current;
        visualJourneyRef.current +=
          Math.abs(delta) <= maxStep
            ? delta
            : Math.sign(delta) * maxStep;
      }
      if (Math.abs(visualJourneyRef.current - journeyTarget) < 0.0001) {
        visualJourneyRef.current = journeyTarget;
      }

      const currStation = stations[currIdx];
      const prevStation = currIdx > 0 ? stations[currIdx - 1] : undefined;
      const nextStation = stations[currIdx + 1];
      const routeSegments = routeSegmentsRef.current;
      // 驶向当前输入站的那一段（第一站无前段，停在本站）
      const approachSegIdx = currIdx > 0 ? currIdx - 1 : -1;
      const activePath =
        approachSegIdx >= 0
          ? routeSegments[approachSegIdx]?.prepared
          : undefined;
      const pathSample = activePath
        ? sampleMapPath(activePath, progress)
        : undefined;
      const routeEnd = routeSegments.length;
      const visualJourney = clamp(visualJourneyRef.current, 0, routeEnd);
      const visualSegmentIndex = Math.min(
        Math.floor(visualJourney),
        Math.max(0, routeEnd - 1)
      );
      const visualProgress =
        routeEnd === 0
          ? 0
          : visualJourney >= routeEnd
            ? 1
            : visualJourney - visualSegmentIndex;
      const visualCurrentStation = stations[visualSegmentIndex] ?? currStation;
      const visualNextStation =
        stations[visualSegmentIndex + 1] ?? nextStation;
      const visualPath = routeSegments[visualSegmentIndex]?.prepared;
      const visualPathSample = visualPath
        ? sampleMapPath(visualPath, visualProgress)
        : undefined;
      const candidateZoom = getCruiseZoom(stations, currIdx);
      if (candidateZoom !== undefined && !initialized.current) {
        zoomTarget.current = candidateZoom;
      } else if (
        candidateZoom !== undefined &&
        now - lastTypingChangeRef.current >= CAMERA_IDLE_MS &&
        !zoomRetargetedForIdleRef.current
      ) {
        const relativeChange =
          Math.abs(candidateZoom - zoomTarget.current) / zoomTarget.current;
        if (relativeChange >= ZOOM_DEAD_ZONE) {
          zoomTarget.current = clamp(
            candidateZoom,
            zoomTarget.current * (1 - ZOOM_MAX_IDLE_STEP),
            zoomTarget.current * (1 + ZOOM_MAX_IDLE_STEP)
          );
        }
        zoomRetargetedForIdleRef.current = true;
      }
      const targetZoom = zoomTarget.current;
      const viewportHeight = viewportHeightRef.current;
      const targetAnchor = getCruiseAnchor(viewportHeight);

      let targetX: number;
      let targetY: number;

      if (currStation?.x != null) {
        if (pathSample) {
          targetX = pathSample.x;
          targetY = pathSample.y;
        } else if (
          prevStation?.x != null &&
          approachSegIdx >= 0 &&
          progress > 0
        ) {
          // 无 OSM 曲线时：在上站→当前站直线上插值
          targetX = lerp(prevStation.x, currStation.x, progress);
          targetY = lerp(prevStation.y ?? 0, currStation.y ?? 0, progress);
        } else {
          // 第一站或 progress=0：停在当前输入站（尚未出发 / 刚到站）
          targetX = currStation.x;
          targetY = currStation.y ?? 0;
        }
      } else {
        targetX = camX.current;
        targetY = camY.current;
      }

      const visualTargetX =
        visualPathSample?.x ??
        (visualCurrentStation?.x != null && visualNextStation?.x != null
          ? lerp(
              visualCurrentStation.x,
              visualNextStation.x,
              visualProgress
            )
          : targetX);
      const visualTargetY =
        visualPathSample?.y ??
        (visualCurrentStation?.x != null && visualNextStation?.x != null
          ? lerp(
              visualCurrentStation.y ?? 0,
              visualNextStation.y ?? 0,
              visualProgress
            )
          : targetY);

      // 首帧初始化 + 开局对焦
      if (!initialized.current && currStation?.x != null) {
        camX.current = currStation.x;
        camY.current = currStation.y ?? 0;
        zoom.current = reducedMotionRef.current ? targetZoom : targetZoom * 0.78;
        anchorX.current = targetAnchor.x;
        anchorY.current = targetAnchor.y;
        initialized.current = true;
        // 从略远视角轻微聚焦，避免开局突然放大。
        focusFrom.current = {
          cx: currStation.x,
          cy: currStation.y ?? 0,
          zoom: zoom.current,
        };
        focusPoint.current = { x: currStation.x, y: currStation.y ?? 0 };
        focusZoom.current = targetZoom;
        focusT0.current = now;
        focusActive.current = !reducedMotionRef.current;
      }

      if (initialized.current) {
        if (reducedMotionRef.current) {
          camX.current = visualTargetX;
          camY.current = visualTargetY;
          zoom.current = targetZoom;
          anchorX.current = targetAnchor.x;
          anchorY.current = targetAnchor.y;
          focusActive.current = false;
        } else if (focusActive.current) {
          const t = Math.min(1, (now - focusT0.current) / INTRO_MS);
          const eased = easeInOutCubic(t);
          const next = focusCamera(
            focusFrom.current,
            focusPoint.current,
            eased,
            focusZoom.current
          );
          // 对焦过程中仍向实时 target 微调，避免对焦结束时弹一下
          camX.current = lerp(next.cx, visualTargetX, eased * 0.15);
          camY.current = lerp(next.cy, visualTargetY, eased * 0.15);
          zoom.current = next.zoom;
          if (t >= 1) {
            focusActive.current = false;
            camX.current = visualTargetX;
            camY.current = visualTargetY;
            zoom.current = targetZoom;
          }
        } else {
          // 视觉进度本身已经平滑；镜头锁定同一个轨道采样点，避免二次缓动
          // 让列车相对镜头先前冲再回摆。
          camX.current = visualTargetX;
          camY.current = visualTargetY;
          zoom.current = expSmooth(zoom.current, targetZoom, dtc, ZOOM_LAMBDA);
        }

        if (!reducedMotionRef.current) {
          anchorX.current = expSmooth(
            anchorX.current,
            targetAnchor.x,
            dtc,
            CAM_LAMBDA
          );
          anchorY.current = expSmooth(
            anchorY.current,
            targetAnchor.y,
            dtc,
            CAM_LAMBDA
          );
        }
      }

      const z = zoom.current;
      const cameraAnchorX = anchorX.current;
      const cameraAnchorY = anchorY.current;
      const wx = cameraAnchorX - z * camX.current;
      const wy = cameraAnchorY - z * camY.current;
      // 输入进度按键跳变，列车显示进度逐帧追赶；显示点仍从轨道取样。
      // 这样既不会因镜头滞后漂离线路，也不会每输入一个字符就瞬移。
      const playerX = wx + z * visualTargetX;
      const playerY = wy + z * visualTargetY;

      // CSS transform 走合成层，比每帧改 SVG transform 属性更省主线程样式计算
      if (worldRef.current) {
        worldRef.current.style.transform = `translate3d(${wx}px, ${wy}px, 0) scale(${z})`;
      }

      const opponentProgress = opponentProgressRef.current;
      if (opponentProgress && routeEnd > 0) {
        const opponentJourneyTarget = clamp(
          pkJourneyPosition(opponentProgress),
          0,
          routeEnd
        );
        if (
          !opponentJourneyInitializedRef.current ||
          opponentJourneyTarget < opponentJourneyRef.current - 0.25
        ) {
          opponentJourneyRef.current = opponentJourneyTarget;
          opponentJourneyInitializedRef.current = true;
        } else if (reducedMotionRef.current) {
          opponentJourneyRef.current = opponentJourneyTarget;
        } else {
          opponentJourneyRef.current = expSmooth(
            opponentJourneyRef.current,
            opponentJourneyTarget,
            dtc,
            9
          );
        }

        const opponentJourney = clamp(
          opponentJourneyRef.current,
          0,
          routeEnd
        );
        const opponentSegmentIndex = Math.min(
          Math.floor(opponentJourney),
          routeEnd - 1
        );
        const opponentSegmentProgress =
          opponentJourney >= routeEnd
            ? 1
            : opponentJourney - opponentSegmentIndex;
        const opponentStation = stations[opponentSegmentIndex];
        const opponentNextStation = stations[opponentSegmentIndex + 1];
        const opponentPath = routeSegments[opponentSegmentIndex]?.prepared;
        const opponentPathSample = opponentPath
          ? sampleMapPath(opponentPath, opponentSegmentProgress)
          : undefined;
        const opponentWorldX =
          opponentPathSample?.x ??
          (opponentStation?.x != null && opponentNextStation?.x != null
            ? lerp(
                opponentStation.x,
                opponentNextStation.x,
                opponentSegmentProgress
              )
            : undefined);
        const opponentWorldY =
          opponentPathSample?.y ??
          (opponentStation?.x != null && opponentNextStation?.x != null
            ? lerp(
                opponentStation.y ?? 0,
                opponentNextStation.y ?? 0,
                opponentSegmentProgress
              )
            : undefined);

        if (opponentWorldX !== undefined && opponentWorldY !== undefined) {
          const opponentX = wx + z * opponentWorldX;
          const opponentY = wy + z * opponentWorldY;
          const overlayScale = screenScaleRef.current;
          const safeLeft = 64 * overlayScale;
          const safeRight = VIEWPORT_W - 64 * overlayScale;
          const safeTop = 150 * overlayScale;
          const safeBottom = Math.max(
            safeTop + 80 * overlayScale,
            viewportHeight - 350 * overlayScale
          );
          const isOnScreen =
            opponentX >= safeLeft &&
            opponentX <= safeRight &&
            opponentY >= safeTop &&
            opponentY <= safeBottom;

          if (opponentRef.current) {
            opponentRef.current.dataset.state = isOnScreen
              ? "visible"
              : "offscreen";
            opponentRef.current.style.opacity = isOnScreen ? "1" : "0";
            if (isOnScreen) {
              opponentRef.current.style.transform = `translate3d(${opponentX}px, ${opponentY}px, 0) scale(${screenScaleRef.current})`;
            }
          }

          const opponentAngle =
            opponentPathSample?.angle ??
            (opponentStation?.x != null && opponentNextStation?.x != null
              ? (Math.atan2(
                  (opponentNextStation.y ?? 0) -
                    (opponentStation.y ?? 0),
                  opponentNextStation.x - opponentStation.x
                ) *
                  180) /
                Math.PI
              : 0);
          if (opponentBodyRef.current) {
            opponentBodyRef.current.style.transform = `rotate(${opponentAngle}deg)`;
          }

          if (opponentEdgeRef.current) {
            opponentEdgeRef.current.style.opacity = isOnScreen ? "0" : "1";
            opponentEdgeRef.current.dataset.state = isOnScreen
              ? "hidden"
              : "visible";
            if (!isOnScreen) {
              const dx = opponentX - playerX;
              const dy = opponentY - playerY;
              let edgeScale = 1;
              if (dx > 0) {
                edgeScale = Math.min(
                  edgeScale,
                  (safeRight - playerX) / dx
                );
              } else if (dx < 0) {
                edgeScale = Math.min(
                  edgeScale,
                  (safeLeft - playerX) / dx
                );
              }
              if (dy > 0) {
                edgeScale = Math.min(
                  edgeScale,
                  (safeBottom - playerY) / dy
                );
              } else if (dy < 0) {
                edgeScale = Math.min(
                  edgeScale,
                  (safeTop - playerY) / dy
                );
              }
              const edgeX = playerX + dx * Math.max(0, edgeScale);
              const edgeY = playerY + dy * Math.max(0, edgeScale);
              opponentEdgeRef.current.style.transform = `translate3d(${edgeX}px, ${edgeY}px, 0) scale(${screenScaleRef.current})`;
              if (opponentEdgeArrowRef.current) {
                const direction =
                  (Math.atan2(dy, dx) * 180) / Math.PI;
                opponentEdgeArrowRef.current.style.transform = `rotate(${direction}deg)`;
              }
              if (opponentEdgeTextRef.current) {
                const gap = opponentJourneyTarget - journeyTarget;
                opponentEdgeTextRef.current.textContent =
                  Math.abs(gap) < 0.15
                    ? "并驾齐驱"
                    : gap > 0
                      ? `领先 ${Math.abs(gap).toFixed(1)} 站`
                      : `落后 ${Math.abs(gap).toFixed(1)} 站`;
              }
            }
          }
        }
      } else {
        opponentJourneyInitializedRef.current = false;
        if (opponentRef.current) {
          opponentRef.current.dataset.state = "waiting";
          opponentRef.current.style.opacity = "0";
        }
        if (opponentEdgeRef.current) {
          opponentEdgeRef.current.dataset.state = "hidden";
          opponentEdgeRef.current.style.opacity = "0";
        }
      }

      const placedLabels: {
        left: number;
        right: number;
        top: number;
        bottom: number;
      }[] = [];
      const labelScale = screenScaleRef.current;
      const labelNodes = [...labelNodesRef.current.values()].sort(
        (a, b) => b.priority - a.priority
      );

      for (const { node, x, y, width, anchor } of labelNodes) {
        const followsPlayer = anchor === "player";
        const screenX = followsPlayer ? playerX : wx + z * x;
        const screenY = followsPlayer ? playerY : wy + z * y;
        const box = followsPlayer
          ? {
              left: screenX - (width * labelScale) / 2,
              right: screenX + (width * labelScale) / 2,
              top: screenY + 6 * labelScale,
              bottom: screenY + 39 * labelScale,
            }
          : {
              left: screenX - (width * labelScale) / 2,
              right: screenX + (width * labelScale) / 2,
              top: screenY - 35 * labelScale,
              bottom: screenY - labelScale,
            };
        const inView =
          box.left > 42 &&
          box.right < VIEWPORT_W - 42 &&
          box.top > 82 &&
          box.bottom < viewportHeight - 145;
        const collisionPadding = 7 * labelScale;
        const collides = placedLabels.some(
          (placed) =>
            box.left - collisionPadding < placed.right &&
            box.right + collisionPadding > placed.left &&
            box.top - collisionPadding < placed.bottom &&
            box.bottom + collisionPadding > placed.top
        );
        const isVisible = inView && !collides;

        node.style.display = isVisible ? "block" : "none";
        if (isVisible) {
          placedLabels.push(box);
          node.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) scale(${labelScale})`;
        }
      }

      if (playerRef.current) {
        playerRef.current.style.transform = `translate3d(${playerX}px, ${playerY}px, 0) scale(${screenScaleRef.current})`;
      }

      // 车头沿实际轨道切线转向；旧城市继续用站间直线。
      if (visualCurrentStation?.x != null && visualNextStation?.x != null) {
        const angle =
          visualPathSample?.angle ??
          (Math.atan2(
            (visualNextStation.y ?? 0) - (visualCurrentStation.y ?? 0),
            visualNextStation.x - visualCurrentStation.x
          ) *
            180) /
            Math.PI;
        if (playerBodyRef.current) {
          playerBodyRef.current.style.transform = `rotate(${angle}deg)`;
        }
      }

      rafId.current = requestAnimationFrame(frame);
    }

    rafId.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId.current);
  }, [typingProgressRef]);

  useEffect(() => {
    const handle: MetroMapHandle = {
      triggerRipple: (x: number, y: number) => {
        if (!rippleLayerRef.current || reducedMotionRef.current) return;
        const ns = "http://www.w3.org/2000/svg";

        const ripple = document.createElementNS(ns, "circle");
        ripple.setAttribute("cx", String(x));
        ripple.setAttribute("cy", String(y));
        ripple.setAttribute("r", "7");
        ripple.setAttribute("fill", "none");
        ripple.setAttribute("stroke", "var(--active-route-visible)");
        ripple.setAttribute("stroke-width", "2.2");
        ripple.setAttribute("vector-effect", "non-scaling-stroke");
        ripple.setAttribute("class", "map-arrival-ripple");
        rippleLayerRef.current.appendChild(ripple);

        setTimeout(() => ripple.remove(), 550);
      },
      setMiss: (miss: boolean) => {
        if (playerRef.current) {
          playerRef.current.classList.toggle("miss", miss);
        }
      },
    };

    onReady?.(handle);
  }, [onReady]);

  // 静态底图层：与 currentStationIndex 无关。useMemo 保持同一 React 元素引用，
  // 站间推进时父组件 re-render 可跳过 ~400 段线网 + 水系道路 的 reconcile。
  const staticWorld = useMemo(
    () => (
      <>
        {mapScene && (
          <g className="map-city-context">
            <g className="map-context-water">
              {mapScene.water.map((path, index) => (
                <path
                  key={`water-${index}`}
                  d={path}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                  shapeRendering="optimizeSpeed"
                />
              ))}
            </g>
            <g className="map-context-roads">
              {mapScene.roads.map((path, index) => (
                <path
                  key={`road-${index}`}
                  d={path}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                  shapeRendering="optimizeSpeed"
                />
              ))}
            </g>
          </g>
        )}

        <g className="map-network">
          {allSegments.map((seg, i) => {
            const isCurrentLine =
              currentLineId !== null && seg.lineId === currentLineId;
            return (
              <path
                key={`seg-${i}`}
                d={seg.d}
                fill="none"
                stroke="var(--map-border)"
                strokeWidth={isCurrentLine ? "1.7" : "1.1"}
                opacity={isCurrentLine ? "0.55" : "0.32"}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                shapeRendering="optimizeSpeed"
              />
            );
          })}
        </g>

        <g className="map-station-base">
          {allStations.map((s, i) => {
            if (routeIndexByName.has(s.name)) return null;
            return (
              <circle
                key={`sta-${i}`}
                cx={s.x}
                cy={s.y}
                r="1"
                fill="var(--station-dot)"
                opacity="0.6"
                vectorEffect="non-scaling-stroke"
                shapeRendering="optimizeSpeed"
              />
            );
          })}
        </g>
      </>
    ),
    [allSegments, allStations, currentLineId, mapScene, routeIndexByName]
  );

  const routeStationDots = useMemo(
    () =>
      currentStations
        .map((station, index) =>
          station.x != null
            ? {
                index,
                name: station.name,
                x: station.x,
                y: station.y ?? 0,
              }
            : null
        )
        .filter((station): station is NonNullable<typeof station> =>
          Boolean(station)
        ),
    [currentStations]
  );

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${VIEWPORT_W} ${VIEWPORT_H}`}
      preserveAspectRatio="xMidYMid meet"
      data-testid="metro-game-map"
      className="game-metro-map"
      style={
        {
          width: "100%",
          height: "100%",
          display: "block",
          background: "var(--map-bg)",
          "--active-route-color": lineColor,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      {/* world：禁止 CSS transition，transform 仅 rAF 驱动 */}
      <g ref={worldRef} className="map-world">
        {staticWorld}

        <g className="map-active-route">
          {routeSegments.map((segment) => {
            const approach = Math.max(0, currentStationIndex - 1);
            const isCompleted = segment.index < approach;
            const isCurrent = segment.index === approach;
            const opacity = isCompleted ? 0.42 : isCurrent ? 1 : 0.72;
            return (
              <g
                key={`route-${segment.index}`}
                opacity={opacity}
                data-line-id={segment.line?.id}
                data-route-index={segment.index}
                data-route-current={isCurrent ? "true" : undefined}
              >
                <path
                  d={segment.d}
                  fill="none"
                  stroke="var(--map-bg)"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={segment.d}
                  fill="none"
                  stroke={legs ? segment.line?.color : "var(--active-route-visible)"}
                  strokeWidth={isCurrent ? "4" : "3.4"}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </g>

        <g className="map-route-stations">
          {routeStationDots.map((s) => {
            const isCompleted = s.index < currentStationIndex;
            const isNext = s.index === currentStationIndex + 1;
            const isRouteCurrent = s.index === currentStationIndex;
            const leg = legs?.find(item => s.index <= item.endIndex);
            const transfer = leg && leg.endIndex === s.index && s.index < currentStations.length - 1;
            const color = leg?.line.color ?? "var(--active-route-visible)";
            return (
              <circle
                key={`route-sta-${s.index}-${s.name}`}
                cx={s.x}
                cy={s.y}
                data-interchange={transfer ? s.name : undefined}
                r={transfer ? "4" : isNext || isRouteCurrent ? "2.8" : "2.2"}
                fill={
                  isCompleted && !transfer
                    ? color
                    : "var(--surface)"
                }
                stroke={transfer ? "var(--text)" : color}
                strokeWidth={isNext || isRouteCurrent ? "1.2" : "0.8"}
                opacity={isCompleted ? "0.58" : "1"}
                vectorEffect="non-scaling-stroke"
                shapeRendering="optimizeSpeed"
              />
            );
          })}
        </g>

        <g ref={rippleLayerRef} />
      </g>

      <g className="map-screen-labels">
        {screenLabels.map((label) => {
          const width = Array.from(label.text).reduce(
            (size, char) => size + (char.charCodeAt(0) < 128 ? 7 : 11),
            24
          );
          const followsPlayer = label.anchor === "player";
          return (
            <g
              key={label.id}
              ref={(node) => {
                if (node) {
                  labelNodesRef.current.set(label.id, {
                    node,
                    x: label.x,
                    y: label.y,
                    width,
                    priority: label.kind === "input" ? 100 : 10,
                    anchor: label.anchor,
                  });
                } else {
                  labelNodesRef.current.delete(label.id);
                }
              }}
              className={`map-screen-label ${label.kind}`}
              data-map-label={label.kind}
            >
              <rect
                className="map-screen-label-bg"
                x={-width / 2}
                y={followsPlayer ? "13" : "-32"}
                width={width}
                height="24"
                rx="7"
              />
              <text
                className="map-screen-label-text"
                x="0"
                y={followsPlayer ? "29" : "-16"}
                textAnchor="middle"
              >
                {label.text}
              </text>
              <path
                className="map-screen-label-tick"
                d={
                  followsPlayer
                    ? "M -3 13 L 0 8 L 3 13"
                    : "M -3 -8 L 0 -3 L 3 -8"
                }
              />
            </g>
          );
        })}
      </g>

      {pkOpponent ? (
        <>
          <g
            ref={opponentRef}
            className="pk-ghost-player"
            data-testid="pk-opponent-ghost"
            data-state="waiting"
          >
            <circle className="pk-ghost-halo" r="20" />
            <g ref={opponentBodyRef} className="pk-ghost-body">
              <rect
                className="pk-ghost-trail"
                x="-29"
                y="-5"
                width="15"
                height="3"
                rx="1.5"
              />
              <rect
                className="pk-ghost-trail secondary"
                x="-25"
                y="2"
                width="11"
                height="2"
                rx="1"
              />
              <rect
                className="pk-ghost-car"
                x="-15"
                y="-8"
                width="30"
                height="16"
                rx="5"
              />
              <rect
                className="pk-ghost-belt"
                x="-12"
                y="5"
                width="24"
                height="2"
                rx="1"
              />
              <rect
                className="pk-ghost-window"
                x="-8.5"
                y="-4.3"
                width="6"
                height="7"
                rx="1.4"
              />
              <rect
                className="pk-ghost-window"
                x="0"
                y="-4.3"
                width="6"
                height="7"
                rx="1.4"
              />
              <circle
                className="pk-ghost-headlight"
                cx="11.7"
                cy="0"
                r="2"
              />
            </g>
            <g className="pk-ghost-nameplate">
              <rect
                x={-Math.min(
                  73,
                  Math.max(29, 12 + Array.from(pkOpponent.nickname).length * 5.5)
                )}
                y="-34"
                width={Math.min(
                  146,
                  Math.max(58, 24 + Array.from(pkOpponent.nickname).length * 11)
                )}
                height="19"
                rx="5"
              />
              <text x="0" y="-21" textAnchor="middle">
                {pkOpponent.nickname}
              </text>
            </g>
          </g>
          <g
            ref={opponentEdgeRef}
            className="pk-ghost-edge"
            data-testid="pk-opponent-edge"
            data-state="hidden"
          >
            <circle r="17" />
            <g ref={opponentEdgeArrowRef} className="pk-ghost-edge-arrow">
              <path d="M -5 -5 L 7 0 L -5 5 Z" />
            </g>
            <rect x="-45" y="23" width="90" height="20" rx="5" />
            <text
              ref={opponentEdgeTextRef}
              x="0"
              y="37"
              textAnchor="middle"
            >
              对手在附近
            </text>
          </g>
        </>
      ) : null}

      <g ref={playerRef} className="player">
        <circle className="player-halo" r="17" fill="#ef4444" opacity="0" />
        <g ref={playerBodyRef} className="player-body">
          <rect
            className="train-car"
            x="-15"
            y="-8"
            width="30"
            height="16"
            rx="5"
            fill="var(--train-car)"
            stroke="var(--map-bg)"
            strokeWidth="2.4"
            style={{ transition: "fill 80ms ease-out" }}
          />
          <rect
            x="-12"
            y="5"
            width="24"
            height="2"
            rx="1"
            fill="var(--active-route-visible)"
          />
          <rect
            className="train-window"
            x="-8.5"
            y="-4.3"
            width="6"
            height="7"
            rx="1.4"
            fill="var(--train-window)"
          />
          <rect
            className="train-window"
            x="0"
            y="-4.3"
            width="6"
            height="7"
            rx="1.4"
            fill="var(--train-window)"
          />
          <circle
            className="train-headlight"
            cx="11.7"
            cy="0"
            r="2"
            fill="#ffe14d"
          />
        </g>
      </g>
    </svg>
  );
}

export default memo(MetroMapInner);
