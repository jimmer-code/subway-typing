export function generateStaticParams() {
  return [{ city: "shenzhen" }];
}

export default function PlayCityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
