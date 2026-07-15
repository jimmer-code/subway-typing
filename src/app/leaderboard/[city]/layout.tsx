export function generateStaticParams() {
  return [
    { city: "shenzhen" },
    { city: "beijing" },
    { city: "shanghai" },
    { city: "guangzhou" },
    { city: "chengdu" },
    { city: "xian" },
    { city: "chongqing" },
    { city: "nanjing" },
    { city: "hangzhou" },
    { city: "changsha" },
    { city: "qingdao" },
    { city: "wuhan" },
  ];
}

export default function LeaderboardCityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
