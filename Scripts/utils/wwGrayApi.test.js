import assert from 'node:assert/strict'
import test from 'node:test'
import { unwrapWutheringWavesGrayResponse } from './wwGrayApi.js'

test('unwraps a successful gray launcher or game response', () => {
  const data = { default: { resource: { version: '3.2.0.2' } } }
  assert.equal(unwrapWutheringWavesGrayResponse({ code: 200, data }), data)
})

test('treats missing gray configuration and non-enrolled devices as no update', () => {
  assert.equal(
    unwrapWutheringWavesGrayResponse({ code: -2, msg: 'no conf', data: null }),
    null,
  )
  assert.equal(
    unwrapWutheringWavesGrayResponse({ code: -3, msg: 'be full', data: null }),
    null,
  )
})

test('fails clearly on malformed or unrecognized gray API responses', () => {
  assert.throws(() => unwrapWutheringWavesGrayResponse(null), /missing data/)
  assert.throws(
    () => unwrapWutheringWavesGrayResponse(undefined),
    /missing data/,
  )
  assert.throws(
    () =>
      unwrapWutheringWavesGrayResponse({ code: -1, msg: 'missing serverCode' }),
    /code -1: missing serverCode/,
  )
  assert.throws(
    () => unwrapWutheringWavesGrayResponse({ code: 200, data: null }),
    /code 200: missing data/,
  )
})
