const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000;
let weatherCache = null;
let weatherCacheExpires = 0;

function toNumber(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function normalizeWeatherText(text) {
    const value = String(text || '').trim().toLowerCase();
    const map = {
        'sunny': '晴',
        'clear': '晴',
        'cloudy': '多云',
        'overcast': '阴',
        'fog': '雾',
        'mist': '雾',
        'haze': '霾',
        'smoke': '霾',
        'dust': '沙尘',
        'windy': '有风',
        'rain': '雨',
        'light rain': '小雨',
        'moderate rain': '中雨',
        'heavy rain': '大雨',
        'showers': '阵雨',
        'patchy rain nearby': '附近有零星小雨',
        'patchy light rain': '零星小雨',
        'patchy rain possible': '可能有零星小雨',
        'light rain shower': '小阵雨',
        'moderate rain shower': '中阵雨',
        'heavy rain shower': '大阵雨',
        'rain shower': '阵雨',
        'snow': '雪',
        'light snow': '小雪',
        'moderate snow': '中雪',
        'heavy snow': '大雪',
        'thunderstorm': '雷暴',
        'thunder': '雷阵雨',
        'partly cloudy': '多云',
        'scattered clouds': '多云',
        'broken clouds': '多云',
        'few clouds': '多云',
        'light drizzle': '小雨',
        'moderate drizzle': '小雨',
        'heavy drizzle': '大雨'
    };
    return map[value] || text || '天气';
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

function normalizeWeatherPayload(payload, fallback = {}) {
    if (!payload || (typeof payload === 'object' && !Object.keys(payload).length)) {
        return {
            offline: true,
            text: fallback.text || '天气待配置',
            temperature: fallback.temperature || '--',
            high: fallback.high || '--',
            low: fallback.low || '--',
            humidity: fallback.humidity || '--',
            source: 'local'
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
            source: 'local'
        };
    }

    if (payload.current && payload.location) {
        const condition = payload.current.condition || {};
        const description = normalizeWeatherText(condition.text || '天气');
        return {
            offline: false,
            text: `${iconFromText(description)} ${description}`,
            temperature: Math.round(toNumber(payload.current.temp_c) ?? 0),
            high: Math.round(toNumber(payload.forecast?.forecastday?.[0]?.day?.maxtemp_c) ?? toNumber(payload.current.temp_c) ?? 0),
            low: Math.round(toNumber(payload.forecast?.forecastday?.[0]?.day?.mintemp_c) ?? toNumber(payload.current.temp_c) ?? 0),
            humidity: Math.round(toNumber(payload.current.humidity) ?? 0),
            source: 'weatherapi'
        };
    }

    if (payload.current_condition && Array.isArray(payload.weather)) {
        const current = payload.current_condition[0] || {};
        const forecast = payload.weather[0] || {};
        const description = normalizeWeatherText(current.weatherDesc?.[0]?.value || '天气');
        return {
            offline: false,
            text: `${iconFromText(description)} ${description}`,
            temperature: Math.round(toNumber(current.temp_C) ?? 0),
            high: Math.round(toNumber(forecast.maxtempC) ?? toNumber(current.temp_C) ?? 0),
            low: Math.round(toNumber(forecast.mintempC) ?? toNumber(current.temp_C) ?? 0),
            humidity: Math.round(toNumber(current.humidity) ?? 0),
            source: 'wttr'
        };
    }

    if (payload.main && Array.isArray(payload.weather)) {
        const condition = payload.weather[0] || {};
        const description = normalizeWeatherText(condition.description || '天气');
        return {
            offline: false,
            text: `${iconFromText(description)} ${description}`,
            temperature: Math.round(toNumber(payload.main.temp) ?? 0),
            high: Math.round(toNumber(payload.main.temp_max) ?? toNumber(payload.main.temp) ?? 0),
            low: Math.round(toNumber(payload.main.temp_min) ?? toNumber(payload.main.temp) ?? 0),
            humidity: Math.round(toNumber(payload.main.humidity) ?? 0),
            source: 'openweathermap'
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
            source: payload.source || 'custom'
        };
    }

    return {
        offline: true,
        text: fallback.text || '天气待配置',
        temperature: fallback.temperature || '--',
        high: fallback.high || '--',
        low: fallback.low || '--',
        humidity: fallback.humidity || '--',
        source: 'local'
    };
}

async function fetchWeatherPayload() {
    const city = process.env.WEATHER_CITY || '上海';
    const provider = (process.env.WEATHER_PROVIDER || 'wttr').toLowerCase();
    const customUrl = process.env.WEATHER_API_URL;

    if (customUrl) {
        const response = await fetch(customUrl);
        if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
        return response.json();
    }

    if (provider === 'openweathermap') {
        const apiKey = process.env.WEATHER_API_KEY;
        if (!apiKey) throw new Error('缺少 WEATHER_API_KEY');
        const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${apiKey}&units=metric&lang=zh_cn`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
        return response.json();
    }

    if (provider === 'weatherapi') {
        const apiKey = process.env.WEATHER_API_KEY;
        if (!apiKey) throw new Error('缺少 WEATHER_API_KEY');
        const url = `http://api.weatherapi.com/v1/current.json?key=${apiKey}&q=${encodeURIComponent(city)}&lang=zh`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
        return response.json();
    }

    const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1&lang=zh`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`天气接口请求失败: ${response.status}`);
    return response.json();
}

async function getWeatherData(localWeather = {}) {
    const now = Date.now();
    if (weatherCache && weatherCacheExpires > now) return weatherCache;

    try {
        const payload = await fetchWeatherPayload();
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
