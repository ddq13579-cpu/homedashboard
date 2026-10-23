const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function loadLocalEnvFile(filePath) {
    try {
        for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const separator = line.indexOf('=');
            if (separator < 1) continue;
            const key = line.slice(0, separator).trim();
            let value = line.slice(separator + 1).trim();
            if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
                value = value.slice(1, -1);
            }
            if (process.env[key] === undefined) process.env[key] = value;
        }
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('读取 .env 失败:', error.message);
    }
}

loadLocalEnvFile(path.join(__dirname, '.env'));

const { spawn } = require('child_process');
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const { Solar } = require('lunar-javascript');
const { getWeatherData, normalizeWeatherPayload } = require('./weather');

const app = express();
const port = Number(process.env.PORT) || 8080;
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'database.sqlite');
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me';
const holidayCacheDirectory = path.join(__dirname, 'data', 'holiday-cache');
const CHINA_HOLIDAY_DATA_URL = 'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master';
const CHINA_HOLIDAY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) console.error('数据库连接失败:', err.message);
});

const EVENT_TYPES = new Set(['single', 'recurring', 'trip']);
const REPEAT_TYPES = new Set(['daily', 'weekly', 'monthly', 'working_days']);
const EVENT_TIME_ZONE = 'Asia/Shanghai';
const EVENT_TIME_ZONE_OFFSET = '+08:00';
const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const TRIP_PEOPLE = {
    father: { label: '爸爸', color: '#2563EB' },
    mother: { label: '妈妈', color: '#DB2777' }
};
const LOCAL_WEATHER = {
    text: process.env.WEATHER_TEXT || '天气待配置',
    temperature: process.env.WEATHER_TEMPERATURE || '--',
    high: process.env.WEATHER_HIGH || '--',
    low: process.env.WEATHER_LOW || '--',
    humidity: process.env.WEATHER_HUMIDITY || '--',
    comfort: process.env.WEATHER_COMFORT || '--',
    air_quality: process.env.WEATHER_AIR_QUALITY || '--',
    city: process.env.WEATHER_CITY || process.env.LOCATION || process.env.CITY || '上海'
};

let einkRenderRunning = false;
let einkRenderQueued = false;

function requestEinkRender(reason) {
    if (einkRenderRunning) {
        einkRenderQueued = true;
        return;
    }
    einkRenderRunning = true;
    const renderer = spawn('python3', [path.join(__dirname, 'generate_dashboard.py')], {
        env: { ...process.env, DASHBOARD_API_BASE: `http://127.0.0.1:${port}` },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let errorOutput = '';
    renderer.stderr.on('data', (data) => { errorOutput += data.toString(); });
    renderer.on('error', (err) => console.error(`墨水屏图片刷新失败（${reason}）:`, err.message));
    renderer.on('close', (code) => {
        einkRenderRunning = false;
        if (code === 0) console.log(`墨水屏图片刷新完成（${reason}）`);
        else console.error(`墨水屏图片刷新失败（${reason}）:`, errorOutput.trim() || `退出码 ${code}`);
        if (einkRenderQueued) {
            einkRenderQueued = false;
            requestEinkRender('合并刷新');
        }
    });
}

app.use(express.json({ limit: '32kb' }));

function requireAdminAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Basic ')) {
        res.set('WWW-Authenticate', 'Basic realm="Admin"');
        return res.status(401).json({ error: '需要管理员认证' });
    }

    const encoded = authHeader.slice('Basic '.length);
    let decoded;
    try {
        decoded = Buffer.from(encoded, 'base64').toString('utf8');
    } catch {
        res.set('WWW-Authenticate', 'Basic realm="Admin"');
        return res.status(401).json({ error: '认证头格式无效' });
    }

    const separator = decoded.indexOf(':');
    if (separator === -1) {
        res.set('WWW-Authenticate', 'Basic realm="Admin"');
        return res.status(401).json({ error: '认证信息不完整' });
    }

    const username = decoded.slice(0, separator);
    const password = decoded.slice(separator + 1);
    if (username !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) {
        res.set('WWW-Authenticate', 'Basic realm="Admin"');
        return res.status(401).json({ error: '管理员用户名或密码错误' });
    }

    next();
}

function run(sql, params = []) {
    return new Promise((resolve, reject) => db.run(sql, params, function onRun(err) {
        if (err) reject(err);
        else resolve({ id: this.lastID, changes: this.changes });
    }));
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
    }));
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => db.get(sql, params, (err, row) => {
        if (err) reject(err);
        else resolve(row);
    }));
}

function toDatePart(value) {
    return value.slice(0, 10);
}

