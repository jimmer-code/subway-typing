import type { CityData, MetroLine, Station } from "./types";

export interface TransferRoute {
  stations: Station[];
  legs: { line: MetroLine; startIndex: number; endIndex: number }[];
}

interface Stop {
  station: Station;
  line: MetroLine;
  adjacent: Stop[];
}

interface Path {
  stop: Stop;
  transfers: number;
  hops: number;
  previous?: Path;
}

function buildStops(city: CityData) {
  const byName = new Map<string, Stop[]>();
  for (const line of city.lines) {
    let previous: Stop | undefined;
    for (const station of line.stations) {
      const stops = byName.get(station.name) ?? [];
      let stop = stops.find((candidate) =>
        candidate.line === line && samePosition(candidate.station, station)
      );
      if (!stop) {
        stop = { station, line, adjacent: [] };
        stops.push(stop);
        byName.set(station.name, stops);
      }
      // A repeated stop can close a loop mid-line (London Circle).
      if (previous && previous !== stop) {
        previous.adjacent.push(stop);
        stop.adjacent.push(previous);
      }
      previous = stop;
    }
  }
  return byName;
}

function samePosition(a: Station, b: Station) {
  return a.x === b.x && a.y === b.y;
}

function canTransfer(a: Stop, b: Stop, lines?: string[]) {
  if (a.line === b.line) return false;
  // Interchange coordinates can differ by platform. TfL lists official names.
  if (lines) {
    return [a, b].every(({ line }) =>
      lines.includes(line.id) || lines.includes(line.nameEn)
    );
  }
  return samePosition(a.station, b.station);
}

function compare(a: Path, b: Path) {
  return a.transfers - b.transfers || a.hops - b.hops;
}

function reconstruct(path: Path): TransferRoute {
  const stations: Station[] = [];
  const legs: TransferRoute["legs"] = [];
  for (let step: Path | undefined = path; step; step = step.previous) {
    stations.push(step.stop.station);
    if (!step.previous) break;
    const { line } = step.stop;
    const leg = legs.at(-1);
    if (leg?.line === line) {
      leg.startIndex = step.hops - 1;
    } else {
      legs.push({ line, startIndex: step.hops - 1, endIndex: step.hops });
    }
  }
  return { stations: stations.reverse(), legs: legs.reverse() };
}

export function planTransferRoute(
  city: CityData,
  from: string,
  to: string
): TransferRoute | null {
  if (!from || !to || from === to) return null;
  const byName = buildStops(city);
  const starts = byName.get(from);
  if (!starts || !byName.has(to)) return null;

  const transfers = new Map(city.transfers.map((t) => [t.station, t.lines]));
  // Dijkstra keeps separate arrivals per playable branch. Insertion order
  // breaks equal-cost ties in the original data order.
  const best = new Map<Stop, Path>();
  const pending = new Set<Path>();
  for (const stop of starts) {
    const path = { stop, transfers: 0, hops: 0 };
    best.set(stop, path);
    pending.add(path);
  }
  while (pending.size) {
    let current: Path | undefined;
    for (const path of pending) {
      if (!current || compare(path, current) < 0) current = path;
    }
    if (!current) break;
    pending.delete(current);
    const { stop } = current;
    const { name } = stop.station;
    if (name === to) return reconstruct(current);

    for (const departure of byName.get(name) ?? []) {
      const change = departure !== stop;
      if (change && !canTransfer(stop, departure, transfers.get(name))) continue;
      for (const next of departure.adjacent) {
        const candidate: Path = {
          stop: next,
          transfers: current.transfers + Number(change),
          hops: current.hops + 1,
          previous: current,
        };
        const known = best.get(next);
        if (known && compare(known, candidate) <= 0) continue;
        if (known) pending.delete(known);
        best.set(next, candidate);
        pending.add(candidate);
      }
    }
  }
  return null;
}
