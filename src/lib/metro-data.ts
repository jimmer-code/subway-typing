import hongkongData from "@/data/hongkong-metro.json";
import londonData from "@/data/london-metro.json";
import shenzhenData from "@/data/shenzhen-metro.json";
import beijingData from "@/data/beijing-metro.json";
import shanghaiData from "@/data/shanghai-metro.json";
import guangzhouData from "@/data/guangzhou-metro.json";
import chengduData from "@/data/chengdu-metro.json";
import xianData from "@/data/xian-metro.json";
import chongqingData from "@/data/chongqing-metro.json";
import nanjingData from "@/data/nanjing-metro.json";
import hangzhouData from "@/data/hangzhou-metro.json";
import changshaData from "@/data/changsha-metro.json";
import qingdaoData from "@/data/qingdao-metro.json";
import wuhanData from "@/data/wuhan-metro.json";
import jinanData from "@/data/jinan-metro.json";
import shijiazhuangData from "@/data/shijiazhuang-metro.json";
import fuzhouData from "@/data/fuzhou-metro.json";
import taipeiData from "@/data/taipei-metro.json";
import type {
  CityData,
  MetroLine,
  Station,
  TransferInfo,
} from "./types";

const cityMap: Record<string, CityData> = {
  hongkong: hongkongData as CityData,
  london: londonData as CityData,
  shenzhen: shenzhenData as CityData,
  beijing: beijingData as CityData,
  shanghai: shanghaiData as CityData,
  guangzhou: guangzhouData as CityData,
  chengdu: chengduData as CityData,
  xian: xianData as CityData,
  chongqing: chongqingData as CityData,
  nanjing: nanjingData as CityData,
  hangzhou: hangzhouData as CityData,
  changsha: changshaData as CityData,
  qingdao: qingdaoData as CityData,
  wuhan: wuhanData as CityData,
  jinan: jinanData as CityData,
  shijiazhuang: shijiazhuangData as CityData,
  fuzhou: fuzhouData as CityData,
  taipei: taipeiData as CityData,
};

/** 首页城市切换顺序（与 densyatyping 左上角一致） */
export const CITY_ORDER = [
  { id: "hongkong", name: "香港" },
  { id: "taipei", name: "台北" },
  { id: "london", name: "伦敦" },
  { id: "shenzhen", name: "深圳" },
  { id: "beijing", name: "北京" },
  { id: "shanghai", name: "上海" },
  { id: "guangzhou", name: "广州" },
  { id: "chengdu", name: "成都" },
  { id: "xian", name: "西安" },
  { id: "chongqing", name: "重庆" },
  { id: "nanjing", name: "南京" },
  { id: "hangzhou", name: "杭州" },
  { id: "changsha", name: "长沙" },
  { id: "qingdao", name: "青岛" },
  { id: "wuhan", name: "武汉" },
  { id: "jinan", name: "济南" },
  { id: "shijiazhuang", name: "石家庄" },
  { id: "fuzhou", name: "福州" },
] as const;

export function getCityData(cityPinyin: string): CityData | undefined {
  return cityMap[cityPinyin];
}

export function getAllCities(): { id: string; name: string }[] {
  return Object.entries(cityMap).map(([id, data]) => ({
    id,
    name: data.city,
  }));
}

export function getLineData(
  cityPinyin: string,
  lineId: string
): MetroLine | undefined {
  const city = getCityData(cityPinyin);
  return city?.lines.find((l) => l.id === lineId);
}

export function getTransferStations(cityPinyin: string): TransferInfo[] {
  const city = getCityData(cityPinyin);
  return city?.transfers ?? [];
}

export function getAdjacentStations(
  cityPinyin: string,
  stationName: string
): { lineId: string; station: Station; direction: "prev" | "next" }[] {
  const city = getCityData(cityPinyin);
  if (!city) return [];

  const adjacent: {
    lineId: string;
    station: Station;
    direction: "prev" | "next";
  }[] = [];

  for (const line of city.lines) {
    const idx = line.stations.findIndex((s) => s.name === stationName);
    if (idx === -1) continue;

    if (idx > 0) {
      adjacent.push({
        lineId: line.id,
        station: line.stations[idx - 1],
        direction: "prev",
      });
    }
    if (idx < line.stations.length - 1) {
      adjacent.push({
        lineId: line.id,
        station: line.stations[idx + 1],
        direction: "next",
      });
    }
  }

  return adjacent;
}

export function findStationByName(
  cityPinyin: string,
  name: string
): { lineId: string; station: Station; index: number } | null {
  const city = getCityData(cityPinyin);
  if (!city) return null;

  for (const line of city.lines) {
    const idx = line.stations.findIndex(
      (s) => s.name === name || s.pinyin === name
    );
    if (idx !== -1) {
      return { lineId: line.id, station: line.stations[idx], index: idx };
    }
  }
  return null;
}

export function searchStations(
  cityPinyin: string,
  query: string,
  limit = 20
): { lineId: string; lineName: string; station: Station; index: number }[] {
  const city = getCityData(cityPinyin);
  if (!city) return [];

  const q = query.toLowerCase().trim();
  if (!q) return [];

  const results: {
    lineId: string;
    lineName: string;
    station: Station;
    index: number;
  }[] = [];

  for (const line of city.lines) {
    for (let i = 0; i < line.stations.length; i++) {
      const s = line.stations[i];
      if (
        s.name.toLowerCase().includes(q) ||
        s.pinyin.includes(q) ||
        s.fullPinyin.replace(/\s/g, "").includes(q) ||
        s.jyutping?.includes(q) ||
        s.fullJyutping?.replace(/[\s1-6]/g, "").includes(q)
      ) {
        results.push({
          lineId: line.id,
          lineName: line.name,
          station: s,
          index: i,
        });
        if (results.length >= limit) return results;
      }
    }
  }

  return results;
}
