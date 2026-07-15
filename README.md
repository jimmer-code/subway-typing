# subway-typing · 地铁打字

国内版 densyatyping 风格地铁站名打字站。站名拼音/双拼/汉字练习，首页灰轨铺开，通关线路按官方色点亮。

- **线上**: https://typing.lemonation.cloud  
- **源码**: `/Users/jimmymacmini/workspace/subway-typing`  
- **对标逆向**: `/Users/jimmymacmini/workspace/sandbox/reverse/cases/densyatyping-frontend/REPORT.md`

## 技术栈

- Next.js 16（`output: "export"` 纯静态）+ React 19 + TypeScript + Tailwind 4  
- 无后端；进度在浏览器 `localStorage`  
- 部署：本地 build → rsync → 腾讯云 Caddy 静态托管

## 本地开发

```bash
cd /Users/jimmymacmini/workspace/subway-typing
npm install
npm run dev          # http://localhost:3000 （被占用会用 3001）
npx tsc --noEmit     # 类型检查
```

## 部署（生产）

```bash
bash /Users/jimmymacmini/ops-hub/deploy/subway-typing/deploy.sh
```

脚本做：`npm run build` → `out/` rsync 到 `ubuntu@43.131.233.151:/var/www/typing.lemonation.cloud` → 确保 Caddy site → 探活。

| 项 | 值 |
|----|-----|
| 服务器 | ops-hub `tencent` · `43.131.233.151` |
| 静态目录 | `/var/www/typing.lemonation.cloud` |
| 域名 | `typing.lemonation.cloud` |
| 运维资产 | `/Users/jimmymacmini/ops-hub/deploy/subway-typing/` |

SSH 密码：`ops secrets get TENCENT_SSH_PASSWORD`（ops-hub）。

## 目录结构

```
src/
  app/page.tsx              # 首页：城市切换、输入方式、HomeCanvas
  app/play/[city]/page.tsx  # 冒险 / 环线挑战 选线开局
  app/lines/[city]/page.tsx # 线路站一览
  components/
    HomeCanvas.tsx          # 首页 Canvas：地界 + Dijkstra 灰轨 + 通关彩线
    MetroMap.tsx            # 游玩 SVG 地图：列车中心、相机 λ=6 平滑
    TypingGame.tsx          # 打字 UI / 键位 / IME 汉字
  data/*-metro.json         # 城轨数据（站序、色、坐标、拼音）
  data/shenzhen-boundary.json
  lib/
    typing-engine.ts        # 匹配、退格、WPM、目标串
    shuangpin.ts            # 六套双拼表（对齐 BlueSky-07/Shuang）
    storage.ts              # localStorage：设置、通关线路、成绩
    metro-data.ts           # 城市数据入口
    types.ts
data/
  pinyin_overrides.py       # 地名多音字权威全拼
  city_lines_raw.py         # 北上广站表源
  build_cities_from_osm_nodes.py  # OSM 坐标拼数据
```

## 功能要点

| 能力 | 说明 |
|------|------|
| 城市 | 深圳 / 北京 / 上海 / 广州（`CITY_ORDER` + `src/data/*-metro.json`） |
| 输入 | 全拼 · 双拼（小鹤/自然码/搜狗/微软/加加/ABC）· **汉字**（系统 IME） |
| 模式 | 冒险（选线/搜站）· 环线挑战（60s 整线） |
| 通关点亮 | 打完整条线 → `clearLine(city, lineId)` → 首页灰轨上叠官方色 |
| 相机 | 对齐 densya：zoom=2.5，exp smooth λ=6，transform 用实时 cam |
| WPM | densya 口径：`正确键数/分钟`（不是英文 ÷5）；见 `calculateStats` |

### 打字引擎约定

- **错键不写入** typed；只红闪 miss。  
- **miss 时按删除**：只清红闪，不删已正确字符（避免连环误删）。  
- 站名可含数字（如上海 `虹桥2号航站楼`）：全拼/双拼/汉字都支持 `0-9`。  
- 多音字：`data/pinyin_overrides.py` → 同步进 JSON；例：`长岭陂=chang ling pi`，`什刹海=shi cha hai`。

### localStorage keys

- `subway-typing:settings` — 输入方式、双拼方案  
- `subway-typing:city` — 当前城市  
- `subway-typing:unlocked` — `unlockedStations` / `unlockedLines`（通关为 `city:lineId`，如 `shenzhen:1`）· 成绩  
- `subway-typing:theme` — day/night  

## 数据与拼音

```bash
# 修地名读音后刷 JSON（在项目 data/ 下）
python3 -c "
from pathlib import Path
import json, sys
sys.path.insert(0,'data')
from pinyin_overrides import OVERRIDES
# 对 src/data/*-metro.json 按站名覆盖 fullPinyin/pinyin
"
# 北上广重生成（需 /tmp/*-nodes.json OSM 节点）见 data/build_cities_from_osm_nodes.py
```

深圳线路色在 JSON 的 `color` 字段（1 绿 `#00ab39`、4 红 `#dc241f` 等）。

## 已知边界

- 汉字模式依赖系统 IME；焦点在隐藏 input。  
- 环线/冒险须**打完整线站序**（正或逆）才点亮该线。  
- 上海部分站坐标 OSM 不全时有沿线插值，几何可能略偏。  
- 首页地界目前主要服务深圳（`shenzhen-boundary.json`）。  
- 音效默认关。

## 给下一个 Agent

1. 先读本 README + `ops-hub/deploy/subway-typing/SOURCE.md`。  
2. 改玩法优先摸 `TypingGame` / `typing-engine` / `shuangpin`；改地图摸 `HomeCanvas` / `MetroMap`。  
3. 部署只跑上面的 `deploy.sh`，不要手改服务器乱目录。  
4. 用户主 Chrome profile 禁止自动化；浏览器测本地用 `localhost`。  
5. 提交前：`npx tsc --noEmit`；勿提交 `.cache/`、`__pycache__/`、`node_modules/`、`out/`。
