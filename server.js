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
const { getWeatherData, normalizeWeatherPayload } = require('./weather');

const app = express();
const port = Number(process.env.PORT) || 8080;
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data', 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) console.error('数据库连接失败:', err.message);
});

const EVENT_TYPES = new Set(['single', 'recurring', 'trip']);
const REPEAT_TYPES = new Set(['daily', 'weekly']);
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
        trip_id TEXT,
        person TEXT,
        cleanup_at INTEGER
    )`);

    const columns = await all('PRAGMA table_info(events)');
    const names = new Set(columns.map((column) => column.name));
    for (const [name, definition] of Object.entries({
        trip_id: 'TEXT', person: 'TEXT', cleanup_at: 'INTEGER'
    })) {
        if (!names.has(name)) await run(`ALTER TABLE events ADD COLUMN ${name} ${definition}`);
    }
    await run('CREATE INDEX IF NOT EXISTS idx_events_cleanup_at ON events(cleanup_at)');
    await run('CREATE INDEX IF NOT EXISTS idx_events_trip_id ON events(trip_id)');
}

async function cleanupExpiredTrips() {
    const result = await run('DELETE FROM events WHERE cleanup_at IS NOT NULL AND cleanup_at <= ?', [Date.now()]);
    if (result.changes) console.log(`已自动删除 ${result.changes} 条已过期事件`);
}

function calendarEvent(row) {
    const event = {
        id: row.id,
        title: row.title,
        allDay: row.is_all_day === 1,
        backgroundColor: row.color,
        borderColor: row.color
    };

    if (row.event_type === 'single' || row.event_type === 'trip') {
        event.start = `${row.start_time.replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`;
        event.end = `${row.end_time.replace(' ', 'T')}${EVENT_TIME_ZONE_OFFSET}`;
        if (row.event_type === 'trip') event.allDay = true;
        return event;
    }

    const start = parseEventDateTime(row.start_time);
    const end = parseEventDateTime(row.end_time);
    const formatTime = (date) => toDateTime(date).slice(11);
    event.startTime = formatTime(start);
    event.endTime = formatTime(end);
    event.startRecur = toDatePart(row.start_time);
    event.endRecur = nextDate(row.end_time);
    event.daysOfWeek = row.repeat_type === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : parseRepeatDays(row.repeat_days) || [];
    return event;
}

function adminEvent(row) {
    return { ...row, is_all_day: Boolean(row.is_all_day), repeat_days: row.repeat_days ? parseRepeatDays(row.repeat_days) : null };
}

function validateStandardEvent(body) {
    const { title, event_type, start_time, end_time, color, repeat_type, repeat_days } = body;
    const normalizedTitle = typeof title === 'string' ? title.trim() : '';
    if (!normalizedTitle || normalizedTitle.length > 200) return { error: '标题不能为空，且不能超过 200 个字符' };
    if (!EVENT_TYPES.has(event_type) || event_type === 'trip') return { error: '请使用专用出差接口创建出差' };
    if (!isValidDateTime(start_time) || !isValidDateTime(end_time)) return { error: '时间格式必须为 YYYY-MM-DD HH:mm:ss' };
    if (parseEventDateTime(start_time) >= parseEventDateTime(end_time)) return { error: '结束时间必须晚于开始时间' };
    if (color !== undefined && !COLOR_PATTERN.test(color)) return { error: '颜色格式必须为 #RRGGBB' };

    if (event_type === 'recurring') {
        if (!REPEAT_TYPES.has(repeat_type)) return { error: '周期事件必须设置每天或每周重复' };
        if (repeat_type === 'weekly' && (!Array.isArray(repeat_days) || repeat_days.length === 0 || repeat_days.some((day) => !Number.isInteger(day) || day < 0 || day > 6))) {
            return { error: '每周重复必须设置至少一个有效的星期' };
        }
    }
    return { value: { normalizedTitle } };
}

app.get('/api/events', async (req, res) => {
    try {
        await cleanupExpiredTrips();
        const rows = await all('SELECT * FROM events WHERE cleanup_at IS NULL OR cleanup_at > ? ORDER BY start_time', [Date.now()]);
        res.json(rows.map(calendarEvent));
    } catch (err) {
        res.status(500).json({ error: '读取事件失败' });
    }
});

app.get('/api/admin/events', async (req, res) => {
    try {
        await cleanupExpiredTrips();
        const rows = await all('SELECT * FROM events WHERE cleanup_at IS NULL OR cleanup_at > ? ORDER BY start_time', [Date.now()]);
        res.json(rows.map(adminEvent));
    } catch (err) {
        res.status(500).json({ error: '读取事件失败' });
    }
});

app.post('/api/events', async (req, res) => {
    const validated = validateStandardEvent(req.body);
    if (validated.error) return res.status(400).json({ error: validated.error });
    const { title, event_type, start_time, end_time, is_all_day, color, repeat_type, repeat_days } = req.body;
    const finalRepeatType = event_type === 'recurring' ? repeat_type : 'none';
    const finalRepeatDays = event_type === 'recurring' && repeat_type === 'weekly' ? JSON.stringify([...new Set(repeat_days)]) : null;
    try {
        const result = await run(`INSERT INTO events (title, event_type, start_time, end_time, is_all_day, color, repeat_type, repeat_days)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [title.trim(), event_type, start_time, end_time, is_all_day ? 1 : 0, color || '#3b82f6', finalRepeatType, finalRepeatDays]);
        res.status(201).json({ message: '事件添加成功', id: result.id });
        requestEinkRender('日程新增');
    } catch (err) {
        res.status(500).json({ error: '保存事件失败' });
    }
});

