#!/usr/bin/env python3
"""Generate shenzhen-metro.json from extracted Wikipedia data."""

import json
from pypinyin import pinyin, Style

# Station data extracted from Chinese Wikipedia station template
# Colors from English Wikipedia HTML table styling

LINES_DATA = {
    "1": {
        "name": "1号线",
        "nameEn": "Line 1",
        "color": "#00ab39",
        "stations": ["机场东","后瑞","固戍","西乡","坪洲","宝体","宝安中心","新安","前海湾","鲤鱼门","大新","桃园","深大","高新园","白石洲","世界之窗","华侨城","侨城东","竹子林","车公庙","香蜜湖","购物公园","会展中心","岗厦","华强路","科学馆","大剧院","老街","国贸","罗湖"],
    },
    "2": {
        "name": "2号线",
        "nameEn": "Line 2",
        "color": "#db6d1c",
        "stations": ["赤湾","蛇口港","海上世界","水湾","东角头","湾厦","海月","登良","后海","科苑","红树湾","世界之窗","侨城北","深康","安托山","侨香","香蜜","香梅北","景田","莲花西","福田","市民中心","岗厦北","华强北","燕南","大剧院","湖贝","黄贝岭","新秀","莲塘口岸","仙湖路","莲塘"],
    },
    "3": {
        "name": "3号线",
        "nameEn": "Line 3",
        "color": "#00a2e1",
        "stations": ["福保","益田","石厦","购物公园","福田","少年宫","莲花村","华新","通新岭","红岭","老街","晒布","翠竹","田贝","水贝","草埔","布吉","木棉湾","大芬","丹竹头","六约","塘坑","横岗","永湖","荷坳","大运","爱联","吉祥","龙城广场","南联","双龙","梨园","新生","坪西","低碳城","白石塘","富坪","坪地六联"],
    },
    "4": {
        "name": "4号线",
        "nameEn": "Line 4",
        "color": "#dc241f",
        "stations": ["福田口岸","福民","会展中心","市民中心","少年宫","莲花北","上梅林","民乐","白石龙","深圳北站","红山","上塘","龙胜","龙华","清湖","清湖北","竹村","茜坑","长湖","观澜","松元厦","观澜湖","牛湖"],
    },
    "5": {
        "name": "5号线",
        "nameEn": "Line 5",
        "color": "#9950b2",
        "stations": ["赤湾","荔湾","铁路公园","妈湾","前湾公园","前湾","桂湾","前海湾","临海","宝华","宝安中心","翻身","灵芝","洪浪北","兴东","留仙洞","西丽","大学城","塘朗","长岭陂","深圳北站","民治","五和","坂田","杨美","上水径","下水径","长龙","布吉","百鸽笼","布心","太安","怡景","黄贝岭","湖贝","东门","大剧院"],
    },
    "6": {
        "name": "6号线",
        "nameEn": "Line 6",
        "color": "#3abca8",
        "stations": ["科学馆","通新岭","体育中心","八卦岭","银湖","翰岭","梅林关","深圳北站","红山","上芬","元芬","阳台山东","官田","上屋","长圳","凤凰城","光明大街","光明","科学公园","楼村","红花山","公明广场","合水口","薯田埔","松岗公园","溪头","松岗"],
    },
    "6B": {
        "name": "6号线支线",
        "nameEn": "Line 6 Branch",
        "color": "#037776",
        "stations": ["深理工","中大","圳美","光明","碧眼","虹桥公园","光明城"],
    },
    "7": {
        "name": "7号线",
        "nameEn": "Line 7",
        "color": "#0035ad",
        "stations": ["太安","田贝","洪湖","笋岗","红岭北","八卦岭","黄木岗","华新","华强北","华强南","赤尾","皇岗口岸","福民","皇岗村","石厦","沙尾","上沙","车公庙","农林","安托山","深云","桃源村","龙井","珠光","茶光","西丽","西丽湖","北大","深大丽湖"],
    },
    "8": {
        "name": "8号线",
        "nameEn": "Line 8",
        "color": "#db6d1c",
        "stations": ["莲塘","梧桐山南","沙头角","海山","盐田港西","深外高中","盐田路","鸿安围","盐田墟","大梅沙","小梅沙","溪涌"],
    },
    "9": {
        "name": "9号线",
        "nameEn": "Line 9",
        "color": "#846e74",
        "stations": ["文锦","向西村","人民南","鹿丹村","红岭南","红岭","园岭","红岭北","泥岗","银湖","孖岭","上梅林","梅村","下梅林","梅景","景田","香梅","车公庙","下沙","深圳湾公园","深湾","红树湾南","高新南","粤海门","深大南","南山书城","南油","南油西","荔林","怡海","梦海","前湾"],
    },
    "10": {
        "name": "10号线",
        "nameEn": "Line 10",
        "color": "#F8779E",
        "stations": ["福田口岸","福民","岗厦","岗厦北","莲花村","冬瓜岭","孖岭","雅宝","南坑","光雅园","五和","坂田北","贝尔路","华为","岗头","雪象","甘坑","凉帽山","上李朗","木古","华南城","禾花","平湖","双拥街"],
    },
    "11": {
        "name": "11号线",
        "nameEn": "Line 11",
        "color": "#6a1d44",
        "stations": ["碧头","松岗","后亭","沙井","马安山","塘尾","桥头","福永","机场北","机场","碧海湾","宝安","前海湾","南山","后海","红树湾南","车公庙","福田","岗厦北","福星","华强南","红岭南"],
    },
    "12": {
        "name": "12号线",
        "nameEn": "Line 12",
        "color": "#a192b2",
        "stations": ["左炮台东","太子湾","海上世界","花果山","四海","南油","南光","南山","桃园","南头古城","中山公园","同乐南","新安公园","灵芝","上川","流塘","宝安客运站","宝田一路","平峦山","西乡桃源","钟屋南","黄田","兴围","机场东","福围","怀德","福永","桥头西","福海西","国展","国展北","海上田园南","海上田园东","蚝乡","沙蚝","沙井古墟","步涌","朗下","松岗"],
    },
    "13": {
        "name": "13号线",
        "nameEn": "Line 13",
        "color": "#de7c00",
        "stations": ["深圳湾口岸","人才公园","后海","科苑","粤海门","深大","高新中","高新北","石鼓","留仙洞","百旺","应人石","罗租","石岩","上屋","红坳公园","光明城","德雅路","凤凰城","月亮路","将围","新庄","公明广场","上村","下村","李松蓢"],
    },
    "14": {
        "name": "14号线",
        "nameEn": "Line 14",
        "color": "#f2c75c",
        "stations": ["沙田","坑梓","坪山中心","坪山广场","坪山围","锦龙","宝龙","南约","嶂背","大运","坳背","四联","六约北","石芽岭","布吉","罗湖北","黄木岗","岗厦北"],
    },
    "16": {
        "name": "16号线",
        "nameEn": "Line 16",
        "color": "#1e22aa",
        "stations": ["园山西坑","安良","福坑","大康","园山","大安","吉溪","金源","大运","大运中心","龙城公园","黄阁坑","愉园","回龙埔","尚景","盛平","龙园","双龙","新塘围","龙东","宝龙同乐","坪山","新和","六和","坪山围","坪环","东纵纪念馆","沙壆","燕子湖","石井","技术大学","田心"],
    },
    "20": {
        "name": "20号线",
        "nameEn": "Line 20",
        "color": "#88dbdf",
        "stations": ["机场北","国展南","国展","国展北","会展城"],
    },
}


