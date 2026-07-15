/** ISO week in Asia/Shanghai (UTC+8, no daylight-saving time). */
export function shanghaiWeekKey(timestamp: number): string {
  const shifted = new Date(timestamp + 8 * 60 * 60_000);
  const day = shifted.getUTCDay() || 7;
  const thursday = new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() + 4 - day
    )
  );
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((thursday.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7
  );
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
