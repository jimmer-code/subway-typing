import type { buildRideReview } from "@/lib/ride-review";
import type { PersonalRecord } from "@/lib/storage";
import type { Station } from "@/lib/types";

export default function RideReview({ review, record, onDrill, disabled }: {
  review: ReturnType<typeof buildRideReview>;
  record?: PersonalRecord | null;
  onDrill: (stations: Station[]) => void;
  disabled: boolean;
}) {
  const { speeds, fastest, slowest, drills } = review;
  const peak = speeds[fastest];
  const low = speeds[slowest];
  const groups = [
    { title: "易错键", items: review.weakKeys },
    { title: "声韵母", items: review.weakSounds },
    { title: "易错站", items: review.errorStations },
  ];
  const slow = speeds.filter(stop => stop.slow);
  return (
    <section className="ride-review" aria-label="行车复盘">
      <h3>行车复盘</h3>
      {record && (
        <p className="personal-record" role="status">
          {record.scope}新纪录
          {record.wpmGain > 0 && ` · +${record.wpmGain} 字/分`}
          {record.accuracyGain > 0 && ` · 准确率 +${record.accuracyGain} 个百分点`}
        </p>
      )}
      {peak && (
        <figure>
          <figcaption>逐站速度 <span>字/分</span></figcaption>
          <ol className="speed-chart">
            {speeds.map(({ station, wpm }, index) => (
              <li key={index} title={`${station.name} · ${wpm} 字/分`}
                className={index === fastest ? "fast" : index === slowest ? "slow" : ""}
                style={{ height: `${Math.max(4, wpm / Math.max(1, peak.wpm) * 100)}%` }}>
                <span className="sr-only">{station.name} {wpm} 字/分</span>
              </li>
            ))}
          </ol>
          <div className="speed-range">
            <span><b>最快</b> {peak.station.name} {peak.wpm}</span>
            {slowest !== fastest && <span><b>最慢</b> {low.station.name} {low.wpm}</span>}
          </div>
        </figure>
      )}
      <dl>
        {groups.map(({ title, items }) => items.length > 0 && (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{items.slice(0, 3).map(({ label, count }) => (
              <span key={label}>{label} <small>×{count}</small></span>
            ))}</dd>
          </div>
        ))}
        {slow.length > 0 && <div><dt>慢站</dt><dd>{slow.slice(0, 3).map(item => item.station.name).join("、")}</dd></div>}
      </dl>
      {drills.length ? (
        <button type="button" className="practice-action" disabled={disabled} onClick={() => onDrill(drills)}>
          专练易错站 · {drills.length} 站
        </button>
      ) : <p>{peak ? "全程无错键，节奏稳定" : "本趟尚未完成车站"}</p>}
    </section>
  );
}
