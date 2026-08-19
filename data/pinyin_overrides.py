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
    "闵行开发区": "min hang kai fa qu",  # 闵行 Mǐnháng，行读 háng
    # ── 台北 ──
    "木栅": "mu zha",
    "木柵": "mu zha",
    "新庄副都心": "xin zhuang fu du xin",
    "后山埤": "hou shan pi",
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
    # ── 成都 ──
    "航都大街": "hang du da jie",  # 都=du
    "川藏立交": "chuan zang li jiao",  # 川藏公路的“藏”读 zàng
    "民乐": "min le",
    "同乐": "tong le",
    "涌泉": "yong quan",  # Yongquan
    "骑龙": "qi long",
    "犀浦": "xi pu",
    "衣冠庙": "yi guan miao",
    "簇桥": "cu qiao",
    "簇锦": "cu jin",
    "红牌楼": "hong pai lou",
    "春熙路": "chun xi lu",
    "骡马市": "luo ma shi",
    "宽窄巷子": "kuan zhai xiang zi",
    "中医大省医院": "zhong yi da sheng yi yuan",
    "中医大·省医院": "zhong yi da sheng yi yuan",
    "省体育馆": "sheng ti yu guan",
    "省骨科医院": "sheng gu ke yi yuan",
    "军区总医院": "jun qu zong yi yuan",
    "陆肖": "lu xiao",
    "肖家河": "xiao jia he",
    "赖家店": "lai jia dian",
    "郫筒": "pi tong",
    "天府广场": "tian fu guang chang",
    # ── 西安 ──
    "大差市": "da chai shi",
    "长陵": "chang ling",
    "缪家寨": "miao jia zhai",
    "景家堡": "jing jia bu",
    "西堡": "xi bu",
    # ── 重庆 ──
    "曾家岩": "zeng jia yan",
    "长福路": "chang fu lu",
    "佛图关": "fo tu guan",
    "白佛桥": "bai fo qiao",  # 成都白佛桥，佛读 fó
    "小什字": "xiao shi zi",
    # ── 南京 ──
    "大校场": "da jiao chang",
    "卡子门": "ka zi men",
    "小行": "xiao hang",
    "长芦": "chang lu",
    "六合开发区": "lu he kai fa qu",  # 六合 Lùhé，六读 lù
    "石湫": "shi qiu",
    "梦都大街": "meng du da jie",  # 梦都 Mèngdū，都读 dū
    "梦都大街东": "meng du da jie dong",
    "泉都大街": "quan du da jie",  # 泉都 Quándū，都读 dū
    "河海大学·佛城西路": "he hai da xue fo cheng xi lu",
    # ── 长沙 ──
    "朝阳村": "chao yang cun",
    "朝阳": "chao yang",  # 杭州朝阳站，朝读 cháo
    "荆长路": "jing chang lu",  # 荆长路 Jǐngcháng lù，长读 cháng
    "白鸽咀": "bai ge zui",
    "长丰": "chang feng",
    "长庆": "chang qing",
    # ── 青岛 ──
    "朝阳山": "chao yang shan",
    # ── 武汉 ──
    "长港路": "chang gang lu",  # 长读 cháng
    "长岭山": "chang ling shan",  # 长读 cháng
    "沌阳大道": "zhuan yang da dao",  # 沌读 zhuàn（武汉地名）
    "沌口": "zhuan kou",
    "黄陂广场": "huang pi guang chang",  # 黄陂 Huángpí，陂读 pí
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