def get_pinyin(name):
    """Get full pinyin (space-separated) and condensed pinyin (no spaces) for a station name."""
    try:
        from pinyin_overrides import OVERRIDES
        if name in OVERRIDES:
            full_pinyin = OVERRIDES[name]
            return full_pinyin.replace(" ", ""), full_pinyin
    except ImportError:
        pass
    py_list = pinyin(name, style=Style.NORMAL)
    syllables = [p[0] for p in py_list]
    full_pinyin = " ".join(syllables)
    condensed = "".join(syllables)
    return condensed, full_pinyin


def main():
    # Build station objects
    lines_output = []
    # Map: normalized station name -> list of line ids
    station_lines = {}

    for line_id in ["1","2","3","4","5","6","6B","7","8","9","10","11","12","13","14","16","20"]:
        info = LINES_DATA[line_id]
        stations_out = []
        for st_name in info["stations"]:
            condensed, full_py = get_pinyin(st_name)
            stations_out.append({
                "name": st_name,
                "pinyin": condensed,
                "fullPinyin": full_py,
            })
            if st_name not in station_lines:
                station_lines[st_name] = []
            station_lines[st_name].append(line_id)

        lines_output.append({
            "id": line_id,
            "name": info["name"],
            "nameEn": info["nameEn"],
            "color": info["color"],
            "stations": stations_out,
        })

    # Build transfers list
    transfers = []
    for st_name, line_ids in sorted(station_lines.items()):
        unique_line_ids = sorted(set(line_ids), key=lambda x: (int(x) if x.isdigit() else 999, x))
        if len(unique_line_ids) > 1:
            transfers.append({
                "station": st_name,
                "pinyin": get_pinyin(st_name)[0],
                "lines": unique_line_ids,
            })

    # Sort transfers by first line id then station name
    transfers.sort(key=lambda t: (int(t["lines"][0]) if t["lines"][0].isdigit() else 999, t["station"]))

    result = {
        "city": "深圳",
        "cityPinyin": "shenzhen",
        "lines": lines_output,
        "transfers": transfers,
    }

    output_path = "/Users/jimmymacmini/workspace/subway-typing/data/shenzhen-metro.json"
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    # Print summary
    total_stations = sum(len(l["stations"]) for l in lines_output)
    print(f"Generated {output_path}")
    print(f"Lines: {len(lines_output)}")
    print(f"Total station entries (with duplicates): {total_stations}")
    print(f"Transfer stations: {len(transfers)}")
    for t in transfers:
        print(f"  {t['station']} ({t['pinyin']}): Lines {t['lines']}")


if __name__ == "__main__":
    main()