app.post('/api/trips', async (req, res) => {
    const { person, location, trip_start_date, trip_end_date, leave_time, return_time } = req.body;
    const normalizedLocation = typeof location === 'string' ? location.trim() : '';
    if (!TRIP_PEOPLE[person]) return res.status(400).json({ error: '出差人员只能选择爸爸或妈妈' });
    if (!normalizedLocation || normalizedLocation.length > 100) return res.status(400).json({ error: '请填写不超过 100 个字符的出差地点' });
    if (!isValidDate(trip_start_date) || !isValidDate(trip_end_date) || trip_start_date > trip_end_date) return res.status(400).json({ error: '出差日期无效' });
    if (!isValidTime(leave_time) || !isValidTime(return_time)) return res.status(400).json({ error: '请选择出发和返回时间' });

    const personInfo = TRIP_PEOPLE[person];
    const tripId = crypto.randomUUID();
    const leaveStart = parseEventDateTime(`${trip_start_date} ${leave_time}:00`);
    const returnStart = parseEventDateTime(`${trip_end_date} ${return_time}:00`);
    const leaveEnd = new Date(leaveStart.getTime() + 2 * 60 * 60 * 1000);
    const returnEnd = new Date(returnStart.getTime() + 2 * 60 * 60 * 1000);
    const cleanupAt = returnEnd.getTime() + 3 * 60 * 60 * 1000;
    const rows = [
        [`✈ ${personInfo.label}·${normalizedLocation}出差`, 'trip', `${trip_start_date} 00:00:00`, `${nextDate(`${trip_end_date} 00:00:00`)} 00:00:00`, 1],
        [`✈ ${personInfo.label}出发·${normalizedLocation}`, 'single', toDateTime(leaveStart), toDateTime(leaveEnd), 0],
        [`✈ ${personInfo.label}返回·${normalizedLocation}`, 'single', toDateTime(returnStart), toDateTime(returnEnd), 0]
    ];
    try {
        await run('BEGIN IMMEDIATE');
        for (const row of rows) {
            await run(`INSERT INTO events (title, event_type, start_time, end_time, is_all_day, color, repeat_type, trip_id, person, cleanup_at)
                VALUES (?, ?, ?, ?, ?, ?, 'none', ?, ?, ?)`, [...row, personInfo.color, tripId, person, cleanupAt]);
        }
        await run('COMMIT');
        res.status(201).json({ message: '出差行程已添加', trip_id: tripId, cleanup_at: cleanupAt });
        requestEinkRender('出差新增');
    } catch (err) {
        try { await run('ROLLBACK'); } catch (_) { /* no open transaction */ }
        res.status(500).json({ error: '保存出差行程失败，未创建任何事件' });
    }
});

app.delete('/api/events/:id', async (req, res) => {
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
app.get('/api/dashboard/context', (req, res) => {
    const now = new Date();
    res.json({ local_time: toDateTime(now), lunar: lunarDateText(now) });
});

module.exports = {
    normalizeWeatherPayload
};

app.use('/admin', express.static(path.join(__dirname, 'admin')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin', 'index.html')));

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
    await cleanupExpiredTrips();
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

setInterval(() => cleanupExpiredTrips().catch((err) => console.error('自动清理出差事件失败:', err.message)), 60 * 1000).unref();
// 天气、时钟和跨天日期需要刷新；数据写入时会额外立即刷新。
setInterval(() => requestEinkRender('定时刷新'), 15 * 60 * 1000).unref();
