# 家庭提醒看板

## 运行

```bash
npm install
npm start
```

访问看板：`http://localhost:8080/`；管理端：`http://localhost:8080/admin/`。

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
| `WEATHER_PROVIDER` | `wttr` | 天气提供商，可选 `wttr`、`openweathermap`、`weatherapi` |
| `WEATHER_API_KEY` | `--` | `openweathermap` 或 `weatherapi` 的 API Key |
| `WEATHER_API_URL` | `--` | 自定义天气接口地址，优先级最高 |

## 出差规则

出差必须选择爸爸或妈妈，分别使用固定的蓝色和粉色，不会与普通事件颜色重叠。每趟出差会生成全天、出发、返回三项记录；删除其中任何一项会删除整趟出差。返程结束三小时后，服务会自动清理这三项记录。

> 管理端目前未设登录保护。部署到任何非受信任网络前，请先在反向代理层配置访问认证。
