const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000;
let weatherCache = null;
let weatherCacheExpires = 0;

function toNumber(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function normalizeWeatherText(text) {
    const value = String(text || '').trim().toLowerCase();
    if (!value) return text || '天气';

    if (value.includes('thunder') || value.includes('storm')) return '雷暴';
    if (value.includes('snow')) return '雪';
    if (value.includes('drizzle')) return '小雨';
    if (value.includes('shower')) return '阵雨';
    if (value.includes('rain')) return '雨';
    if (value.includes('overcast')) return '阴';
    if (value.includes('cloud')) return '多云';
    if (value.includes('clear') || value.includes('sunny')) return '晴';
    if (value.includes('mist') || value.includes('fog')) return '雾';
    if (value.includes('haze')) return '霾';
    if (value.includes('dust')) return '沙尘';
    if (value.includes('wind')) return '有风';

    return text || '天气';
}

function extractWeatherDescription(payload) {
    if (!payload || typeof payload !== 'object') return null;
    if (payload.now?.text) return payload.now.text;
    if (payload.current?.condition?.text) return payload.current.condition.text;
    if (payload.current_condition?.[0]?.weatherDesc?.[0]?.value) return payload.current_condition[0].weatherDesc[0].value;
    if (payload.weather?.[0]?.description) return payload.weather[0].description;
    if (typeof payload.text === 'string' && payload.text.trim()) return payload.text;
    if (typeof payload.description === 'string' && payload.description.trim()) return payload.description;
    return null;
}

function iconFromText(text) {
    const value = String(text || '').trim().toLowerCase();
    if (value.includes('晴')) return '☀️';
    if (value.includes('云') || value.includes('多云')) return '☁️';
    if (value.includes('阴')) return '☁️';
    if (value.includes('雨') || value.includes('雷')) return '🌧️';
    if (value.includes('雪')) return '❄️';
    if (value.includes('雾') || value.includes('霾') || value.includes('沙')) return '🌫️';
    if (value.includes('风')) return '🌬️';
    return '🌤️';
}

function formatTemperature(value) {
    const parsed = toNumber(value);
    return Number.isFinite(parsed) ? `${Math.round(parsed)}°C` : '--';
}

function formatRainProbability(value) {
    const parsed = toNumber(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : '--';
}

function shanghaiDate(value) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date(value));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function addDays(dateText, days) {
    const date = new Date(`${dateText}T00:00:00+08:00`);
    date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
    return shanghaiDate(date);
}

function maxHourlyRainProbability(hourly, currentTime = new Date()) {
    if (!Array.isArray(hourly)) return { today: '--', tomorrow: '--' };

    const current = new Date(currentTime);
    const currentHour = new Date(current);
    currentHour.setMinutes(0, 0, 0);
    const sixHourEnd = new Date(currentHour.getTime() + 6 * 60 * 60 * 1000);
    const today = shanghaiDate(current);
    const tomorrow = addDays(today, 1);
    const todayValues = [];
    const tomorrowValues = [];

    for (const item of hourly) {
        const forecastTime = new Date(item?.fxTime);
        const probability = toNumber(item?.pop);
        if (!Number.isFinite(forecastTime.getTime()) || !Number.isFinite(probability)) continue;
        if (forecastTime > current && forecastTime < sixHourEnd) todayValues.push(probability);
        if (shanghaiDate(forecastTime) === tomorrow) tomorrowValues.push(probability);
    }

    return {
        today: todayValues.length ? formatRainProbability(Math.max(...todayValues)) : '--',
        tomorrow: tomorrowValues.length ? formatRainProbability(Math.max(...tomorrowValues)) : '--'
    };
}

function resolveCity(payload, fallbackCity) {
    return '上海·闵行';
}

function qWeatherAirQuality(payload, fallbackAirQuality) {
    const indexes = payload?.air?.indexes;
    if (!Array.isArray(indexes)) return fallbackAirQuality;
    const index = indexes.find((item) => item.code === 'cn-aqi')
        || indexes.find((item) => item.code === 'qaqi')
        || indexes[0];
    if (!index) return fallbackAirQuality;
    const value = index.aqiDisplay ?? index.aqi;
    if (value === undefined || value === null || value === '') return fallbackAirQuality;
    return ["AQI", value, index.category].filter(Boolean).join(' ');
}

function qWeatherTomorrow(daily) {
    if (!daily) return null;
    const description = daily.textDay || daily.textNight || '天气';
    return {
        text: normalizeWeatherText(description),
        high: Math.round(toNumber(daily.tempMax) ?? NaN) || daily.tempMax || '--',
        low: Math.round(toNumber(daily.tempMin) ?? NaN) || daily.tempMin || '--',
        icon: iconFromText(description),
        icon_code: daily.iconDay || daily.iconNight || null
    };
}

function normalizeQWeatherPayload(payload, fallback, fallbackCity, fallbackAirQuality, currentTime) {
    const now = payload.now || {};
    const daily = Array.isArray(payload.forecast?.daily) ? payload.forecast.daily : [];
    const today = daily[0] || {};
    const rainProbability = maxHourlyRainProbability(payload.hourly, currentTime);
    const description = normalizeWeatherText(now.text || today.textDay || '天气');
    const temperature = Math.round(toNumber(now.temp) ?? toNumber(today.tempMax) ?? 0);
    return {
        offline: false,
        text: `${iconFromText(description)} ${description}`,
        temperature,
        high: Math.round(toNumber(today.tempMax) ?? temperature),
        low: Math.round(toNumber(today.tempMin) ?? temperature),
        humidity: Math.round(toNumber(now.humidity) ?? 0),
        comfort: formatTemperature(toNumber(now.feelsLike) ?? temperature),
        air_quality: qWeatherAirQuality(payload, fallbackAirQuality),
        city: resolveCity(payload, fallbackCity),
        source: 'qweather',
        icon_code: now.icon || today.iconDay || null,
        rain_probability: rainProbability.today,
        tomorrow_rain_probability: rainProbability.tomorrow,
        tomorrow: qWeatherTomorrow(daily[1])
    };
}

function normalizeWeatherPayload(payload, fallback = {}, currentTime) {
    const fallbackCity = fallback.city || fallback.location || process.env.WEATHER_CITY || '上海';
    const fallbackComfort = fallback.comfort || '--';
    const fallbackAirQuality = fallback.air_quality || '--';

    if (!payload || (typeof payload === 'object' && !Object.keys(payload).length)) {
        return {
            offline: true,
            text: fallback.text || '天气待配置',
            temperature: fallback.temperature || '--',
            high: fallback.high || '--',
            low: fallback.low || '--',
            humidity: fallback.humidity || '--',
            comfort: fallbackComfort,
            air_quality: fallbackAirQuality,
            city: fallbackCity,
            source: 'local',
            tomorrow: null
        };
    }

    if (payload.offline === true) {
        return {
            offline: true,
            text: payload.text || fallback.text || '天气待配置',
            temperature: payload.temperature ?? fallback.temperature ?? '--',
            high: payload.high ?? fallback.high ?? '--',
            low: payload.low ?? fallback.low ?? '--',
            humidity: payload.humidity ?? fallback.humidity ?? '--',
            comfort: payload.comfort ?? fallbackComfort,
            air_quality: payload.air_quality ?? fallbackAirQuality,
            city: payload.city || fallbackCity,
            source: 'local',
            tomorrow: extractTomorrowForecast(payload)
        };
    }

    if (payload.now && payload.forecast?.daily) {
        return normalizeQWeatherPayload(payload, fallback, fallbackCity, fallbackAirQuality, currentTime);
    }

    if (payload.current && payload.location) {
        const condition = payload.current.condition || {};
        const description = normalizeWeatherText(condition.text || '天气');
        const temperature = Math.round(toNumber(payload.current.temp_c) ?? 0);
        const comfort = formatTemperature(toNumber(payload.current.feelslike_c) ?? temperature);
        const airQualityValue = payload.current.air_quality ? (payload.current.air_quality.us_epa_index ?? payload.current.air_quality.pm2_5 ?? payload.current.air_quality.aqi) : null;
        return {
            offline: false,
            text: `${iconFromText(description)} ${description}`,
            temperature,
            high: Math.round(toNumber(payload.forecast?.forecastday?.[0]?.day?.maxtemp_c) ?? toNumber(payload.current.temp_c) ?? 0),
            low: Math.round(toNumber(payload.forecast?.forecastday?.[0]?.day?.mintemp_c) ?? toNumber(payload.current.temp_c) ?? 0),
            humidity: Math.round(toNumber(payload.current.humidity) ?? 0),
            comfort,
            air_quality: airQualityValue !== null && airQualityValue !== undefined ? String(airQualityValue) : fallbackAirQuality,
            city: resolveCity(payload, fallbackCity),
            source: 'weatherapi',
            tomorrow: extractTomorrowForecast(payload)
        };
    }

    if (payload.current_condition && Array.isArray(payload.weather)) {
        const current = payload.current_condition[0] || {};
        const forecast = payload.weather[0] || {};
        const description = normalizeWeatherText(current.weatherDesc?.[0]?.value || '天气');
        const temperature = Math.round(toNumber(current.temp_C) ?? 0);
        const comfort = formatTemperature(toNumber(current.FeelsLikeC) ?? temperature);
        return {
            offline: false,
            text: `${iconFromText(description)} ${description}`,
            temperature,
            high: Math.round(toNumber(forecast.maxtempC) ?? toNumber(current.temp_C) ?? 0),
            low: Math.round(toNumber(forecast.mintempC) ?? toNumber(current.temp_C) ?? 0),
            humidity: Math.round(toNumber(current.humidity) ?? 0),
            comfort,
            air_quality: payload.current_condition?.[0]?.air_quality || fallbackAirQuality,
            city: resolveCity(payload, fallbackCity),
            source: 'wttr',
            tomorrow: extractTomorrowForecast(payload)
        };
    }

    if (payload.main && Array.isArray(payload.weather)) {
        const condition = payload.weather[0] || {};
        const description = normalizeWeatherText(condition.description || '天气');
        const temperature = Math.round(toNumber(payload.main.temp) ?? 0);
        const comfort = formatTemperature(toNumber(payload.main.feels_like) ?? temperature);
        return {
            offline: false,
            text: `${iconFromText(description)} ${description}`,
            temperature,
            high: Math.round(toNumber(payload.main.temp_max) ?? toNumber(payload.main.temp) ?? 0),
            low: Math.round(toNumber(payload.main.temp_min) ?? toNumber(payload.main.temp) ?? 0),
            humidity: Math.round(toNumber(payload.main.humidity) ?? 0),
            comfort,
            air_quality: payload.air_quality || fallbackAirQuality,
            city: resolveCity(payload, fallbackCity),
            source: 'openweathermap',
            tomorrow: extractTomorrowForecast(payload)
        };
    }

    if (payload.text || payload.temperature !== undefined || payload.high !== undefined || payload.low !== undefined || payload.humidity !== undefined) {
        return {
            offline: false,
            text: payload.text || '天气已更新',
            temperature: payload.temperature ?? '--',
            high: payload.high ?? '--',
            low: payload.low ?? '--',
            humidity: payload.humidity ?? '--',
            comfort: payload.comfort ?? fallbackComfort,
            air_quality: payload.air_quality ?? fallbackAirQuality,
            city: payload.city || payload.location || fallbackCity,
            source: payload.source || 'custom',
            tomorrow: extractTomorrowForecast(payload)
        };
    }

    return {
        offline: true,
        text: fallback.text || '天气待配置',
        temperature: fallback.temperature || '--',
        high: fallback.high || '--',
        low: fallback.low || '--',
        humidity: fallback.humidity || '--',
        comfort: fallbackComfort,
        air_quality: fallbackAirQuality,
        city: fallbackCity,
        source: 'local',
        tomorrow: null
    };
}

function extractTomorrowForecast(payload) {
    if (!payload || typeof payload !== 'object') return null;

    // weatherapi format: payload.forecast.forecastday[1]
    try {
        const wa = payload.forecast?.forecastday?.[1];
        if (wa && wa.day) {
            const desc = wa.day.condition?.text || wa.day?.condition || '';
            return {
                text: normalizeWeatherText(desc) || '',
                high: Math.round(toNumber(wa.day.maxtemp_c) ?? NaN) || wa.day.maxtemp_c || '--',
                low: Math.round(toNumber(wa.day.mintemp_c) ?? NaN) || wa.day.mintemp_c || '--',
                icon: iconFromText(desc)
            };
        }
    } catch (e) {}

    // wttr.in format: payload.weather[1]
    try {
        if (Array.isArray(payload.weather) && payload.weather[1]) {
            const w = payload.weather[1];
            const desc = (w.hourly && w.hourly[0] && (w.hourly[0].weatherDesc?.[0]?.value || w.hourly[0].lang_cn)) || w.weatherDesc || '';
            return {
                text: normalizeWeatherText(desc) || '',
                high: Math.round(toNumber(w.maxtempC) ?? NaN) || w.maxtempC || '--',
                low: Math.round(toNumber(w.mintempC) ?? NaN) || w.mintempC || '--',
                icon: iconFromText(desc)
            };
        }
    } catch (e) {}

    // No forecast available
    return null;
}

async function fetchWeatherPayload() {
    const provider = (process.env.WEATHER_PROVIDER || 'qweather').toLowerCase();
    const customUrl = process.env.WEATHER_API_URL;
    const locationQuery = '上海市闵行区';
    const alternativeLocationQuery = 'Minhang, Shanghai, China';
    const lat = '31.112';
    const lon = '121.382';

    if (customUrl) {
        const response = await fetch(customUrl);
        if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
        return response.json();
    }

    if (provider === 'qweather') {
        const apiKey = process.env.QWEATHER_API_KEY || process.env.WEATHER_API_KEY;
        const apiHost = process.env.QWEATHER_API_HOST;
        const location = process.env.QWEATHER_LOCATION || `${lon},${lat}`;
        const [locationLon, locationLat] = location.split(',').map((part) => part.trim());
        const airLon = locationLon || lon;
        const airLat = locationLat || lat;
        if (!apiKey) throw new Error('缺少 QWEATHER_API_KEY');
        if (!apiHost) throw new Error('缺少 QWEATHER_API_HOST（请在和风天气控制台的“设置”中获取专属 API Host）');

        const baseUrl = apiHost.startsWith('http') ? apiHost.replace(/\/$/, '') : `https://${apiHost.replace(/\/$/, '')}`;
        const headers = { 'X-QW-Api-Key': apiKey };
        const request = async (path) => {
            const response = await fetch(`${baseUrl}${path}`, { headers });
            if (!response.ok) throw new Error(`和风天气接口请求失败: ${response.status}`);
            const data = await response.json();
            if (data.code && data.code !== '200') throw new Error(`和风天气接口返回错误: ${data.code}`);
            return data;
        };
        const [now, forecast, hourly, air] = await Promise.all([
            request(`/v7/weather/now?location=${encodeURIComponent(location)}&lang=zh`),
            request(`/v7/weather/3d?location=${encodeURIComponent(location)}&lang=zh`),
            request(`/v7/weather/168h?location=${encodeURIComponent(location)}&lang=zh`),
            request(`/airquality/v1/current/${encodeURIComponent(airLat)}/${encodeURIComponent(airLon)}?lang=zh`).catch((error) => {
                console.error('获取和风空气质量失败:', error.message);
                return null;
            })
        ]);
        return { now: now.now, forecast, hourly: hourly.hourly, air };
    }

    if (provider === 'openweathermap') {
        const apiKey = process.env.WEATHER_API_KEY;
        if (!apiKey) throw new Error('缺少 WEATHER_API_KEY');
        const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(locationQuery)}&appid=${apiKey}&units=metric&lang=zh_cn`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
        return response.json();
    }

    if (provider === 'weatherapi') {
        const apiKey = process.env.WEATHER_API_KEY;
        if (!apiKey) throw new Error('缺少 WEATHER_API_KEY');
        const url = `http://api.weatherapi.com/v1/current.json?key=${apiKey}&q=${encodeURIComponent(alternativeLocationQuery)}&lang=zh`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
        return response.json();
    }

    const url = `https://wttr.in/${encodeURIComponent(locationQuery)}?format=j1&lang=zh`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
    return response.json();
}

async function getWeatherData(localWeather = {}) {
    const now = Date.now();
    if (weatherCache && weatherCacheExpires > now) return weatherCache;

    try {
        const payload = await fetchWeatherPayload();
        const rawDescription = extractWeatherDescription(payload);
        if (rawDescription) {
            console.log(`[weather] raw description: ${rawDescription}`);
        } else {
            console.log('[weather] raw description: <none>');
        }
        const weather = normalizeWeatherPayload(payload, localWeather);
        weatherCache = weather;
        weatherCacheExpires = now + WEATHER_CACHE_TTL_MS;
        return weather;
    } catch (error) {
        console.error('获取联网天气失败:', error.message);
        const fallback = normalizeWeatherPayload(null, localWeather);
        weatherCache = fallback;
        weatherCacheExpires = now + 5 * 60 * 1000;
        return fallback;
    }
}

module.exports = {
    normalizeWeatherPayload,
    fetchWeatherPayload,
    getWeatherData
};
