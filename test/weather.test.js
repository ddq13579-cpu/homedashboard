const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeWeatherPayload } = require('../weather');

test('normalizeWeatherPayload converts OpenWeatherMap data into dashboard fields', () => {
  const payload = normalizeWeatherPayload({
    name: '上海',
    weather: [{ description: '晴' }],
    main: { temp: 31.4, temp_max: 35.1, temp_min: 28.6, humidity: 48 }
  });

  assert.deepEqual(payload, {
    offline: false,
    text: '☀️ 晴',
    temperature: 31,
    high: 35,
    low: 29,
    humidity: 48,
    comfort: '31°C',
    air_quality: '--',
    source: 'openweathermap',
    city: '上海·闵行',
    tomorrow: null
  });
});

test('normalizeWeatherPayload converts QWeather now, forecast, and air-quality data', () => {
  const currentTime = new Date('2026-08-25T10:30:00+08:00');
  const payload = normalizeWeatherPayload({
    now: { text: '多云', temp: '29', feelsLike: '32', humidity: '71' },
    forecast: {
      daily: [
        { tempMax: '32', tempMin: '26', textDay: '多云' },
        { tempMax: '31', tempMin: '25', textDay: '小雨' }
      ]
    },
    hourly: [
      { fxTime: '2026-08-25T10:00+08:00', pop: '20' },
      { fxTime: '2026-08-25T11:00+08:00', pop: '45' },
      { fxTime: '2026-08-25T12:00+08:00', pop: '80' },
      { fxTime: '2026-08-25T17:00+08:00', pop: '99' },
      { fxTime: '2026-08-26T02:00+08:00', pop: '35' },
      { fxTime: '2026-08-26T14:00+08:00', pop: '75' }
    ],
    air: { indexes: [{ code: 'cn-aqi', aqiDisplay: '42', category: '优' }] }
  }, {}, currentTime);

  assert.deepEqual(payload, {
    offline: false,
    text: '☁️ 多云',
    temperature: 29,
    high: 32,
    low: 26,
    humidity: 71,
    comfort: '32°C',
    air_quality: 'AQI 42 优',
    city: '上海·闵行',
    source: 'qweather',
    icon_code: null,
    rain_probability: 80,
    tomorrow_rain_probability: 75,
    tomorrow: { text: '小雨', high: 31, low: 25, icon: '🌧️', icon_code: null }
  });
});

test('normalizeWeatherPayload converts mostly cloudy descriptions into Chinese weather text', () => {
  const payload = normalizeWeatherPayload({
    current: {
      temp_c: 24,
      condition: { text: 'Mostly cloudy' },
      humidity: 55
    },
    forecast: {
      forecastday: [{ day: { maxtemp_c: 27, mintemp_c: 20 } }]
    },
    location: { name: '杭州' }
  });

  assert.equal(payload.text, '☁️ 多云');
  assert.equal(payload.temperature, 24);
  assert.equal(payload.city, '上海·闵行');
});

test('normalizeWeatherPayload handles rain shower variants with keyword matching', () => {
  const payload = normalizeWeatherPayload({
    current: {
      temp_c: 20,
      condition: { text: 'Light Rain Shower' },
      humidity: 60
    },
    forecast: {
      forecastday: [{ day: { maxtemp_c: 24, mintemp_c: 17 } }]
    },
    location: { name: '深圳' }
  });

  assert.equal(payload.text, '🌧️ 阵雨');
  assert.equal(payload.city, '上海·闵行');
});

test('normalizeWeatherPayload keeps the fixed display city as Shanghai Minhang', () => {
  const payload = normalizeWeatherPayload({
    current: {
      temp_c: 26,
      condition: { text: 'Sunny' },
      humidity: 45
    },
    forecast: {
      forecastday: [{ day: { maxtemp_c: 31, mintemp_c: 22 } }]
    },
    location: { name: 'Pootung', city: 'Shanghai Municipality', region: 'Shanghai' }
  }, { city: '上海' });

  assert.equal(payload.city, '上海·闵行');
  assert.equal(payload.text, '☀️ 晴');
});

test('normalizeWeatherPayload falls back to local weather when payload is empty', () => {
  const payload = normalizeWeatherPayload(null, { text: '天气待配置', temperature: '--', high: '--', low: '--', humidity: '--' });

  assert.equal(payload.offline, true);
  assert.equal(payload.text, '天气待配置');
  assert.equal(payload.comfort, '--');
  assert.equal(payload.air_quality, '--');
});
