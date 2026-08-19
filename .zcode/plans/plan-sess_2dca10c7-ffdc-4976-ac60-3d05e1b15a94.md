# 新增「台北 (Taipei)」城市支持实现计划

按既往新增城市（如福州 `fuzhou`、伦敦 `london`）的标准流程，为 `subway-typing` 完整接入台北捷运。全部在本地生成、集成并验证，不直接部署上线。

---

## 1. 数据来源与规则定义

* **站点与线网数据**：高德地图地铁接口 `7101_drw_taibei.json`（支持文湖线 BR、淡水信义线 R、松山新店线 G、中和新芦线 O、板南线 BL、环状线 Y、机场捷运等运营中线路，排除猫空缆车等非标准捷运线路）。
* **轨道几何与场景地图**：OpenStreetMap (OSM) Overpass API 抓取台北捷运轨道、河流（淡水河、基隆河、新店溪等）、主干道与地标（台北车站、台北101/世贸、西门、中正纪念堂等）。
* **城市边界**：使用 Nominatim / OSM 台北行政边界，经过平滑与中心归一化处理。
* **拼音方案**：自动生成标准分词拼音（`fullPinyin` / `pinyin`），并在 `data/pinyin_overrides.py` 中处理台湾地区地名多音字。

---

## 2. 具体实施步骤

### 步骤 1：配置与数据提取脚本扩展
1. **`data/align_metro_to_amap.py`**：
   - 添加 `taipei: "7101"`（`source_key: "taibei"`），配置台北线路 ID（`br`, `r`, `g`, `o`, `bl`, `y` 等）、标准色号及中文/英文命名规则。
2. **`data/generate_city_boundaries.py`**：
   - 在 `CITY_OSM_QUERIES` 中增加台北边界配置 `taipei: "Taipei, Taiwan"`。
3. **`data/generate_city_map_scenes.py`**：
   - 配置 `taipei` 的 `bbox`、水系（`water`）、主干道路（`roads`）与代表地标（`landmarks`），设置 `scene_line_identity`。
4. **`data/pinyin_overrides.py`**：
   - 检查并补全台北特有站名多音字校正（如「唭哩岸」、「景美」等）。

### 步骤 2：生成静态资产并落盘
1. 运行数据对齐与生成命令：
   - `python3 data/align_metro_to_amap.py --city taipei` ➡️ 生成 `src/data/taipei-metro.json`
   - `python3 data/generate_city_boundaries.py` ➡️ 更新 `src/data/city-boundaries.json`
   - `python3 data/generate_city_map_scenes.py --city taipei` ➡️ 生成 `src/data/taipei-map-scene.json`、哈希化并 gzip 压缩输出至 `public/map-scenes/taipei.<hash>.json(.gz)`，同步更新 `src/data/map-scene-manifest.json`

### 步骤 3：前端与服务端接入
1. **`src/lib/metro-data.ts`**：
   - 导入 `taipeiData`，注册至 `cityMap`。
   - 将 `{ id: "taipei", name: "台北" }` 加入 `CITY_ORDER`。
2. **`server/pk/random-route.ts`**：
   - 检查台北线路字符数是否满足 1:1 PK 随机选线规则（>=219字符），必要时微调或确认资格。

### 步骤 4：测试套件更新与本地全量验证
1. **Python 单元测试**：
   - 更新 `data/test_align_metro_to_amap.py`、`data/test_generate_city_boundaries.py`、`data/test_generate_city_map_scenes.py` 并运行 `python3 -m unittest discover -s data -p 'test_*.py'`。
2. **TypeScript & 业务单元测试**：
   - 在 `src/lib/metro-data.test.ts` 中添加台北线路数、站点数和搜索测试。
   - 运行 `npm test`（覆盖 typing 引擎、map 渲染、排行榜与 sidecar 测试）。
3. **构建与离线预算验证**：
   - 验证场景压缩包体积 `<= 60 KiB`（`python3 data/generate_city_map_scenes.py --all --validate-only`）。
   - 运行 `npx tsc --noEmit`、`npm run lint` 和 `npm run build`。
4. **文档同步**：
   - 更新 `README.md` 与 `docs/MAINTAINER_GUIDE.md` 中的城市数量与审计表。

---

## 3. 本地验证与交付
* 启动本地开发服务 `npm run dev`，在本地浏览器测试台北城市切换、自由模式/限时挑战打字、地图循迹及站牌显示。
* 不向生产环境发布或执行远程部署。