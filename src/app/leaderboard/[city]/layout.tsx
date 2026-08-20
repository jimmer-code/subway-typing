import { CITY_ORDER } from "@/lib/metro-data";

export function generateStaticParams() {
  return [{ city: "all" }, ...CITY_ORDER.map(({ id }) => ({ city: id }))];
}

export default function LeaderboardCityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
