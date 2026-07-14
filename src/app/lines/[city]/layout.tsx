export function generateStaticParams() {
  return [{ city: "shenzhen" }];
}

export default function LinesCityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
