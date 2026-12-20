import assert from 'node:assert/strict'
import { test } from 'node:test'

import { getWutheringWavesAndroidDownloadUrl } from './wwAndroidDownloadUrl.js'

test('reads the current Kuro Android downloadContent.urls field', () => {
  const response = {
    code: 200,
    data: {
      gameEnterInfo: {
        game3CenterInfo: {
          downloadContent: {
            urls: ['https://downloads.example/current.apk'],
          },
        },
      },
    },
  }

  assert.equal(
    getWutheringWavesAndroidDownloadUrl(response),
    'https://downloads.example/current.apk',
  )
})

test('continues accepting the legacy downLoadUrl field', () => {
  const response = {
    data: {
      gameEnterInfo: {
        game3CenterInfo: {
          downLoadUrl: ['https://downloads.example/legacy.apk'],
        },
      },
    },
  }

  assert.equal(
    getWutheringWavesAndroidDownloadUrl(response),
    'https://downloads.example/legacy.apk',
  )
})

test('reports a missing Android download URL without indexing undefined', () => {
  assert.throws(
    () => getWutheringWavesAndroidDownloadUrl({ data: {} }),
    /download URL is missing/i,
  )
})
