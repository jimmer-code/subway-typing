export function generateStaticParams() {
  return [
    { city: "shenzhen" },
    { city: "beijing" },
    { city: "shanghai" },
    { city: "guangzhou" },
  ];
}

export default function PlayCityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
