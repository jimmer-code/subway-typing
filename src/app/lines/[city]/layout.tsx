export function generateStaticParams() {
  return [
    { city: "shenzhen" },
    { city: "beijing" },
    { city: "shanghai" },
    { city: "guangzhou" },
  ];
}

export default function LinesCityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