function toDateTime(date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: EVENT_TIME_ZONE,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(date).reduce((result, part) => {
        if (part.type !== 'literal') result[part.type] = part.value;
        return result;
    }, {});
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

function parseEventDateTime(value) {
    return new Date(`${value.replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`);
}

function isChinaHolidayCalendar(data, year) {
    return data && data.year === year && Array.isArray(data.days) && data.days.every((day) =>
        typeof day.date === 'string' && typeof day.isOffDay === 'boolean'
    );
}

async function getChinaHolidayCalendar(year) {
    const cachePath = path.join(holidayCacheDirectory, `${year}.json`);
    let cached;
    try {
        cached = JSON.parse(await fs.promises.readFile(cachePath, 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw new Error(`读取 ${year} 年节假日缓存失败: ${error.message}`);
    }

    if (cached && isChinaHolidayCalendar(cached.data, year) && Date.now() - cached.fetchedAt < CHINA_HOLIDAY_CACHE_TTL_MS) {
        return cached.data;
    }

    try {
        const response = await fetch(`${CHINA_HOLIDAY_DATA_URL}/${year}.json`);
        if (!response.ok) throw new Error(`数据源返回 HTTP ${response.status}`);
        const data = await response.json();
        if (!isChinaHolidayCalendar(data, year)) throw new Error('数据格式无效');
        await fs.promises.mkdir(holidayCacheDirectory, { recursive: true });
        const temporaryPath = `${cachePath}.${process.pid}.tmp`;
        await fs.promises.writeFile(temporaryPath, JSON.stringify({ fetchedAt: Date.now(), data }), 'utf8');
        await fs.promises.rename(temporaryPath, cachePath);
        return data;
    } catch (error) {
        if (cached && isChinaHolidayCalendar(cached.data, year)) return cached.data;
        throw new Error(`获取 ${year} 年中国大陆节假日数据失败: ${error.message}`);
    }
}

async function chinaWorkingDayDates(startDate, endDate) {
    const nextLocalDate = (date) => toDateTime(
        new Date(parseEventDateTime(`${date} 00:00:00`).getTime() + 24 * 60 * 60 * 1000)
    ).slice(0, 10);
    const years = new Set();
    for (let current = startDate; current <= endDate; current = nextLocalDate(current)) {
        years.add(Number(current.slice(0, 4)));
    }
    const calendars = await Promise.all([...years].map(getChinaHolidayCalendar));
    const holidayOverrides = new Map(calendars.flatMap((calendar) => calendar.days.map((day) => [day.date, day.isOffDay])));
    const dates = [];

    for (let current = startDate; current <= endDate; current = nextLocalDate(current)) {
        const override = holidayOverrides.get(current);
        const weekday = parseEventDateTime(`${current} 00:00:00`).getDay();
        if (override === false || (override === undefined && weekday >= 1 && weekday <= 5)) dates.push(current);
    }
    return dates;
}

async function chinaPublicHolidayDates(dates) {
    const years = [...new Set(dates.map((date) => Number(date.slice(0, 4))))];
    const calendars = await Promise.all(years.map(getChinaHolidayCalendar));
    const holidayDates = new Set(calendars.flatMap((calendar) => calendar.days
        .filter((day) => day.isOffDay)
        .map((day) => day.date)));
    return new Set(dates.filter((date) => holidayDates.has(date)));
}

function lunarDateText(date) {
    try {
        const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' }).formatToParts(date);
        const month = parts.find((part) => part.type === 'month')?.value;
        const day = Number(parts.find((part) => part.type === 'day')?.value);
        const dayNames = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
        return month && dayNames[day - 1] ? `农历${month}${dayNames[day - 1]}` : '';
    } catch (_) {
        return '';
    }
}

function solarTermText(date) {
    const localDate = toDateTime(date).slice(0, 10).split('-').map(Number);
    return Solar.fromYmd(...localDate).getLunar().getJieQi();
}

async function chinaPublicHolidayNames(date) {
    const dateKey = toDatePart(toDateTime(date));
    const calendar = await getChinaHolidayCalendar(Number(dateKey.slice(0, 4)));
    return calendar.days
        .filter((day) => day.date === dateKey && day.isOffDay)
        .map((day) => day.name);
}

function nextDate(value) {
    const date = parseEventDateTime(`${toDatePart(value)} 00:00:00`);
    date.setTime(date.getTime() + 24 * 60 * 60 * 1000);
    return toDatePart(toDateTime(date));
}

function isValidDateTime(value) {
    if (typeof value !== 'string' || !DATE_TIME_PATTERN.test(value)) return false;
    const date = parseEventDateTime(value);
    return !Number.isNaN(date.getTime()) && toDateTime(date) === value.replace('T', ' ');
}

function isValidDate(value) {
    return typeof value === 'string' && DATE_PATTERN.test(value) && isValidDateTime(`${value} 00:00:00`);
}

function isValidTime(value) {
    if (typeof value !== 'string' || !TIME_PATTERN.test(value)) return false;
    const [hours, minutes] = value.split(':').map(Number);
    return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function parseRepeatDays(value) {
    try {
        const days = JSON.parse(value);
        return Array.isArray(days) && days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) ? days : null;
    } catch {
        return null;
    }
}

function parseRepeatDates(value) {
    try {
        const dates = JSON.parse(value);
        return Array.isArray(dates) && dates.every((date) => Number.isInteger(date) && date >= 1 && date <= 31) ? dates : null;
    } catch {
        return null;
    }
}

async function migrate() {
    await run(`CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        event_type TEXT NOT NULL,
        start_time DATETIME NOT NULL,
        end_time DATETIME NOT NULL,
        is_all_day INTEGER DEFAULT 0,
        color TEXT,
        repeat_type TEXT DEFAULT 'none',
        repeat_days TEXT,
        repeat_dates TEXT,
        trip_id TEXT,
        person TEXT,
        trip_departure_at TEXT,
        trip_return_at TEXT,
        cleanup_at INTEGER,
        recurrence_end_date TEXT,
        tomorrow_reminder INTEGER NOT NULL DEFAULT 0,
        exclude_public_holidays INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT
    )`);

    const columns = await all('PRAGMA table_info(events)');
    const names = new Set(columns.map((column) => column.name));
    for (const [name, definition] of Object.entries({
        trip_id: 'TEXT', person: 'TEXT', trip_departure_at: 'TEXT', trip_return_at: 'TEXT', cleanup_at: 'INTEGER', recurrence_end_date: 'TEXT', repeat_dates: 'TEXT', tomorrow_reminder: 'INTEGER NOT NULL DEFAULT 0', exclude_public_holidays: 'INTEGER NOT NULL DEFAULT 0', archived: 'INTEGER NOT NULL DEFAULT 0', archived_at: 'TEXT'
    })) {
        if (!names.has(name)) await run(`ALTER TABLE events ADD COLUMN ${name} ${definition}`);
    }
    await run(`UPDATE events
        SET end_time = datetime(trip_return_at, '+1 hour')
        WHERE event_type = 'trip' AND archived = 0 AND trip_return_at IS NOT NULL
            AND end_time IN (trip_return_at, datetime(trip_return_at, '+30 minutes'))`);
    await run('CREATE INDEX IF NOT EXISTS idx_events_cleanup_at ON events(cleanup_at)');
    await run('CREATE INDEX IF NOT EXISTS idx_events_trip_id ON events(trip_id)');
    await run('CREATE INDEX IF NOT EXISTS idx_events_archived ON events(archived)');
}

async function archiveExpiredEvents() {
    const now = new Date();
    const nowDate = toDatePart(toDateTime(now));
    const nowDateTime = toDateTime(now);
    const result = await run(`
        UPDATE events
        SET archived = 1, archived_at = ?
        WHERE archived = 0 AND (
            (event_type = 'trip' AND end_time <= ?)
            OR (event_type = 'single' AND date(start_time) < ?)
            OR (event_type = 'recurring' AND recurrence_end_date IS NOT NULL AND recurrence_end_date < ?)
        )
    `, [nowDateTime, nowDateTime, nowDate, nowDate]);
    if (result.changes) console.log(`已归档 ${result.changes} 条已结束事件`);
}

async function calendarEvent(row) {
    const event = {
        id: row.id,
        title: row.title,
        allDay: row.is_all_day === 1,
        backgroundColor: row.color,
        borderColor: row.color,
        tomorrowReminder: row.tomorrow_reminder === 1,
        eventType: row.event_type
    };

    if (row.person) event.person = row.person;
    if (row.trip_id) event.tripId = row.trip_id;
    if (row.trip_departure_at) event.tripDepartureAt = row.trip_departure_at;
    if (row.trip_return_at) event.tripReturnAt = row.trip_return_at;

    if (row.event_type === 'single' || row.event_type === 'trip') {
        event.start = `${row.start_time.replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`;
        event.end = `${row.end_time.replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`;
        return [event];
    }

    const start = parseEventDateTime(row.start_time);
    const formatTime = (date) => toDateTime(date).slice(11);
    const recurrenceEndDate = row.recurrence_end_date || toDatePart(row.end_time);
    if (row.repeat_type === 'weekly' && row.exclude_public_holidays === 1) {
        const dates = [];
        for (let date = toDatePart(row.start_time); date <= recurrenceEndDate; date = nextDate(`${date} 00:00:00`).slice(0, 10)) dates.push(date);
        const holidays = await chinaPublicHolidayDates(dates);
        return dates.filter((date) => !holidays.has(date) && (parseRepeatDays(row.repeat_days) || []).includes(parseEventDateTime(`${date} 00:00:00`).getDay())).map((date) => ({
            ...event,
            id: `${row.id}-${date}`,
            start: `${date}T${formatTime(start)}${EVENT_TIME_ZONE_OFFSET}`,
            end: `${toDateTime(new Date(parseEventDateTime(`${date} ${formatTime(start)}`).getTime() + 30 * 60 * 1000)).replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`
        }));
    }
    if (row.repeat_type === 'working_days') {
        const startTime = formatTime(start);
        const dates = await chinaWorkingDayDates(toDatePart(row.start_time), recurrenceEndDate);
        return dates.map((date) => ({
            ...event,
            start: `${date}T${startTime}${EVENT_TIME_ZONE_OFFSET}`,
            end: `${toDateTime(new Date(parseEventDateTime(`${date} ${startTime}`).getTime() + 30 * 60 * 1000)).replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`
        }));
    }

    if (row.repeat_type === 'monthly') {
        const selectedDates = [...new Set(parseRepeatDates(row.repeat_dates) || [])].sort((a, b) => a - b);
        const startDate = toDatePart(row.start_time);
        const startTime = formatTime(start);
        const occurrences = [];
        const monthCursor = new Date(`${startDate.slice(0, 7)}-01T00:00:00Z`);
        const lastMonth = recurrenceEndDate.slice(0, 7);
        while (monthCursor.toISOString().slice(0, 7) <= lastMonth) {
            const year = monthCursor.getUTCFullYear();
            const month = monthCursor.getUTCMonth() + 1;
            const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
            const monthLabel = `${year}-${String(month).padStart(2, '0')}`;
            for (const day of selectedDates) {
                if (day > daysInMonth) continue;
                const date = `${monthLabel}-${String(day).padStart(2, '0')}`;
                if (date < startDate || date > recurrenceEndDate) continue;
                const occurrenceStart = parseEventDateTime(`${date} ${startTime}`);
                occurrences.push({
                    ...event,
                    id: `${row.id}-${date}`,
                    start: `${date}T${startTime}${EVENT_TIME_ZONE_OFFSET}`,
                    end: `${toDateTime(new Date(occurrenceStart.getTime() + 30 * 60 * 1000)).replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`
                });
            }
            monthCursor.setUTCMonth(monthCursor.getUTCMonth() + 1);
        }
        return occurrences;
    }

    event.startTime = formatTime(start);
    event.endTime = formatTime(new Date(start.getTime() + 30 * 60 * 1000));
    event.startRecur = toDatePart(row.start_time);
    event.endRecur = nextDate(`${recurrenceEndDate} 00:00:00`);
    event.daysOfWeek = row.repeat_type === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : parseRepeatDays(row.repeat_days) || [];
    return [event];
}

function adminEvent(row) {
    return {
        ...row,
        is_all_day: Boolean(row.is_all_day),
        repeat_days: row.repeat_days ? parseRepeatDays(row.repeat_days) : null,
        repeat_dates: row.repeat_dates ? parseRepeatDates(row.repeat_dates) : null,
        exclude_public_holidays: row.exclude_public_holidays === 1,
        trip_departure_at: row.trip_departure_at || null,
        trip_return_at: row.trip_return_at || null
    };
}

function validateStandardEvent(body) {
    const { title, event_type, start_time, recurrence_end_date, color, repeat_type, repeat_days, repeat_dates, tomorrow_reminder, exclude_public_holidays } = body;
    const normalizedTitle = typeof title === 'string' ? title.trim() : '';
    if (!normalizedTitle || normalizedTitle.length > 200) return { error: '标题不能为空，且不能超过 200 个字符' };
    if (!EVENT_TYPES.has(event_type) || event_type === 'trip') return { error: '请使用专用出差接口创建出差' };
    if (tomorrow_reminder !== undefined && typeof tomorrow_reminder !== 'boolean') return { error: '明日提醒标识无效' };
    if (exclude_public_holidays !== undefined && typeof exclude_public_holidays !== 'boolean') return { error: '排除法定节假日选项无效' };
    if (!isValidDateTime(start_time)) return { error: '开始时间格式必须为 YYYY-MM-DD HH:mm:ss' };
    const finalEndTime = toDateTime(new Date(parseEventDateTime(start_time).getTime() + 30 * 60 * 1000));
    if (!isValidDateTime(finalEndTime)) return { error: '结束时间格式必须为 YYYY-MM-DD HH:mm:ss' };
    if (parseEventDateTime(start_time) >= parseEventDateTime(finalEndTime)) return { error: '结束时间必须晚于开始时间' };
    if (color !== undefined && !COLOR_PATTERN.test(color)) return { error: '颜色格式必须为 #RRGGBB' };

    if (event_type === 'recurring') {
        if (!REPEAT_TYPES.has(repeat_type)) return { error: '周期事件的重复频率无效' };
        if (!isValidDate(recurrence_end_date) || recurrence_end_date < toDatePart(start_time)) return { error: '重复结束日期必须不早于开始日期' };
        if (repeat_type === 'weekly' && (!Array.isArray(repeat_days) || repeat_days.length === 0 || repeat_days.some((day) => !Number.isInteger(day) || day < 0 || day > 6))) {
            return { error: '每周重复必须设置至少一个有效的星期' };
        }
        if (repeat_type === 'monthly' && (!Array.isArray(repeat_dates) || repeat_dates.length === 0 || repeat_dates.some((date) => !Number.isInteger(date) || date < 1 || date > 31))) {
            return { error: '每月重复必须设置至少一个有效日期（1 至 31）' };
        }
    }
    return {
        value: {
            normalizedTitle,
            finalEndTime,
            recurrenceEndDate: event_type === 'recurring' ? recurrence_end_date : null,
            tomorrowReminder: tomorrow_reminder === true
        }
    };
}

function validateTripEventBody(body) {
    const { person, location, departure_date, departure_time, return_date, return_time, tomorrow_reminder } = body;
    const normalizedLocation = typeof location === 'string' ? location.trim() : '';
    if (!TRIP_PEOPLE[person]) return { error: '出差人员只能选择爸爸或妈妈' };
    if (tomorrow_reminder !== undefined && typeof tomorrow_reminder !== 'boolean') return { error: '明日提醒标识无效' };
    if (!normalizedLocation || normalizedLocation.length > 100) return { error: '请填写不超过 100 个字符的出差地点' };
    if (!isValidDate(departure_date) || !isValidDate(return_date)) return { error: '出发和回家日期无效' };
    if (!isValidTime(departure_time) || !isValidTime(return_time)) return { error: '请选择出发和回家时间' };

    const departureAt = `${departure_date} ${departure_time}:00`;
    const returnAt = `${return_date} ${return_time}:00`;
    if (!isValidDateTime(departureAt) || !isValidDateTime(returnAt) || parseEventDateTime(departureAt) >= parseEventDateTime(returnAt)) {
        return { error: '回家时间必须晚于出发时间' };
    }

    return {
        value: {
            person,
            normalizedLocation,
            departureAt,
            returnAt,
            color: TRIP_PEOPLE[person].color,
            tomorrowReminder: tomorrow_reminder === true
        }
    };
}

app.get('/api/events', async (req, res) => {
    try {
        await archiveExpiredEvents();
        const rows = await all('SELECT * FROM events WHERE archived = 0 ORDER BY start_time');
        res.json((await Promise.all(rows.map(calendarEvent))).flat());
    } catch (err) {
        res.status(500).json({ error: '读取事件失败' });
    }
});

app.get('/api/admin/events', async (req, res) => {
    try {
        await archiveExpiredEvents();
        const rows = await all('SELECT * FROM events WHERE archived = 0 ORDER BY start_time');
        res.json(rows.map(adminEvent));
    } catch (err) {
        res.status(500).json({ error: '读取事件失败' });
    }
});

app.get('/api/admin/archived-events', requireAdminAuth, async (req, res) => {
    try {
        await archiveExpiredEvents();
        const rows = await all('SELECT * FROM events WHERE archived = 1 ORDER BY archived_at DESC, id DESC');
        res.json(rows.map(adminEvent));
    } catch (err) {
        res.status(500).json({ error: '读取归档事件失败' });
    }
});

app.post('/api/events', requireAdminAuth, async (req, res) => {
    const validated = validateStandardEvent(req.body);
    if (validated.error) return res.status(400).json({ error: validated.error });
    const { title, event_type, start_time, is_all_day, color, repeat_type, repeat_days, repeat_dates, exclude_public_holidays } = req.body;
    const finalRepeatType = event_type === 'recurring' ? repeat_type : 'none';
    const finalRepeatDays = event_type === 'recurring' && repeat_type === 'weekly' ? JSON.stringify([...new Set(repeat_days)]) : null;
    const finalRepeatDates = event_type === 'recurring' && repeat_type === 'monthly' ? JSON.stringify([...new Set(repeat_dates)]) : null;
    try {
        const result = await run(`INSERT INTO events (title, event_type, start_time, end_time, is_all_day, color, repeat_type, repeat_days, repeat_dates, recurrence_end_date, tomorrow_reminder, exclude_public_holidays)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [validated.value.normalizedTitle, event_type, start_time, validated.value.finalEndTime, is_all_day ? 1 : 0, color || '#3b82f6', finalRepeatType, finalRepeatDays, finalRepeatDates, validated.value.recurrenceEndDate, validated.value.tomorrowReminder ? 1 : 0, event_type === 'recurring' && repeat_type === 'weekly' && exclude_public_holidays ? 1 : 0]);
        res.status(201).json({ message: '事件添加成功', id: result.id });
        requestEinkRender('日程新增');
    } catch (err) {
        res.status(500).json({ error: '保存事件失败' });
    }
});

app.put('/api/events/:id', requireAdminAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: '无效的事件 ID' });
    const existing = await get('SELECT id FROM events WHERE id = ? AND event_type != ?', [id, 'trip']);
    if (!existing) return res.status(404).json({ error: '事件不存在' });

    const validated = validateStandardEvent(req.body);
    if (validated.error) return res.status(400).json({ error: validated.error });
    const { title, event_type, start_time, is_all_day, color, repeat_type, repeat_days, repeat_dates, exclude_public_holidays } = req.body;
    const finalRepeatType = event_type === 'recurring' ? repeat_type : 'none';
    const finalRepeatDays = event_type === 'recurring' && repeat_type === 'weekly' ? JSON.stringify([...new Set(repeat_days)]) : null;
    const finalRepeatDates = event_type === 'recurring' && repeat_type === 'monthly' ? JSON.stringify([...new Set(repeat_dates)]) : null;

    try {
        await run(`UPDATE events SET title = ?, event_type = ?, start_time = ?, end_time = ?, is_all_day = ?, color = ?, repeat_type = ?, repeat_days = ?, repeat_dates = ?, recurrence_end_date = ?, tomorrow_reminder = ?, exclude_public_holidays = ? WHERE id = ?`, [
            validated.value.normalizedTitle,
            event_type,
            start_time,
            validated.value.finalEndTime,
            is_all_day ? 1 : 0,
            color || '#3b82f6',
            finalRepeatType,
            finalRepeatDays,
            finalRepeatDates,
            validated.value.recurrenceEndDate,
            validated.value.tomorrowReminder ? 1 : 0,
            event_type === 'recurring' && repeat_type === 'weekly' && exclude_public_holidays ? 1 : 0,
            id
        ]);
        res.json({ message: '事件更新成功' });
        requestEinkRender('日程更新');
    } catch (err) {
        res.status(500).json({ error: '更新事件失败' });
    }
});

app.post('/api/trips', requireAdminAuth, async (req, res) => {
    const validated = validateTripEventBody(req.body);
    if (validated.error) return res.status(400).json({ error: validated.error });
    const { person, normalizedLocation, departureAt, returnAt, color, tomorrowReminder } = validated.value;
    const tripId = crypto.randomUUID();
    const tripEndAt = toDateTime(new Date(parseEventDateTime(returnAt).getTime() + 60 * 60 * 1000));
    const cleanupAt = parseEventDateTime(tripEndAt).getTime();
    const title = `${TRIP_PEOPLE[person].label}出差${normalizedLocation}`;

    try {
        const result = await run(`INSERT INTO events (
            title, event_type, start_time, end_time, is_all_day, color, repeat_type, repeat_days,
            trip_id, person, trip_departure_at, trip_return_at, cleanup_at, tomorrow_reminder
        ) VALUES (?, 'trip', ?, ?, 0, ?, 'none', NULL, ?, ?, ?, ?, ?, ?)`, [
            title, departureAt, tripEndAt, color, tripId, person,
            departureAt, returnAt, cleanupAt, 1
        ]);
        res.status(201).json({ message: '出差添加成功', trip_id: tripId, id: result.id });
        requestEinkRender('出差新增');
    } catch (err) {
        console.error('保存出差失败:', err.message);
        res.status(500).json({ error: '保存出差失败' });
    }
});

app.put('/api/trips/:id', requireAdminAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: '无效的事件 ID' });

    const current = await get('SELECT id, trip_id FROM events WHERE id = ? AND event_type = ?', [id, 'trip']);
    if (!current) return res.status(404).json({ error: '出差事件不存在' });

    const validated = validateTripEventBody(req.body);
    if (validated.error) return res.status(400).json({ error: validated.error });
    const { person, normalizedLocation, departureAt, returnAt, color, tomorrowReminder } = validated.value;
    const tripId = current.trip_id || crypto.randomUUID();
    const tripEndAt = toDateTime(new Date(parseEventDateTime(returnAt).getTime() + 60 * 60 * 1000));
    const cleanupAt = parseEventDateTime(tripEndAt).getTime();
    const title = `${TRIP_PEOPLE[person].label}出差${normalizedLocation}`;

    try {
        await run(`UPDATE events SET
            title = ?,
            start_time = ?,
            end_time = ?,
            color = ?,
            trip_id = ?,
            person = ?,
            trip_departure_at = ?,
            trip_return_at = ?,
            cleanup_at = ?,
            tomorrow_reminder = ?
            WHERE id = ?`, [
            title,
            departureAt,
            tripEndAt,
            color,
            tripId,
            person,
            departureAt,
            returnAt,
            cleanupAt,
            tomorrowReminder ? 1 : 0,
            id
        ]);
        res.json({ message: '出差更新成功', trip_id: tripId });
        requestEinkRender('出差更新');
    } catch (err) {
        console.error('更新出差失败:', err.message);
        res.status(500).json({ error: '更新出差失败' });
    }
});

app.post('/api/events/:id/archive', requireAdminAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: '无效的事件 ID' });
    try {
        const row = await get('SELECT id, trip_id FROM events WHERE id = ?', [id]);
        if (!row) return res.status(404).json({ error: '事件不存在' });
        const updated = row.trip_id
            ? await run('UPDATE events SET archived = 1, archived_at = ? WHERE trip_id = ? AND archived = 0', [toDateTime(new Date()), row.trip_id])
            : await run('UPDATE events SET archived = 1, archived_at = ? WHERE id = ? AND archived = 0', [toDateTime(new Date()), id]);
        if (!updated.changes) return res.status(200).json({ message: '该事件已归档', archived: 0 });
        res.json({ message: row.trip_id ? '整趟出差已归档' : '事件已归档', archived: updated.changes });
        requestEinkRender('日程归档');
    } catch (err) {
        res.status(500).json({ error: '归档事件失败' });
    }
});

app.delete('/api/events/:id', requireAdminAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: '无效的事件 ID' });
    try {
        const event = await get('SELECT trip_id FROM events WHERE id = ?', [id]);
        if (!event) return res.status(404).json({ error: '事件不存在' });
        const result = event.trip_id ? await run('DELETE FROM events WHERE trip_id = ?', [event.trip_id]) : await run('DELETE FROM events WHERE id = ?', [id]);
        res.json({ message: event.trip_id ? '整趟出差已删除' : '事件删除成功', deleted: result.changes });
        requestEinkRender('日程删除');
    } catch (err) {
        res.status(500).json({ error: '删除事件失败' });
    }
});

app.get('/api/weather', async (req, res) => {
    try {
        const weather = await getWeatherData(LOCAL_WEATHER);
        res.json(weather);
    } catch (error) {
        res.json(normalizeWeatherPayload(null, LOCAL_WEATHER));
    }
});

// Supplies the same lunar-calendar value used by the browser dashboard to the Pillow renderer.
app.get('/api/dashboard/context', async (req, res) => {
    const now = new Date();
    try {
        res.json({
            local_time: toDateTime(now),
            lunar: lunarDateText(now),
            solar_term: solarTermText(now),
            public_holidays: await chinaPublicHolidayNames(now)
        });
    } catch (err) {
        res.status(503).json({ error: '读取当日节假日信息失败' });
    }
});

module.exports = {
    normalizeWeatherPayload
};

app.use('/admin', requireAdminAuth, express.static(path.join(__dirname, 'admin')));
app.get('/admin', requireAdminAuth, (req, res) => res.sendFile(path.join(__dirname, 'admin', 'index.html')));

app.get('/health', async (req, res) => {
    try {
        await get('SELECT 1');
        res.json({ status: 'ok' });
    } catch (_) {
        res.status(503).json({ status: 'unavailable' });
    }
});

async function start() {
    await migrate();
    await archiveExpiredEvents();
    const server = app.listen(port, () => {
        console.log(`服务器已启动，监听端口 ${port}`);
        requestEinkRender('服务启动');
    });
    const shutdown = () => server.close(() => db.close(() => process.exit(0)));
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
}

start().catch((err) => {
    console.error('服务启动失败:', err.message);
    process.exit(1);
});

let lastStartRefreshMinute = '';
setInterval(async () => {
    const now = new Date();
    const current = toDateTime(now);
    const minute = current.slice(0, 16);
    if (minute === lastStartRefreshMinute) return;
    try {
        const rows = await all(`SELECT event_type, start_time, end_time, repeat_type, repeat_days, repeat_dates, recurrence_end_date, exclude_public_holidays,
            trip_departure_at, trip_return_at, archived, archived_at
            FROM events WHERE archived = 0 OR archived_at >= ?`, [`${minute}:00`]);
        const activeRows = rows.filter((row) => row.archived === 0);
        const weekday = now.getDay();
        const weeklyHolidayRows = activeRows.filter((row) => row.event_type === 'recurring' && row.repeat_type === 'weekly' && row.exclude_public_holidays === 1 && current.slice(0, 10) >= row.start_time.slice(0, 10) && (!row.recurrence_end_date || current.slice(0, 10) <= row.recurrence_end_date) && (parseRepeatDays(row.repeat_days) || []).includes(weekday));
        const isExcludedHoliday = weeklyHolidayRows.length > 0 && (await chinaPublicHolidayDates([current.slice(0, 10)])).has(current.slice(0, 10));
        let started = activeRows.some((row) => {
            if (row.start_time.slice(0, 16) === minute && row.event_type !== 'recurring') return true;
            if (row.event_type !== 'recurring' || row.start_time.slice(11, 16) !== current.slice(11, 16)) return false;
            if (current.slice(0, 10) < row.start_time.slice(0, 10) || (row.recurrence_end_date && current.slice(0, 10) > row.recurrence_end_date)) return false;
            if (row.repeat_type === 'daily') return true;
            if (row.repeat_type === 'weekly') return !(row.exclude_public_holidays === 1 && isExcludedHoliday) && (parseRepeatDays(row.repeat_days) || []).includes(weekday);
            if (row.repeat_type === 'monthly') return (parseRepeatDates(row.repeat_dates) || []).includes(Number(current.slice(8, 10)));
            return false;
        });
        if (!started && activeRows.some((row) => row.event_type === 'recurring' && row.repeat_type === 'working_days' && row.start_time.slice(11, 16) === current.slice(11, 16) && current.slice(0, 10) >= row.start_time.slice(0, 10) && (!row.recurrence_end_date || current.slice(0, 10) <= row.recurrence_end_date))) {
            const dates = await chinaWorkingDayDates(current.slice(0, 10), current.slice(0, 10));
            started = dates.length > 0;
        }
        if (started) requestEinkRender('事件开始');

        let ended = rows.some((row) => {
            if (row.archived !== 0 && (!row.archived_at || row.archived_at.slice(0, 16) !== minute)) return false;
            if (row.event_type === 'single') return row.start_time.slice(0, 10) < current.slice(0, 10);
            if (row.event_type !== 'trip') return false;
            return [row.trip_departure_at, row.trip_return_at].some((reminderStart) => reminderStart && toDateTime(new Date(parseEventDateTime(reminderStart).getTime() + 30 * 60 * 1000)).slice(0, 16) === minute);
        });
        const recurring = activeRows.filter((row) => row.event_type === 'recurring');
        ended ||= recurring.some((row) => {
            const date = current.slice(0, 10);
            if (date < row.start_time.slice(0, 10) || (row.recurrence_end_date && date > row.recurrence_end_date)) return false;
            const end = toDateTime(new Date(parseEventDateTime(`${date} ${row.start_time.slice(11, 19)}`).getTime() + 30 * 60 * 1000));
            if (end.slice(0, 16) !== minute) return false;
            if (row.repeat_type === 'daily') return true;
            if (row.repeat_type === 'weekly') return !(row.exclude_public_holidays === 1 && isExcludedHoliday) && (parseRepeatDays(row.repeat_days) || []).includes(weekday);
            if (row.repeat_type === 'monthly') return (parseRepeatDates(row.repeat_dates) || []).includes(Number(date.slice(8, 10)));
            return false;
        });
        const workingDayReminderEnded = recurring.some((row) => {
            if (row.repeat_type !== 'working_days' || row.recurrence_end_date && current.slice(0, 10) > row.recurrence_end_date) return false;
            const date = current.slice(0, 10);
            if (date < row.start_time.slice(0, 10)) return false;
            const end = toDateTime(new Date(parseEventDateTime(`${date} ${row.start_time.slice(11, 19)}`).getTime() + 30 * 60 * 1000));
            return end.slice(0, 16) === minute;
        });
        if (!ended && workingDayReminderEnded) {
            const dates = await chinaWorkingDayDates(current.slice(0, 10), current.slice(0, 10));
            ended = dates.length > 0;
        }
        if (ended) requestEinkRender('看板提醒结束');
        lastStartRefreshMinute = minute;
    } catch (err) {
        console.error('检查事件开始失败:', err.message);
    }
}, 1000).unref();
setInterval(() => archiveExpiredEvents().catch((err) => console.error('自动归档已结束事件失败:', err.message)), 1000).unref();
// 天气、时钟和跨天日期需要刷新；数据写入时会额外立即刷新。
setInterval(() => requestEinkRender('定时刷新'), 15 * 60 * 1000).unref();
