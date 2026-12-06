import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LOGIN_ENVIRONMENTS,
  LOGIN_ENV_CHECK_INTERVAL_MS,
  resolveLoginEnvironment,
  normalizeLoginEnvironment,
  resolveDevScenePreview,
  getLoginEnvironmentCopy
} from '../src/features/welcome/loginEnvironment.js'

function localTime(hour, minute = 0) {
  return new Date(2026, 4, 15, hour, minute, 0, 0)
}

test('resolveLoginEnvironment maps every hour of the 24-hour local cycle accurately', () => {
  const expected = {
    0: 'night',
    1: 'night',
    2: 'night',
    3: 'night',
    4: 'night',
    5: 'morning',
    6: 'morning',
    7: 'morning',
    8: 'morning',
    9: 'morning',
    10: 'morning',
    11: 'daytime',
    12: 'daytime',
    13: 'daytime',
    14: 'daytime',
    15: 'daytime',
    16: 'daytime',
    17: 'evening',
    18: 'evening',
    19: 'night',
    20: 'night',
    21: 'night',
    22: 'night',
    23: 'night'
  }

  for (let hour = 0; hour < 24; hour++) {
    assert.equal(
      resolveLoginEnvironment(localTime(hour, 0)),
      expected[hour],
      `Expected hour ${hour}:00 to be ${expected[hour]}`
    )
    assert.equal(
      resolveLoginEnvironment(localTime(hour, 59)),
      expected[hour],
      `Expected hour ${hour}:59 to be ${expected[hour]}`
    )
  }
})

test('resolveLoginEnvironment handles exact boundary transitions cleanly', () => {
  assert.equal(resolveLoginEnvironment(localTime(4, 59)), 'night')
  assert.equal(resolveLoginEnvironment(localTime(5, 0)), 'morning')
  assert.equal(resolveLoginEnvironment(localTime(10, 59)), 'morning')
  assert.equal(resolveLoginEnvironment(localTime(11, 0)), 'daytime')
  assert.equal(resolveLoginEnvironment(localTime(16, 59)), 'daytime')
  assert.equal(resolveLoginEnvironment(localTime(17, 0)), 'evening')
  assert.equal(resolveLoginEnvironment(localTime(18, 59)), 'evening')
  assert.equal(resolveLoginEnvironment(localTime(19, 0)), 'night')
})

test('resolveLoginEnvironment falls back safely on invalid date input', () => {
  const result = resolveLoginEnvironment(new Date('invalid'))
  assert.ok(LOGIN_ENVIRONMENTS.includes(result))
})

test('normalizeLoginEnvironment validates only known environment phases', () => {
  assert.equal(normalizeLoginEnvironment('morning'), 'morning')
  assert.equal(normalizeLoginEnvironment(' Daytime '), 'daytime')
  assert.equal(normalizeLoginEnvironment('EVENING'), 'evening')
  assert.equal(normalizeLoginEnvironment('night'), 'night')
  assert.equal(normalizeLoginEnvironment('midnight'), null)
  assert.equal(normalizeLoginEnvironment(''), null)
  assert.equal(normalizeLoginEnvironment(null), null)
})

test('getLoginEnvironmentCopy returns required greetings and calm nighttime copy', () => {
  assert.equal(getLoginEnvironmentCopy('morning').greeting, 'Good morning!')
  assert.equal(getLoginEnvironmentCopy('daytime').greeting, 'Good afternoon!')
  assert.equal(getLoginEnvironmentCopy('evening').greeting, 'Good evening!')
  assert.equal(getLoginEnvironmentCopy('night').greeting, 'Good evening!')
  assert.equal(LOGIN_ENV_CHECK_INTERVAL_MS, 30_000)

  const nightSubtitle = getLoginEnvironmentCopy('night').subtitle.toLowerCase()
  assert.doesNotMatch(nightSubtitle, /stay up|stay awake|all-nighter|late night grind/)
})

test('resolveDevScenePreview works only in development mode and ignores invalid values', () => {
  assert.equal(resolveDevScenePreview({ scene: 'morning' }, true), 'morning')
  assert.equal(resolveDevScenePreview({ scene: 'daytime' }, true), 'daytime')
  assert.equal(resolveDevScenePreview({ scene: 'evening' }, true), 'evening')
  assert.equal(resolveDevScenePreview({ scene: 'night' }, true), 'night')
  assert.equal(resolveDevScenePreview({ scene: ['Evening'] }, true), 'evening')
  assert.equal(resolveDevScenePreview({ scene: 'invalid' }, true), null)
  assert.equal(resolveDevScenePreview({}, true), null)

  // Always ignored in production
  assert.equal(resolveDevScenePreview({ scene: 'morning' }, false), null)
  assert.equal(resolveDevScenePreview({ scene: 'evening' }, false), null)
  assert.equal(resolveDevScenePreview({ scene: 'night' }), null)
})
