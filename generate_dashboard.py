#!/usr/bin/env python3
"""Render the 800x480 E-Ink dashboard from the existing Home Dashboard API."""

import argparse
import json
import os
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from urllib.request import urlopen

from PIL import Image, ImageDraw, ImageFont

WIDTH, HEIGHT = 800, 480
ROOT = Path(__file__).resolve().parent
DEFAULT_OUTPUT = Path(os.environ.get("EINK_OUTPUT_DIR", ROOT / "output")) / "dashboard.png"
FONT_CANDIDATES = [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Light.ttc",
]


def find_font(bold=False):
    candidates = FONT_CANDIDATES[:]
    if bold:
        candidates.sort(key=lambda item: "Bold" not in item)
    for candidate in candidates:
        if Path(candidate).is_file():
            return candidate
    raise RuntimeError("找不到可显示中文的字体。请安装 fonts-noto-cjk，或设置 EINK_FONT_PATH。")


def font(size, bold=False):
    path = os.environ.get("EINK_FONT_PATH") or find_font(bold)
    try:
        return ImageFont.truetype(path, size, index=0)
    except OSError as error:
        raise RuntimeError(f"无法加载中文字体 {path}: {error}") from error


FONTS = {}


def f(size, bold=False):
    key = (size, bold)
    if key not in FONTS:
        FONTS[key] = font(size, bold)
    return FONTS[key]


def fetch_json(api_base, endpoint):
    url = f"{api_base.rstrip('/')}{endpoint}"
    with urlopen(url, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


def parse_datetime(value):
    return datetime.fromisoformat(str(value).replace(" ", "T"))


def date_key(value):
    return value.strftime("%Y-%m-%d")


def events_for_day(events, target):
    start = datetime.combine(target.date(), datetime.min.time())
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


def text(draw, xy, value, size, bold=False, fill=0, anchor=None):
    draw.text(xy, value, font=f(size, bold), fill=fill, anchor=anchor)


def ellipsis(draw, value, max_width, font_obj):
    if draw.textlength(value, font=font_obj) <= max_width:
        return value
    suffix = "…"
    while value and draw.textlength(value + suffix, font=font_obj) > max_width:
        value = value[:-1]
    return value + suffix


def draw_weather(draw, weather):
    x = 512
    condition = str(weather.get("text") or "天气待配置").replace("☀️ ", "").replace("☁️ ", "").replace("🌧️ ", "")
    temperature = weather.get("temperature", "--")
    text(draw, (x, 16), f"{temperature}℃", 37, True)
    text(draw, (x + 118, 28), condition, 19, True)
    high, low = weather.get("high", "--"), weather.get("low", "--")
    text(draw, (x, 59), f"{high}° / {low}°    湿度 {weather.get('humidity', '--')}%", 15)
    air = weather.get("air_quality", "--")
    text(draw, (x, 79), f"{weather.get('city', '本地')}  空气质量 {air}", 14)


def draw_event_column(draw, x, width, title, events):
    text(draw, (x, 119), f"■ {title}", 24, True)
    content_top, content_bottom = 158, 422
    if not events:
        text(draw, (x + 6, 215), "暂无安排", 19)
        return
    count = len(events)
    # Use compact one-line items for dense schedules; show detail only when room permits.
    show_detail = count <= 3
    item_height = 60 if show_detail else max(38, min(52, (content_bottom - content_top) // count))
    gap = max(4, (content_bottom - content_top - item_height * count) // max(1, count - 1))
    for index, event in enumerate(events):
        y = content_top + index * (item_height + gap)
        time = event_time(event)
        event_name = ellipsis(draw, str(event.get("title") or "未命名事件"), width - 80, f(19, True))
        text(draw, (x, y), time, 18, True)
        draw.ellipse((x + 61, y + 7, x + 68, y + 14), fill=0)
        text(draw, (x + 78, y - 2), event_name, 19, True)
        if show_detail:
            if event.get("allDay"):
                detail = "全天安排"
            elif event.get("end") and event.get("start"):
                detail = f"{event_time(event)} - {str(event['end']).replace('T', ' ').split(' ')[1][:5]}"
            else:
                detail = "家庭日程"
            text(draw, (x + 78, y + 26), ellipsis(draw, detail, width - 80, f(14)), 14, fill=70)
        if index < count - 1:
            line_y = y + 20
            draw.line((x + 64, line_y, x + 64, min(y + item_height + gap - 4, content_bottom)), fill=100, width=1)


def render(api_base, output):
    try:
        context = fetch_json(api_base, "/api/dashboard/context")
        now = parse_datetime(context["local_time"])
        lunar = context.get("lunar") or "农历信息暂不可用"
    except Exception:
        now = datetime.now()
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
    text(draw, (22, 10), now.strftime("%m/%d"), 47, True)
    weekday = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"][now.weekday()]
    text(draw, (177, 23), weekday, 27, True)
    text(draw, (24, 62), now.strftime("%Y年%-m月%-d日"), 17)
    text(draw, (210, 63), lunar, 16, fill=55)
    draw_weather(draw, weather)
    draw.line((20, 105, 780, 105), fill=0, width=2)
    draw.line((438, 117, 438, 422), fill=0, width=1)
    draw_event_column(draw, 25, 385, "今日事件", events_for_day(events, now))
    draw_event_column(draw, 460, 310, "明日时间", events_for_day(events, now + timedelta(days=1)))
    if events_error:
        text(draw, (25, 397), "日程数据暂不可用", 14, fill=70)
    draw.line((20, 433, 780, 433), fill=0, width=2)
    text(draw, (24, 446), "家庭看板", 14)
    text(draw, (400, 446), f"最近更新：{now.strftime('%H:%M')}", 14, anchor="ma")
    text(draw, (776, 446), "服务器在线", 14, anchor="ra")

    # Four grayscale levels make the file small and friendly to E-Ink decoders.
    image = image.point(lambda value: 0 if value < 43 else 85 if value < 128 else 170 if value < 213 else 255)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".png", delete=False) as temp:
        temp_name = temp.name
    try:
        image.save(temp_name, "PNG", optimize=True)
        os.replace(temp_name, output)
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
