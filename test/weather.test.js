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
    source: 'openweathermap'
  });
});

test('normalizeWeatherPayload falls back to local weather when payload is empty', () => {
  const payload = normalizeWeatherPayload(null, { text: '天气待配置', temperature: '--', high: '--', low: '--', humidity: '--' });

  assert.equal(payload.offline, true);
  assert.equal(payload.text, '天气待配置');
});
