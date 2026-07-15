# -*- coding: utf-8 -*-
"""
地铁站名全拼覆盖表（多音字/地名特殊读音）。
key = 站名（与 JSON 中 name 完全一致）
value = 空格分音节的全拼（小写，ü 用 v）

依据：各地铁官方英文站名 / 中文维基英文链 / 通用地名读音。
"""

# 全局站名覆盖（跨城同名取最常见正确读音；若两城读音不同再拆 city 表）
OVERRIDES: dict[str, str] = {
    # ── 深圳 ──
    "长岭陂": "chang ling pi",  # Changlingpi，非 zhang/bei/po
    "岗厦": "gang xia",
    "岗厦北": "gang xia bei",
    "石厦": "shi xia",
    "湾厦": "wan xia",
    "松元厦": "song yuan xia",
    "民乐": "min le",  # Minle，非 yue
    "长湖": "chang hu",
    "长圳": "chang zhen",
    "长龙": "chang long",
    "溪涌": "xi chong",  # Xichong
    "步涌": "bu chong",  # Buchong
    "茜坑": "xi keng",  # Xikeng（茜读 xi，非 qian）
    # ── 北京 ──
    "长椿街": "chang chun jie",
    "长春桥": "chang chun qiao",
    "长阳": "chang yang",
    "朝阳门": "chao yang men",
    "朝阳公园": "chao yang gong yuan",
    "马家堡": "ma jia pu",  # Majiapu
    "十里堡": "shi li pu",
    "角门西": "jiao men xi",
    "角门东": "jiao men dong",
    "什刹海": "shi cha hai",  # Shichahai，非 shen sha
    "车公庄": "che gong zhuang",
    "车公庄西": "che gong zhuang xi",
    # 北京地铁官方罗马字：管庄 Guaanzhuang vs 关庄 Guanzhuang
    "管庄": "guaan zhuang",
    "关庄": "guan zhuang",
    # ── 上海 ──
    "莘庄": "xin zhuang",
    "七莘路": "qi xin lu",  # Qixin Road
    "虹莘路": "hong xin lu",  # Hongxin Road
    "长清路": "chang qing lu",
    "长寿路": "chang shou lu",
    "银都路": "yin du lu",  # Yindu
    "刘行": "liu hang",
    "行知路": "xing zhi lu",
    # ── 广州 / 广佛 ──
    "汉溪长隆": "han xi chang long",
    "厦滘": "xia jiao",  # Xiajiao
    "沥滘": "li jiao",
    "滘口": "jiao kou",
    "滘心": "jiao xin",
    "北滘公园": "bei jiao gong yuan",
    "赤沙滘": "chi sha jiao",
    "区庄": "ou zhuang",  # Ouzhuang
    "长湴": "chang ban",  # Changban
    "长寿路": "chang shou lu",
    "长洲": "chang zhou",
    "长平": "chang ping",
    "沙涌": "sha chong",  # Shachong
    "东涌": "dong chong",
    "低涌": "di chong",  # Dichong
    "大涌": "da chong",
    "南涌": "nan chong",
    "车陂": "che bei",  # 广州车陂 Chebei（bei）
    "车陂南": "che bei nan",
    "黄陂": "huang pi",
    "五羊邨": "wu yang cun",
    "西塱": "xi lang",
    "柯木塱": "ke mu lang",
    "石碁": "shi qi",
    "番禺广场": "pan yu guang chang",
}


def syllables_for(name: str) -> list[str] | None:
    full = OVERRIDES.get(name)
    if not full:
        return None
    return full.split()


def apply_override(name: str, full_pinyin: str, condensed: str) -> tuple[str, str]:
    syll = syllables_for(name)
    if not syll:
        return full_pinyin, condensed
    full = " ".join(syll)
    return full, "".join(syll)
