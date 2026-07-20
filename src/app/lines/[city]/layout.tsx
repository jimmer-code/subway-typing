import { CITY_ORDER } from "@/lib/metro-data";

export function generateStaticParams() {
  return CITY_ORDER.map(({ id }) => ({ city: id }));
}

export default function LinesCityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
