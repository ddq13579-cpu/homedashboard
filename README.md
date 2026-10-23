# 家庭提醒看板

## 运行

```bash
npm install
npm start
```

访问时间信息录入管理端：`http://localhost:8080/admin/`。浏览器看板展示页面已移除，展示输出仅保留 PNG 图片。

周期事件可选择每周、每月或“中国大陆工作日”重复。每月可勾选 1 至 31 日；当月没有所选日期时跳过该次。服务会按年度从 [NateScarlet/holiday-cn](https://github.com/NateScarlet/holiday-cn) 获取国务院办公厅节假日与调休数据，并在 `data/holiday-cache/` 缓存 24 小时；法定节假日不会生成工作日事件，周末调休工作日会生成事件。

保存单次或周期事件时，选择“保存并在明日事件里提醒”才会让该事件显示在 PNG 看板的明日提醒区域；普通“保存”的事件仍正常显示在日历与当天区域，但不会进入明日提醒。

PNG 看板上的单次事件在事件日期全天显示，到当天结束后撤下并归档。周期事件每次开始后显示 30 分钟，然后从看板撤下；整条周期记录在周期结束后的次日归档。出差的出发和回家提醒各自显示 30 分钟后撤下，整趟记录在回家时间后一小时归档。

PNG 看板首行会在农历后显示当天的二十四节气和中国大陆法定节假日；没有匹配信息时，该区域留空。

## 墨水屏 PNG 输出

服务会保留原有的管理端输入接口，并用 Pillow 直接绘制固定 **800 × 480**、4 级灰度的 PNG；不依赖浏览器或截图。农历日期复用 Node 的现有 `Intl` 农历日历能力。启动时、日程新增/删除后，以及每 15 分钟会刷新一次图片。输出文件是 `output/dashboard.png`。

使用 Docker Compose 部署时，Nginx 会在 `http://设备IP:8081/dashboard.png` 提供该图片；墨水屏只需定时抓取这个地址。图片以临时文件生成并原子替换，设备不会读到半张图片。

Docker 镜像内已安装 Python、Pillow 和 Noto CJK 中文字体。非 Docker 运行时，需安装相同依赖后执行：

```bash
python3 generate_dashboard.py
```

管理端源码位于 `vue-family/`。修改后执行以下命令，并将 `vue-family/dist/` 同步到 `admin/` 后再部署：

```bash
cd vue-family
npm install
npm run build
```

## 配置

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `PORT` | `8080` | 服务端口 |
| `DB_PATH` | `data/database.sqlite` | SQLite 文件路径 |
| `WEATHER_TEXT` | `天气待配置` | 本地天气兜底文案，例如 `☀️ 晴` |
| `WEATHER_TEMPERATURE` | `--` | 本地天气兜底温度 |
| `WEATHER_HIGH` | `--` | 本地天气兜底最高温度 |
| `WEATHER_LOW` | `--` | 本地天气兜底最低温度 |
| `WEATHER_HUMIDITY` | `--` | 本地天气兜底湿度 |
| `WEATHER_CITY` | `上海` | 天气接口所用城市 |
| `WEATHER_PROVIDER` | `qweather` | 天气提供商，可选 `qweather`、`wttr`、`openweathermap`、`weatherapi` |
| `QWEATHER_API_KEY` | `--` | 和风天气 API Key（优先于 `WEATHER_API_KEY`） |
| `QWEATHER_API_HOST` | `--` | 和风天气控制台“设置”中的专属 API Host，必填 |
| `QWEATHER_LOCATION` | `121.382,31.112` | 和风天气经纬度，格式为“经度,纬度” |
| `WEATHER_API_KEY` | `--` | `openweathermap`、`weatherapi` 或和风天气的兼容 API Key |
| `WEATHER_API_URL` | `--` | 自定义天气接口地址，优先级最高 |

和风天气需要同时配置 API Key 与专属 API Host。复制 `.env.example` 为 `.env` 后填入两项配置；Docker Compose 会自动加载该文件。

## 出差规则

出差必须选择爸爸或妈妈，并填写地点、出发日期/时间与回家日期/时间。每趟出差会创建同一关联组内的两条 30 分钟提醒（出发、回家），两条提醒默认显示在 PNG 的明日提醒区域；各自结束时从看板撤下。删除其中任何一项会删除整趟出差。出发开始到返回开始期间，对应人物显示为不在家；回家时间后一小时，整趟出差记录自动归档。事件开始和周期提醒结束时图片会立即刷新；到期归档检查每秒执行。

> 管理端目前未设登录保护。部署到任何非受信任网络前，请先在反向代理层配置访问认证。
