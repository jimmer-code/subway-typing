export interface MapPoint {
  x: number;
  y: number;
}

export interface PreparedMapPath {
  d: string;
  points: MapPoint[];
  cumulative: number[];
  totalLength: number;
}

export interface MapPathSample extends MapPoint {
  angle: number;
}

export function parseMapPath(d: string): MapPoint[] {
  const values = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const points: MapPoint[] = [];
  for (let index = 0; index + 1 < values.length; index += 2) {
    points.push({ x: values[index], y: values[index + 1] });
  }
  return points;
}

export function prepareMapPath(
  d: string,
  reversed = false
): PreparedMapPath | undefined {
  const parsed = parseMapPath(d);
  const points = reversed ? parsed.reverse() : parsed;
  if (points.length < 2) return undefined;

  const cumulative = [0];
  let totalLength = 0;
  for (let index = 1; index < points.length; index++) {
    totalLength += Math.hypot(
      points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y
    );
    cumulative.push(totalLength);
  }

  if (totalLength <= 0) return undefined;
  return { d, points, cumulative, totalLength };
}

export function sampleMapPath(
  path: PreparedMapPath,
  progress: number
): MapPathSample {
  const target = Math.max(0, Math.min(1, progress)) * path.totalLength;
  let segmentIndex = 1;
  while (
    segmentIndex < path.cumulative.length - 1 &&
    path.cumulative[segmentIndex] < target
  ) {
    segmentIndex += 1;
  }

  const start = path.points[segmentIndex - 1];
  const end = path.points[segmentIndex];
  const segmentStart = path.cumulative[segmentIndex - 1];
  const segmentLength = path.cumulative[segmentIndex] - segmentStart;
  const localProgress = segmentLength > 0 ? (target - segmentStart) / segmentLength : 0;

  return {
    x: start.x + (end.x - start.x) * localProgress,
    y: start.y + (end.y - start.y) * localProgress,
    angle: (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI,
  };
}
