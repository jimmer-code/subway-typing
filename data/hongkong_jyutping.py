#!/usr/bin/env python3
"""Attach reviewed LSHK Jyutping readings to the Hong Kong MTR data.

The committed mapping is intentionally independent of a runtime transliteration
library. Readings were generated with CanCLID/to-jyutping and reviewed against
the Linguistic Society of Hong Kong CRAT Appendix 2 word list. The game target
uses the same readings without spaces or tone numbers.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

HONGKONG_JYUTPING: dict[str, str] = {
    # ── 港鐵官方繁體站名 ──
    "迪士尼": "dik6 si6 nei4",
    "欣澳": "jan1 ou3",
    "金鐘": "gam1 zung1",
    "會展": "wui6 zin2",
    "紅磡": "hung4 ham3",
    "旺角東": "wong6 gok3 dung1",
    "九龍塘": "gau2 lung4 tong4",
    "大圍": "daai6 wai4",
    "沙田": "saa1 tin4",
    "火炭": "fo2 taan3",
    "大學": "daai6 hok6",
    "大埔墟": "daai6 bou3 heoi1",
    "太和": "taai3 wo4",
    "粉嶺": "fan2 leng5",
    "上水": "soeng6 seoi2",
    "落馬洲": "lok6 maa5 zau1",
    "羅湖": "lo4 wu4",
    "東涌": "dung1 cung1",
    "青衣": "cing1 ji1",
    "荔景": "lai6 ging2",
    "南昌": "naam4 coeng1",
    "奧運": "ou3 wan6",
    "九龍": "gau2 lung4",
    "香港": "hoeng1 gong2",
    "堅尼地城": "gin1 nei4 dei6 sing4",
    "香港大學": "hoeng1 gong2 daai6 hok6",
    "西營盤": "sai1 jing4 pun4",
    "上環": "soeng6 waan4",
    "中環": "zung1 waan4",
    "灣仔": "waan1 zai2",
    "銅鑼灣": "tung4 lo4 waan1",
    "天后": "tin1 hau6",
    "炮台山": "paau3 toi4 saan1",
    "北角": "bak1 gok3",
    "鰂魚涌": "zak1 jyu4 cung1",
    "太古": "taai3 gu2",
    "西灣河": "sai1 waan1 ho2",
    "筲箕灣": "saau1 gei1 waan1",
    "杏花邨": "hang6 faa1 cyun1",
    "柴灣": "caai4 waan1",
    "黃埔": "wong4 bou3",
    "何文田": "ho4 man4 tin4",
    "油麻地": "jau4 maa4 dei2",
    "旺角": "wong6 gok3",
    "太子": "taai3 zi2",
    "石硤尾": "sek6 gip3 mei5",
    "樂富": "lok6 fu3",
    "黃大仙": "wong4 daai6 sin1",
    "鑽石山": "zyun3 sek6 saan1",
    "彩虹": "coi2 hung4",
    "九龍灣": "gau2 lung4 waan1",
    "牛頭角": "ngau4 tau4 gok3",
    "觀塘": "gun1 tong4",
    "藍田": "laam4 tin4",
    "油塘": "jau4 tong4",
    "調景嶺": "tiu4 ging2 leng5",
    "機場": "gei1 coeng4",
    "博覽館": "bok3 laam5 gun2",
    "康城": "hong1 sing4",
    "將軍澳": "zoeng1 gwan1 ou3",
    "坑口": "haang1 hau2",
    "寶琳": "bou2 lam4",
    "海洋公園": "hoi2 joeng4 gung1 jyun2",
    "黃竹坑": "wong4 zuk1 haang1",
    "利東": "lei6 dung1",
    "海怡半島": "hoi2 ji4 bun3 dou2",
    "屯門": "tyun4 mun4",
    "兆康": "siu6 hong1",
    "天水圍": "tin1 seoi2 wai4",
    "朗屏": "long5 ping4",
    "元朗": "jyun4 long5",
    "錦上路": "gam2 soeng6 lou6",
    "荃灣西": "cyun4 waan1 sai1",
    "美孚": "mei5 fu1",
    "柯士甸": "o1 si6 din1",
    "尖東": "zim1 dung1",
    "土瓜灣": "tou2 gwaa1 waan4",
    "宋皇臺": "sung3 wong4 toi4",
    "啟德": "kai2 dak1",
    "顯徑": "hin2 ging3",
    "車公廟": "ce1 gung1 miu2",
    "沙田圍": "saa1 tin4 wai4",
    "第一城": "dai6 jat1 sing4",
    "石門": "sek6 mun4",
    "大水坑": "daai6 seoi2 haang1",
    "恆安": "hang4 on1",
    "馬鞍山": "maa5 on1 saan1",
    "烏溪沙": "wu1 kai1 saa1",
    "荃灣": "cyun4 waan1",
    "大窩口": "daai6 wo1 hau2",
    "葵興": "kwai4 hing1",
    "葵芳": "kwai4 fong1",
    "荔枝角": "lai6 zi1 gok3",
    "長沙灣": "coeng4 saa1 waan4",
    "深水埗": "sam1 seoi2 bou2",
    "佐敦": "zo2 deon1",
    "尖沙咀": "zim1 saa1 zeoi2",
}

_FULL_JYUTPING_RE = re.compile(r"^[a-z]+[1-6](?: [a-z]+[1-6])*$")
_TONE_OR_SPACE_RE = re.compile(r"[1-6\s]")


def apply_hongkong_jyutping(lines: list[dict]) -> list[dict]:
    """Add fullJyutping and tone-free jyutping fields to every station."""
    station_names = {
        station["name"] for line in lines for station in line["stations"]
    }
    missing = sorted(station_names - HONGKONG_JYUTPING.keys())
    if missing:
        raise ValueError(f"missing reviewed Hong Kong Jyutping: {missing}")

    for name, reading in HONGKONG_JYUTPING.items():
        if not _FULL_JYUTPING_RE.fullmatch(reading):
            raise ValueError(f"invalid Jyutping for {name}: {reading}")

    for line in lines:
        for station in line["stations"]:
            full = HONGKONG_JYUTPING[station["name"]]
            station["fullJyutping"] = full
            station["jyutping"] = _TONE_OR_SPACE_RE.sub("", full)
    return lines


def main() -> int:
    path = Path(__file__).resolve().parents[1] / "src" / "data" / "hongkong-metro.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    apply_hongkong_jyutping(data["lines"])
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
