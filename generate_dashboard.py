#!/usr/bin/env python3
"""Render the 800x480 E-Ink dashboard from the existing Home Dashboard API."""

import argparse
import json
import os
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from urllib.request import urlopen
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw, ImageFont

WIDTH, HEIGHT = 800, 480
ROOT = Path(__file__).resolve().parent
DEFAULT_OUTPUT = Path(os.environ.get("EINK_OUTPUT_DIR", ROOT / "output")) / "dashboard.png"
FONT_CANDIDATES = [
    str(ROOT / "fonts/HarmonyOS_Sans_SC_Regular.ttf"),
    str(ROOT / "fonts/HarmonyOS_Sans_SC_Medium.ttf"),
    str(ROOT / "fonts/HarmonyOS_Sans_SC_Bold.ttf"),
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Light.ttc",
]
BEIJING_TZ = ZoneInfo("Asia/Shanghai")


HARMONYOS_FONT_FILES = {
    400: ROOT / "fonts/HarmonyOS_Sans_SC_Regular.ttf",
    500: ROOT / "fonts/HarmonyOS_Sans_SC_Medium.ttf",
    700: ROOT / "fonts/HarmonyOS_Sans_SC_Bold.ttf",
}


def find_font(weight=400):
    bundled = HARMONYOS_FONT_FILES.get(weight, HARMONYOS_FONT_FILES[400])
    candidates = [
        str(bundled),
        str(Path.home() / "Library/Fonts" / bundled.name),
        "/usr/local/share/fonts/" + bundled.name,
        "/usr/share/fonts/truetype/harmonyos/" + bundled.name,
    ]
    candidates.extend(FONT_CANDIDATES)
    for candidate in candidates:
        if Path(candidate).is_file():
            return candidate
    raise RuntimeError("找不到可显示中文的字体。请安装 HarmonyOS Sans SC，或设置 EINK_FONT_PATH。")


def font(size, weight=400):
    path = os.environ.get("EINK_FONT_PATH") or find_font(weight)
    try:
        return ImageFont.truetype(path, size, index=0)
    except OSError as error:
        raise RuntimeError(f"无法加载中文字体 {path}: {error}") from error


FONTS = {}


def f(size, bold=False, weight=None):
    weight = 700 if bold else (weight or 400)
    key = (size, weight)
    if key not in FONTS:
        FONTS[key] = font(size, weight)
    return FONTS[key]


