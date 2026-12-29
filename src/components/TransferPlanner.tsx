import { useMemo, useState } from "react";
import { searchStations } from "@/lib/metro-data";
import { planTransferRoute, type TransferRoute } from "@/lib/transfer-route";
import type { CityData } from "@/lib/types";

export default function TransferPlanner({ city, onPlan }: {
  city: CityData;
  onPlan: (route: TransferRoute) => void;
}) {
  const placeholder = city.cityPinyin === "london" ? "输入站名" : "输入站名或拼音";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [editing, setEditing] = useState<"from" | "to" | null>(null);
  const names = useMemo(() => new Map(city.lines.flatMap(line =>
    line.stations.map(({ name }) => [name.toLowerCase(), name] as const)
  )), [city]);
  const origin = names.get(from.trim().toLowerCase());
  const destination = names.get(to.trim().toLowerCase());
  const route = useMemo(() => origin && destination
    ? planTransferRoute(city, origin, destination)
    : null, [city, origin, destination]);
  const query = (editing === "from" ? from : to).trim();
  const hits = editing && query
    ? [...new Set(searchStations(city.cityPinyin, query, 50).map(hit => hit.station.name))]
    : [];
  const showHits = editing && query && (hits.length > 1 || !names.has(query.toLowerCase()));
  const selectStation = editing === "from" ? setFrom : setTo;

  return (
    <section className="transfer-planner" aria-label="自定义行程">
      <div className="transfer-fields">
        <label>起点站
          <input type="search" placeholder={placeholder} autoComplete="off"
            value={from} onFocus={() => setEditing("from")}
            onChange={event => { setEditing("from"); setFrom(event.target.value); }}
          />
        </label>
        <button type="button" aria-label="交换起终点" onClick={() => {
          setFrom(to);
          setTo(from);
          setEditing(null);
        }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 8h18l-5-5M21 16H3l5 5" />
          </svg>
        </button>
        <label>终点站
          <input type="search" placeholder={placeholder} autoComplete="off"
            value={to} onFocus={() => setEditing("to")}
            onChange={event => { setEditing("to"); setTo(event.target.value); }}
          />
        </label>
      </div>
      {showHits && (
        <div className="transfer-hits" role="group" aria-label="匹配车站">
          {hits.length ? hits.slice(0, 8).map(name => (
            <button type="button" key={name} onClick={() => {
              selectStation(name);
              setEditing(null);
            }}>{name}</button>
          )) : <p role="status">未找到车站，请检查拼写</p>}
        </div>
      )}
      <div aria-live="polite">
        {route ? (
          <>
            <div className="transfer-summary">
              <strong>共 {route.stations.length} 站 · {route.legs.length === 1 ? "直达" : `换乘 ${route.legs.length - 1} 次`}</strong>
              <span>本地练习</span>
            </div>
            <ol className="transfer-legs">
              {route.legs.map(({ line, startIndex, endIndex }) => (
                <li key={startIndex}>
                  <strong>{route.stations[startIndex].name}</strong>
                  <div style={{ borderColor: line.color }}>
                    {startIndex === 0 ? "乘坐" : "换乘"} <b>{line.name}</b> · {endIndex - startIndex} 站
                  </div>
                </li>
              ))}
              <li><strong>{destination}</strong></li>
            </ol>
          </>
        ) : origin && destination ? (
          <p>{origin === destination ? "请选择不同的起点和终点" : "两站间暂无可用线路，请更换车站"}</p>
        ) : !showHits && <p>优先少换乘，换乘次数相同时选站数最少的路线。</p>}
      </div>
      {route && <button type="button" className="practice-action" onClick={() => onPlan(route)}>
        准备出发
      </button>}
    </section>
  );
}
