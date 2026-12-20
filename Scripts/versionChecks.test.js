import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

async function runCheck(
  name,
  args,
  response,
  initialFiles = {},
  onPush = () => {},
) {
  const files = new Map(Object.entries(initialFiles))
  const process = {
    argv: ['node', name, ...args],
    exitCode: 0,
    exit(code) {
      this.exitCode = code
      throw exit
    },
  }
  const exit = new Error('exit')
  const pushes = []
  const push = new Proxy(
    {},
    {
      get:
        (_target, method) =>
        async (...values) => {
          pushes.push({ method, values })
          return onPush({ files, method, values })
        },
    },
  )
  const source = fs
    .readFileSync(new URL(name, import.meta.url), 'utf8')
    .replace(/^import .+\r?\n/gm, '')
    .replace(/^(get(?:Win|Android)\w*Version\(\))$/m, 'await $1')
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  try {
    await new AsyncFunction(
      'fs',
      'push',
      'fetchWithRetry',
      'process',
      'console',
      source,
    )(
      {
        readFileSync(file) {
          if (!files.has(file)) throw new Error(`Missing file: ${file}`)
          return files.get(file)
        },
        writeFileSync: (file, data) => files.set(file, data),
        existsSync: (file) => files.has(file),
        unlinkSync: (file) => files.delete(file),
      },
      push,
      async () => ({
        ok: true,
        json: async () => structuredClone(response),
        ...response,
      }),
      process,
      { log() {}, error() {} },
    )
  } catch (error) {
    if (error !== exit) throw error
  }
  return { files, pushes, exitCode: process.exitCode }
}

const cachePath = './Scripts/data/GI/latest_Win_Game_OS.json'
const peerPath = './Scripts/data/GI/latest_Win_Game_CN.json'
const markerPath = './Scripts/data/GI/tmp-not_pushed_win_GI_server.txt'
const oldCache = { latestVersion: '1.0.0' }
const newCache = { latestVersion: '2.0.0' }
const gameResponse = {
  retcode: 0,
  data: {
    game_packages: [
      { game: { biz: 'hk4e_global' }, main: { major: { version: '2.0.0' } } },
    ],
  },
}
const initialGameFiles = {
  [cachePath]: JSON.stringify(oldCache),
  [peerPath]: JSON.stringify(newCache),
  [markerPath]: 'CN',
}

test('game notification sees both updated caches before clearing the waiting marker', async () => {
  const result = await runCheck(
    'getWinGameVersion.js',
    ['gi', 'os'],
    gameResponse,
    initialGameFiles,
    ({ files }) => {
      assert.deepEqual(
        JSON.parse(files.get(cachePath)),
        JSON.parse(files.get(peerPath)),
      )
      assert.equal(files.get(markerPath), 'CN')
    },
  )
  assert.equal(result.exitCode, 0)
  assert.equal(result.pushes.length, 1)
  assert.equal(result.files.has(markerPath), false)
  assert.deepEqual(JSON.parse(result.files.get(cachePath)), newCache)
})

test('failed game notification restores the cache and keeps the waiting marker for retry', async () => {
  const result = await runCheck(
    'getWinGameVersion.js',
    ['gi', 'os'],
    gameResponse,
    initialGameFiles,
    () => {
      throw new Error('delivery failed')
    },
  )
  assert.notEqual(result.exitCode, 0)
  assert.deepEqual(JSON.parse(result.files.get(cachePath)), oldCache)
  assert.equal(result.files.get(markerPath), 'CN')
})

test('malformed game responses fail before changing caches or sending a notification', async () => {
  const result = await runCheck(
    'getWinGameVersion.js',
    ['gi', 'os'],
    { retcode: 0, data: {} },
    initialGameFiles,
  )
  assert.notEqual(result.exitCode, 0)
  assert.equal(result.pushes.length, 0)
  assert.deepEqual(JSON.parse(result.files.get(cachePath)), oldCache)
})

for (const [name, args, cache] of [
  [
    'getWinLauncherVersion.js',
    ['gi', 'cn'],
    './Scripts/data/GI/latest_Win_Launcher_CN.json',
  ],
  [
    'getAndroidGameVersion.js',
    ['gi'],
    './Scripts/data/GI/latest_Android_Game_CN.json',
  ],
]) {
  test(`${name} preserves its cache when notification fails`, async () => {
    const result = await runCheck(
      name,
      args,
      { url: 'https://download.example/new' },
      { [cache]: JSON.stringify({ link: 'old' }) },
      () => {
        throw new Error('delivery failed')
      },
    )
    assert.notEqual(result.exitCode, 0)
    assert.equal(JSON.parse(result.files.get(cache)).link, 'old')
  })
  test(`${name} reports unsuccessful HTTP responses as failures`, async () => {
    const result = await runCheck(name, args, {
      ok: false,
      status: 503,
      statusText: 'Unavailable',
    })
    assert.notEqual(result.exitCode, 0)
    assert.equal(result.pushes.length, 0)
    assert.equal(result.files.size, 0)
  })
}