def fetch_json(api_base, endpoint):
    url = f"{api_base.rstrip('/')}{endpoint}"
    with urlopen(url, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


def parse_datetime(value):
    parsed = datetime.fromisoformat(str(value).replace(" ", "T"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=BEIJING_TZ)
    return parsed.astimezone(BEIJING_TZ)


def date_key(value):
    return value.strftime("%Y-%m-%d")


def events_for_day(events, target):
    target = target.astimezone(BEIJING_TZ)
    start = datetime.combine(target.date(), datetime.min.time(), tzinfo=BEIJING_TZ)
    end = start + timedelta(days=1)
    key = date_key(target)
    output = []
    for event in events:
        days = event.get("daysOfWeek")
        if days is not None:
            if target.weekday() == 6:
                weekday = 0  # FullCalendar uses Sunday=0
            else:
                weekday = target.weekday() + 1
            if weekday not in days:
                continue
            if event.get("startRecur") and key < event["startRecur"]:
                continue
            if event.get("endRecur") and key >= event["endRecur"]:
                continue
        else:
            try:
                if parse_datetime(event["start"]) >= end or parse_datetime(event["end"]) <= start:
                    continue
            except (KeyError, ValueError):
                continue
        output.append(event)
    return sorted(output, key=lambda item: event_time(item))


def event_time(event):
    if event.get("allDay"):
        return "全天"
    if event.get("startTime"):
        return str(event["startTime"])[:5]
    start = str(event.get("start", ""))
    return start.replace("T", " ").split(" ")[1][:5] if " " in start.replace("T", " ") else "全天"


def text(draw, xy, value, size, bold=False, fill=0, anchor=None, weight=None):
    # A light stroke preserves heading emphasis while keeping the rounded glyph shapes.
    draw.text(xy, value, font=f(size, bold, weight), fill=fill, anchor=anchor, stroke_width=1 if bold else 0, stroke_fill=fill)


def ellipsis(draw, value, max_width, font_obj):
    if draw.textlength(value, font=font_obj) <= max_width:
        return value
    suffix = "…"
    while value and draw.textlength(value + suffix, font=font_obj) > max_width:
        value = value[:-1]
    return value + suffix


def dashed_line(draw, x1, y1, x2, y2, fill=90, dash=5, gap=4):
    """Draw a restrained divider that remains legible on grayscale E-Ink."""
    if y1 == y2:
        for x in range(x1, x2, dash + gap):
            draw.line((x, y1, min(x + dash, x2), y2), fill=fill, width=1)
    else:
        for y in range(y1, y2, dash + gap):
            draw.line((x1, y, x2, min(y + dash, y2)), fill=fill, width=1)


def draw_clock_icon(draw, x, y, size=17):
    draw.ellipse((x, y, x + size, y + size), outline=0, width=1)
    mid = x + size // 2
    draw.line((mid, y + 4, mid, y + size // 2), fill=0, width=1)
    draw.line((mid, y + size // 2, x + size - 4, y + size // 2 + 3), fill=0, width=1)


def clean_condition(weather):
    value = str(weather.get("text") or "天气待配置")
    for symbol in ("☀️", "☁️", "🌧️", "❄️", "🌫️", "🌬️", "🌤️", "☀", "☁"):
        value = value.replace(symbol, "")
    return value.strip() or "天气"


def draw_weather_icon(draw, x, y, condition, size=18, icon_code=None):
    """Draw a monochrome equivalent of the corresponding QWeather icon code."""
    code = str(icon_code or "")
    rainy = code.startswith("3") or any(word in condition for word in ("雨", "雷"))
    partly_cloudy = code in {"101", "102", "103"}
    cloudy = partly_cloudy or code in {"104", "151", "152", "153"} or any(word in condition for word in ("云", "阴", "雾", "霾"))
    sunny = code in {"100", "150"} or (not cloudy and not rainy)

    if sunny or partly_cloudy:
        draw.ellipse((x + 2, y, x + size - 2, y + size - 4), outline=0, width=2)
        if sunny:
            return
    if cloudy or rainy:
        draw.ellipse((x + 1, y + 6, x + 10, y + 14), fill=0)
        draw.ellipse((x + 6, y + 3, x + 15, y + 14), fill=0)
        draw.rectangle((x + 4, y + 10, x + size, y + 14), fill=0)
    if rainy:
        draw.line((x + 7, y + 16, x + 5, y + 20), fill=0, width=1)
        draw.line((x + 14, y + 16, x + 12, y + 20), fill=0, width=1)


def temperature_range(weather):
    return f"{weather.get('low', '--')}°～{weather.get('high', '--')}°"


def draw_header(draw, now, lunar, weather):
    weekday = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"][now.weekday()]
    date = f"{now.year}年{now.month}月{now.day}日"
    lunar_display = lunar[2:] if lunar.startswith("农历") else lunar
    condition = clean_condition(weather)
    weekday_size, date_size, detail_size = 35, 36, 27
    weekday_x = 20
    weekday_right = weekday_x + draw.textlength(weekday, font=f(weekday_size))
    first_separator_x = weekday_right + 5
    date_x = first_separator_x + 15
    date_right = date_x + draw.textlength(date, font=f(date_size))
    second_separator_x = date_right + 5
    lunar_x = second_separator_x + 15
    lunar_width = 782 - lunar_x

    text(draw, (weekday_x, 8), weekday, weekday_size)
    text(draw, (first_separator_x, 14), "|", detail_size, fill=90)
    text(draw, (date_x, 8), date, date_size)
    text(draw, (second_separator_x, 14), "|", detail_size, fill=90)
    text(draw, (lunar_x, 14), ellipsis(draw, lunar_display, lunar_width, f(detail_size)), detail_size, fill=55)
    draw_weather_icon(draw, 20, 58, condition, 24, weather.get("icon_code"))
    weather_value = f"今天 {condition} {weather.get('temperature', '--')}°  |  空气质量 {weather.get('air_quality', '--')}"
    text(draw, (52, 56), ellipsis(draw, weather_value, 730, f(detail_size)), detail_size)
    draw.line((18, 100, 782, 100), fill=0, width=1)


def draw_today_section(draw, events):
    x, right = 18, 550
    text(draw, (x, 108), "今天", 29, True)
    dashed_line(draw, x, 146, right - 14, 146)
    # Doubling the reminder type requires taller rows; show the four entries that
    # fit cleanly above the weather footer instead of allowing text to overlap.
    events = events[:4]
    if not events:
        text(draw, ((x + right) // 2, 263), "今天没有安排", 23, True, anchor="mm")
        return
    # A 54 px time label such as "08:00" needs a wider column than the
    # original layout; retain a clear gap before the reminder title.
    time_right = x + 182
    title_x = time_right + 17
    row_top, row_height = 152, 65
    for index, event in enumerate(events):
        y = row_top + index * row_height
        draw_clock_icon(draw, x + 2, y + 19, 24)
        text(draw, (x + 34, y + 3), event_time(event), 54, True)
        draw.line((time_right, y + 7, time_right, y + 56), fill=110, width=1)
        title = ellipsis(draw, str(event.get("title") or "未命名事件"), right - title_x - 15, f(50, True))
        text(draw, (title_x, y + 5), title, 50, True)
        if index < len(events) - 1:
            dashed_line(draw, x, y + row_height - 1, right - 14, y + row_height - 1, fill=135, dash=4, gap=5)


def draw_tomorrow_section(draw, events):
    x, right = 568, 782
    text(draw, (x, 110), "明天", 27, True)
    dashed_line(draw, x, 146, right, 146)
    events = events[:4]
    if not events:
        text(draw, ((x + right) // 2, 263), "明天没有安排", 18, anchor="mm")
        return
    row_top, row_height = 154, 65
    for index, event in enumerate(events):
        y = row_top + index * row_height
        draw.ellipse((x + 3, y + 25, x + 8, y + 30), fill=0)
        title = ellipsis(draw, str(event.get("title") or "未命名事件"), right - x - 22, f(44))
        text(draw, (x + 18, y + 8), title, 44)
        if index < len(events) - 1:
            dashed_line(draw, x, y + row_height - 1, right, y + row_height - 1, fill=150, dash=3, gap=6)


def draw_weather_footer(draw, weather, now):
    draw.line((18, 415, 782, 415), fill=0, width=1)
    tomorrow = weather.get("tomorrow") or {}
    tomorrow_condition = clean_condition(tomorrow) if tomorrow else "待更新"
    weather_size, updated_size = 32, 30
    updated_value = f"更新于 {now.strftime('%H:%M')}"
    updated_width = draw.textlength(updated_value, font=f(updated_size))
    weather_max_width = 782 - 52 - updated_width - 20
    draw_weather_icon(draw, 20, 429, tomorrow_condition, 24, tomorrow.get("icon_code"))
    tomorrow_value = f"明天天气：{tomorrow_condition} {temperature_range(tomorrow)}"
    text(draw, (52, 425), ellipsis(draw, tomorrow_value, weather_max_width, f(weather_size)), weather_size)
    text(draw, (782, 427), updated_value, updated_size, fill=90, anchor="rt")


def render(api_base, output):
    try:
        context = fetch_json(api_base, "/api/dashboard/context")
        now = parse_datetime(context["local_time"])
        lunar = context.get("lunar") or "农历信息暂不可用"
    except Exception:
        now = datetime.now(BEIJING_TZ)
        lunar = os.environ.get("EINK_LUNAR_TEXT", "农历信息暂不可用")
    try:
        events = fetch_json(api_base, "/api/events")
    except Exception as error:
        events = []
        events_error = f"事件读取失败: {error}"
    else:
        events_error = None
    try:
        weather = fetch_json(api_base, "/api/weather")
    except Exception:
        weather = {"text": "天气暂不可用", "temperature": "--", "high": "--", "low": "--", "humidity": "--", "air_quality": "--"}

    image = Image.new("L", (WIDTH, HEIGHT), 255)
    draw = ImageDraw.Draw(image)
    draw_header(draw, now, lunar, weather)
    draw.line((550, 109, 550, 404), fill=0, width=1)
    draw_today_section(draw, events_for_day(events, now))
    draw_tomorrow_section(draw, events_for_day(events, now + timedelta(days=1)))
    draw_weather_footer(draw, weather, now)

    # Four grayscale levels make the file small and friendly to E-Ink decoders.
    image = image.point(lambda value: 0 if value < 43 else 85 if value < 128 else 170 if value < 213 else 255)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".png", delete=False) as temp:
        temp_name = temp.name
    try:
        image.save(temp_name, "PNG", optimize=True)
        os.replace(temp_name, output)
        os.chmod(output, 0o644)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)
    print(f"已生成 {output}（{WIDTH}x{HEIGHT}）")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="生成 800x480 电子纸家庭看板")
    parser.add_argument("--api-base", default=os.environ.get("DASHBOARD_API_BASE", "http://127.0.0.1:8080"))
    parser.add_argument("--output", type=Path, default=Path(os.environ.get("EINK_OUTPUT_FILE", DEFAULT_OUTPUT)))
    args = parser.parse_args()
    render(args.api_base, args.output)
