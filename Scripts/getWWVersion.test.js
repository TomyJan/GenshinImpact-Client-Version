import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import * as wwResources from './utils/wwResources.js'
import { unwrapWutheringWavesGrayResponse } from './utils/wwGrayApi.js'

const appUrl =
  'https://prod-cn-alicdn-gamestarter.kurogame.com/launcher/app/10003_oLNgHF1CESo51DGHN2odtp40e3oI1HfZ/index.json'
const gameUrl =
  'https://prod-cn-alicdn-gamestarter.kurogame.com/launcher/game/10003_oLNgHF1CESo51DGHN2odtp40e3oI1HfZ/G152/official/index.json'
const osAppUrl =
  'https://prod-alicdn-gamestarter.kurogame.com/launcher/app/50004_P7xcUZnEr1AXIGON25E6KjpOgTlVrg6e/index.json'
const osGameUrl =
  'https://prod-alicdn-gamestarter.kurogame.com/launcher/game/50004_P7xcUZnEr1AXIGON25E6KjpOgTlVrg6e/G153/official/index.json'
const cdnList = [{ url: 'https://cdn.example/' }]
const launcher = {
  default: {
    cdnList,
    resource: { version: '3.0.1.0', path: 'launcher.zip', size: 465198503 },
    changelog: { 'zh-Hans': '优化了部分功能' },
  },
}
const pack = (name, version = '3.7.0') => ({
  version,
  indexFile: `${name}/indexFile.json`,
  baseUrl: 'zip/',
  size: { common: 10, sd: 5, hd: 20, uhd: 30 }[name],
})
const game = {
  cdnList,
  resourcePacks: {
    common: pack('common'),
    sd: pack('sd'),
    hd: pack('hd'),
    uhd: pack('uhd'),
  },
  bundles: {
    UHD: { resourcePacks: ['common', 'uhd'] },
    HD: { resourcePacks: ['common', 'hd'] },
    SD: { resourcePacks: ['common', 'sd'] },
  },
  config: {},
  predownload: null,
}

const resourceResponses = Object.fromEntries(
  ['common', 'uhd', 'hd', 'sd'].map((name) => [
    `https://cdn.example/${name}/indexFile.json`,
    {
      resource: [{ dest: `${name}.pak`, size: game.resourcePacks[name].size }],
    },
  ]),
)

// 执行真实脚本，仅替换文件、网络和推送边界，避免改动版本缓存或发出消息。
async function runScript(name, args, remote, initialFiles = {}) {
  remote = { ...resourceResponses, ...remote }
  const files = new Map(Object.entries(initialFiles))
  const requests = []
  const pushes = []
  let exitCode = 0
  const source = fs
    .readFileSync(new URL(name, import.meta.url), 'utf8')
    .replace(/^import .+\r?\n/gm, '')
    .replace(/^(getWin\w+Version\(\))$/m, 'await $1')
  const fakeFs = {
    readFileSync(file) {
      if (!files.has(file)) throw new Error(`Missing file: ${file}`)
      return files.get(file)
    },
    writeFileSync: (file, data) => files.set(file, data),
    existsSync: (file) => files.has(file),
    unlinkSync: (file) => files.delete(file),
    mkdirSync() {},
  }
  const exit = new Error('exit')
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  try {
    await new AsyncFunction(
      'fs',
      'push',
      'fetchWithRetry',
      'process',
      'console',
      'unwrapWutheringWavesGrayResponse',
      ...Object.keys(wwResources),
      source,
    )(
      fakeFs,
      {
        pushWinLauncher: async (...data) => pushes.push(data),
        pushWinGame: async (...data) => pushes.push(data),
      },
      async (url) => {
        requests.push(url)
        assert.ok(Object.hasOwn(remote, url), `Unexpected request: ${url}`)
        if (remote[url] instanceof Error) throw remote[url]
        return { ok: true, json: async () => structuredClone(remote[url]) }
      },
      {
        argv: ['node', name, ...args],
        exit(code) {
          exitCode = code
          throw exit
        },
      },
      { log() {}, error() {} },
      unwrapWutheringWavesGrayResponse,
      ...Object.values(wwResources),
    )
  } catch (error) {
    if (error !== exit) throw error
  }
  return { files, requests, pushes, exitCode }
}

const pendingGamePath = './Scripts/data/WW/tmp-not_pushed_win_WW_server.txt'

// 模拟下一步检查另一服且无更新，使已等待的单服消息正常发出。
async function flushPendingGame(result, server) {
  const other = server === 'OS' ? 'CN' : 'OS'
  const cache = `./Scripts/data/WW/latest_Win_Game_${other}.json`
  const unchanged = { default: { version: '3.7.0' } }
  const files = Object.fromEntries(result.files)
  files[cache] = JSON.stringify(unchanged)
  return runScript(
    'getWWWinGameVersion.js',
    [other.toLowerCase()],
    { [other === 'CN' ? gameUrl : osGameUrl]: unchanged },
    files,
  )
}

function withPredownload(version = '3.8.0') {
  return {
    ...structuredClone(game),
    predownload: {
      resourcePacks: Object.fromEntries(
        Object.entries(game.resourcePacks).map(([name, value]) => [
          name,
          {
            ...value,
            version,
            size: value.size * 2,
            indexFile: `pre/${name}.json`,
          },
        ]),
      ),
    },
  }
}

const preResourceResponses = Object.fromEntries(
  ['common', 'uhd', 'hd', 'sd'].map((name) => [
    `https://cdn.example/pre/${name}.json`,
    { resource: [{ dest: `pre-${name}.pak`, size: 2 }] },
  ]),
)

test('formal release and predownload wait for the peer and merge in either check order', async () => {
  for (const data of [game, withPredownload()]) {
    for (const first of ['CN', 'OS']) {
      const second = first === 'CN' ? 'OS' : 'CN'
      const remote = {
        [gameUrl]: data,
        [osGameUrl]: data,
        ...preResourceResponses,
      }
      const initial = {
        './Scripts/data/WW/latest_Win_Game_CN.json': JSON.stringify({
          default: { version: '3.6.1' },
        }),
        './Scripts/data/WW/latest_Win_Game_OS.json': JSON.stringify({
          default: { version: '3.6.1' },
        }),
      }
      const waiting = await runScript(
        'getWWWinGameVersion.js',
        [first.toLowerCase()],
        remote,
        initial,
      )
      assert.equal(waiting.pushes.length, 0)
      assert.ok(waiting.files.has(pendingGamePath))
      const repeated = await runScript(
        'getWWWinGameVersion.js',
        [first.toLowerCase()],
        remote,
        Object.fromEntries(waiting.files),
      )
      assert.equal(repeated.exitCode, 0)
      assert.equal(repeated.pushes.length, 0)
      assert.ok(repeated.files.has(pendingGamePath))
      const merged = await runScript(
        'getWWWinGameVersion.js',
        [second.toLowerCase()],
        remote,
        Object.fromEntries(repeated.files),
      )
      assert.equal(merged.exitCode, 0)
      assert.equal(merged.pushes.length, 1)
      assert.equal(merged.pushes[0][1], second)
      assert.equal(merged.pushes[0][5].server, first)
      assert.equal(merged.files.has(pendingGamePath), false)
      const message = await renderGameMessage(merged)
      assert.match(
        message,
        data.predownload ? /^鸣潮 Win PRE 更新/ : /^鸣潮 Win REL 更新/,
      )
      assert.match(message, /极致: `/)
      assert.match(message, /高清: `/)
      assert.match(message, /流畅: `/)
      assert.doesNotMatch(message, /undefined|NaN/)
      const next = await runScript(
        'getWWWinGameVersion.js',
        [first.toLowerCase()],
        remote,
        Object.fromEntries(merged.files),
      )
      assert.equal(next.pushes.length, 0)
      assert.equal(next.files.has(pendingGamePath), false)
    }
  }
})

test('a peer check without an update flushes the waiting server once', async () => {
  const waiting = await runScript('getWWWinGameVersion.js', ['cn'], {
    [gameUrl]: withPredownload(),
    ...preResourceResponses,
  })
  assert.equal(waiting.pushes.length, 0)
  const flushed = await flushPendingGame(waiting, 'CN')
  assert.equal(flushed.exitCode, 0)
  assert.equal(flushed.pushes.length, 1)
  assert.equal(flushed.pushes[0][1], 'CN')
  assert.equal(flushed.pushes[0][5], undefined)
  assert.equal(flushed.files.has(pendingGamePath), false)
})

test('merged packed messages share equal fields and retain per-server resource level differences', async () => {
  const os = structuredClone(game)
  os.resourcePacks.uhd.size = 35
  const remote = { [gameUrl]: game, [osGameUrl]: os }
  const waiting = await runScript('getWWWinGameVersion.js', ['cn'], remote)
  const merged = await runScript(
    'getWWWinGameVersion.js',
    ['os'],
    remote,
    Object.fromEntries(waiting.files),
  )
  const message = await renderGameMessage(merged)
  assert.equal(message.match(/版本:/g).length, 1)
  assert.equal(message.match(/文件数:/g).length, 1)
  assert.equal(message.match(/更新日志:/g).length, 1)
  assert.match(message, /CN 资源大小:\n极致: `40B`/)
  assert.match(message, /OS 资源大小:\n极致: `45B`/)
})

test('different predownload versions are sent separately without losing either update', async () => {
  const remote = {
    [gameUrl]: withPredownload('3.8.0'),
    [osGameUrl]: withPredownload('3.9.0'),
    ...preResourceResponses,
  }
  const waiting = await runScript('getWWWinGameVersion.js', ['cn'], remote)
  const second = await runScript(
    'getWWWinGameVersion.js',
    ['os'],
    remote,
    Object.fromEntries(waiting.files),
  )
  assert.equal(second.pushes.length, 1)
  assert.equal(second.pushes[0][1], 'CN')
  assert.equal(second.pushes[0][2].predownload.version, '3.8.0')
  assert.equal(second.pushes[0][5], undefined)
  assert.ok(second.files.has(pendingGamePath))
  const last = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    remote,
    Object.fromEntries(second.files),
  )
  assert.equal(last.pushes.length, 1)
  assert.equal(last.pushes[0][1], 'OS')
  assert.equal(last.pushes[0][2].predownload.version, '3.9.0')
  assert.equal(last.files.has(pendingGamePath), false)
})

test('a release change while predownload is unchanged remains a release notification', async () => {
  const data = withPredownload()
  const remote = { [gameUrl]: data, ...preResourceResponses }
  const seed = await runScript('getWWWinGameVersion.js', ['cn'], remote)
  const flushed = await flushPendingGame(seed, 'CN')
  const update = structuredClone(data)
  for (const pack of Object.values(update.resourcePacks)) pack.version = '3.7.1'
  const waiting = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    { ...remote, [gameUrl]: update },
    Object.fromEntries(flushed.files),
  )
  const result = await flushPendingGame(waiting, 'CN')
  assert.equal(result.pushes.length, 1)
  assert.equal(result.pushes[0][2].predownload, null)
  const message = await renderGameMessage(result)
  assert.match(message, /^鸣潮 Win CN REL 更新/)
  assert.match(message, /`3\.7\.1`/)
  assert.doesNotMatch(message, /3\.8\.0/)
})

test('release and predownload updates are kept separate while both notifications survive', async () => {
  const remote = {
    [gameUrl]: game,
    [osGameUrl]: withPredownload(),
    ...preResourceResponses,
  }
  const waiting = await runScript('getWWWinGameVersion.js', ['cn'], remote)
  const next = await runScript(
    'getWWWinGameVersion.js',
    ['os'],
    remote,
    Object.fromEntries(waiting.files),
  )
  assert.equal(next.pushes.length, 1)
  assert.equal(next.pushes[0][1], 'CN')
  assert.equal(next.pushes[0][2].predownload, null)
  assert.equal(next.pushes[0][5], undefined)
  const last = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    remote,
    Object.fromEntries(next.files),
  )
  assert.equal(last.pushes.length, 1)
  assert.equal(last.pushes[0][1], 'OS')
  assert.equal(last.pushes[0][2].predownload.version, '3.8.0')
  assert.equal(last.files.has(pendingGamePath), false)
})

test('gray game updates still push independently without a formal waiting marker', async () => {
  const source = fs.readFileSync(
    new URL('getWWWinGameVersion.js', import.meta.url),
    'utf8',
  )
  const url = source.match(/OS_NEW:\s*'([^']+)'/)[1]
  const result = await runScript('getWWWinGameVersion.js', ['os', 'new'], {
    [url]: { data: game },
  })
  assert.equal(result.exitCode, 0)
  assert.equal(result.pushes.length, 1)
  assert.equal(result.pushes[0][1], 'OS_NEW')
  assert.equal(result.pushes[0][4], true)
  assert.equal(result.files.has(pendingGamePath), false)
})

const exeApi =
  'https://download.kurogames.com/mc_WnGtDn85y8lJB4mTmYHYuNjIl9n6YGVm/official/cn/zh-Hans/pc_app.json'

test('CN official launcher uses the app index and matching official EXE', async () => {
  const result = await runScript('getWWWinLauncherVersion.js', ['cn'], {
    [appUrl]: launcher,
    [exeApi]: { version: '3.0.1', primary: 'https://example.com/setup.exe' },
  })
  assert.equal(result.exitCode, 0)
  assert.equal(result.pushes.length, 1)
  const [, server, data, , gray] = result.pushes[0]
  assert.equal(server, 'CN')
  assert.equal(gray, false)
  assert.equal(data.new.version, '3.0.1.0')
  assert.equal(data.new.url, 'https://example.com/setup.exe')
  assert.ok(result.files.has('./Scripts/data/WW/latest_Win_Launcher_CN.json'))
})

test('unchanged official launcher does not push again', async () => {
  const result = await runScript(
    'getWWWinLauncherVersion.js',
    ['cn'],
    { [appUrl]: launcher },
    {
      './Scripts/data/WW/latest_Win_Launcher_CN.json': JSON.stringify(launcher),
    },
  )
  assert.equal(result.pushes.length, 0)
  assert.equal(result.exitCode, 0)
})

test('OS official launcher uses the migrated app index and matching official EXE', async () => {
  const result = await runScript('getWWWinLauncherVersion.js', ['os'], {
    [osAppUrl]: launcher,
    'https://download.kurogames.net/mc_WnGtDn85y8lJB4mTmYHYuNjIl9n6YGVm/official/global/en/pc_app.json':
      { version: '3.0.1', primary: 'https://example.com/os-setup.exe' },
  })
  assert.equal(result.exitCode, 0)
  assert.equal(result.pushes.length, 1)
  const [, server, data, , gray] = result.pushes[0]
  assert.equal(server, 'OS')
  assert.equal(gray, false)
  assert.equal(data.new.version, '3.0.1.0')
  assert.equal(data.new.url, 'https://example.com/os-setup.exe')
  assert.ok(result.files.has('./Scripts/data/WW/latest_Win_Launcher_OS.json'))
})

test('OS migrated game detects release and predownload before waiting for CN', async () => {
  const data = structuredClone(game)
  for (const value of Object.values(data.resourcePacks)) value.version = '3.7.2'
  data.predownload = {
    resourcePacks: Object.fromEntries(
      Object.entries(data.resourcePacks).map(([name, value]) => [
        name,
        { ...value, version: '3.8.0', indexFile: `pre/${name}.json` },
      ]),
    ),
  }
  const remote = {
    [osGameUrl]: data,
    ...Object.fromEntries(
      ['common', 'uhd', 'hd', 'sd'].map((name) => [
        `https://cdn.example/pre/${name}.json`,
        { resource: [{ dest: `pre-${name}.pak` }] },
      ]),
    ),
  }
  const cache = './Scripts/data/WW/latest_Win_Game_OS.json'
  const result = await runScript('getWWWinGameVersion.js', ['os'], remote, {
    [cache]: JSON.stringify({ default: { version: '3.7.1' } }),
  })
  assert.equal(result.exitCode, 0)
  assert.equal(result.pushes.length, 0)
  const flushed = await flushPendingGame(result, 'OS')
  assert.equal(flushed.pushes.length, 1)
  const [, server, pushed, , gray] = flushed.pushes[0]
  assert.equal(server, 'OS')
  assert.equal(gray, false)
  assert.equal(pushed.default.version, '3.7.2')
  assert.equal(pushed.predownload.version, '3.8.0')
  const resources = JSON.parse(
    result.files.get('./Scripts/data/WW/latest_Win_Game_OS_Res.json'),
  )
  for (const level of ['UHD', 'HD', 'SD']) {
    assert.equal(resources.resourceLevels[level].fileCount, 2)
    assert.equal(resources.predownload.resourceLevels[level].fileCount, 2)
  }
  assert.ok(result.files.has('./WW/Win/Game/OS/REL3.7.2+PRE3.8.0.json'))
  const unchanged = await runScript(
    'getWWWinGameVersion.js',
    ['os'],
    remote,
    Object.fromEntries(flushed.files),
  )
  assert.equal(unchanged.exitCode, 0)
  assert.equal(unchanged.pushes.length, 0)
  assert.deepEqual(unchanged.requests, [osGameUrl])
})

test('CN official game counts every resource level and fetches common only once', async () => {
  const result = await runScript('getWWWinGameVersion.js', ['cn'], {
    [gameUrl]: game,
    'https://cdn.example/common/indexFile.json': {
      resource: [{ dest: 'client.exe', size: 10 }],
    },
    'https://cdn.example/hd/indexFile.json': {
      resource: [{ dest: 'hd.pak', size: 20 }],
    },
  })
  assert.equal(result.exitCode, 0)
  assert.equal(result.pushes.length, 0)
  const flushed = await flushPendingGame(result, 'CN')
  assert.equal(flushed.pushes.length, 1)
  assert.equal(flushed.pushes[0][1], 'CN')
  assert.equal(flushed.pushes[0][4], false)
  const data = flushed.pushes[0][2]
  assert.equal(data.default.version, '3.7.0')
  assert.equal(data.default.resourceLevel, 'HD')
  assert.deepEqual(data.default.resourceLevelSizes, { UHD: 40, HD: 30, SD: 15 })
  assert.deepEqual(data.resourcePacks, game.resourcePacks)
  const resources = JSON.parse(
    result.files.get('./Scripts/data/WW/latest_Win_Game_CN_Res.json'),
  )
  assert.deepEqual(
    resources.resource.map((file) => file.dest),
    ['client.exe', 'hd.pak'],
  )
  assert.deepEqual(resources.resourceLevels, {
    UHD: { fileCount: 2 },
    HD: { fileCount: 2 },
    SD: { fileCount: 2 },
  })
  assert.equal(
    result.requests.filter((url) => url.endsWith('/common/indexFile.json'))
      .length,
    1,
  )
  assert.equal(result.requests.length, 5)
})

test('legacy OS gray responses still unwrap data', async () => {
  for (const name of ['getWWWinLauncherVersion.js', 'getWWWinGameVersion.js']) {
    const source = fs.readFileSync(new URL(name, import.meta.url), 'utf8')
    const url = source.match(/OS_NEW:\s*'([^']+)'/)[1]
    const isLauncher = name.includes('Launcher')
    const data = isLauncher ? launcher : { default: { version: '3.7.0' } }
    const cache = `./Scripts/data/WW/latest_Win_${isLauncher ? 'Launcher' : 'Game'}_OS_NEW.json`
    const result = await runScript(
      name,
      ['os', 'new'],
      { [url]: { data } },
      { [cache]: JSON.stringify(data) },
    )
    assert.equal(result.exitCode, 0)
    assert.equal(result.pushes.length, 0)
  }
})

test('same-version resource migration pushes once and retries failed manifests', async () => {
  const cache = './Scripts/data/WW/latest_Win_Game_CN.json'
  const old = JSON.stringify({ default: { version: '3.7.0' } })
  const remote = {
    [gameUrl]: game,
    'https://cdn.example/common/indexFile.json': { resource: [] },
    'https://cdn.example/hd/indexFile.json': new Error('network unavailable'),
  }
  const failed = await runScript('getWWWinGameVersion.js', ['cn'], remote, {
    [cache]: old,
  })
  assert.notEqual(failed.exitCode, 0)
  assert.equal(failed.files.get(cache), old)
  assert.equal(failed.pushes.length, 0)

  remote['https://cdn.example/hd/indexFile.json'] = { resource: [] }
  const migrated = await runScript('getWWWinGameVersion.js', ['cn'], remote, {
    [cache]: old,
  })
  assert.equal(migrated.pushes.length, 0)
  assert.equal((await flushPendingGame(migrated, 'CN')).pushes.length, 1)
  const unchanged = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    remote,
    Object.fromEntries(migrated.files),
  )
  assert.equal(unchanged.pushes.length, 0)
  assert.deepEqual(unchanged.requests, [gameUrl])
})

test('official game message shows all Chinese resource levels without equal version arrows', async () => {
  const initialFiles = {
    './Scripts/data/WW/latest_Win_Game_CN.json': JSON.stringify({
      default: { version: '3.7.0' },
    }),
    './Scripts/data/WW/latest_Win_Game_CN_Res.json': JSON.stringify({
      resource: [{ dest: 'old.pak', size: 10 }],
    }),
    './Scripts/data/WW/latest_Win_Game_OS.json': '{}',
  }
  const result = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    {
      [gameUrl]: game,
      'https://cdn.example/common/indexFile.json': {
        resource: [{ dest: 'client.exe', size: 10 }],
      },
      'https://cdn.example/hd/indexFile.json': {
        resource: [{ dest: 'hd.pak', size: 20 }],
      },
    },
    initialFiles,
  )
  const message = await renderGameMessage(await flushPendingGame(result, 'CN'))
  assert.match(message, /^鸣潮 Win CN REL 更新/)
  assert.match(message, /\n文件数: `2`\n/)
  assert.match(message, /极致: `40B`/)
  assert.match(message, /高清: `30B`/)
  assert.match(message, /流畅: `15B`/)
  assert.ok(message.indexOf('极致:') < message.indexOf('高清:'))
  assert.doesNotMatch(message, /`3\.7\.0` \\=\\> `3\.7\.0`/)
  assert.doesNotMatch(message, /资源等级: HD/)
  assert.doesNotMatch(message, /高清文件数|极致文件数|流畅文件数/)
  assert.doesNotMatch(message, /灰度|undefined|NaN/)
})

async function renderGameMessage(result) {
  const source = fs
    .readFileSync(new URL('push/push.js', import.meta.url), 'utf8')
    .replace(/^import .+\r?\n/gm, '')
    .replace('export default new Push()', 'return new Push()')
  let message
  const exit = new Error('exit')
  const push = new Function(
    'fs',
    'path',
    'sendTelegramMessage',
    'process',
    'console',
    ...Object.keys(wwResources),
    source,
  )(
    {
      readFileSync: (file) => {
        assert.ok(result.files.has(file), `Missing file: ${file}`)
        return result.files.get(file)
      },
      readdirSync: (dir) =>
        [...result.files.keys()]
          .filter((file) => file.startsWith(dir))
          .map((file) => file.slice(dir.length)),
      statSync: () => ({ mtime: 0 }),
    },
    path,
    async ({ text }) => {
      message = text
      return { ok: true, result: { message_id: 1 } }
    },
    {
      env: { TGBotToken: 'test', TGMsgID: 'test' },
      exit(code) {
        assert.equal(code, 0)
        throw exit
      },
    },
    { log() {}, error() {} },
    ...Object.values(wwResources),
  )
  await push.pushWinGame(...result.pushes[0])
  return message
}

test('existing HD cache refreshes once to add all resource level sizes', async () => {
  const remote = {
    [gameUrl]: game,
    'https://cdn.example/common/indexFile.json': { resource: [] },
    'https://cdn.example/hd/indexFile.json': { resource: [] },
  }
  const result = await runScript('getWWWinGameVersion.js', ['cn'], remote, {
    './Scripts/data/WW/latest_Win_Game_CN.json': JSON.stringify({
      default: { version: '3.7.0', resourceLevel: 'HD' },
    }),
  })
  assert.equal(result.pushes.length, 0)
  assert.equal((await flushPendingGame(result, 'CN')).pushes.length, 1)
  const unchanged = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    remote,
    Object.fromEntries(result.files),
  )
  assert.equal(unchanged.pushes.length, 0)
})

test('PRE message uses the upcoming sizes for every resource level', async () => {
  const predownload = {
    resourcePacks: Object.fromEntries(
      Object.entries(game.resourcePacks).map(([name, value]) => [
        name,
        {
          ...value,
          version: '3.8.0',
          indexFile: `pre/${name}.json`,
          size: value.size * 2,
        },
      ]),
    ),
  }
  const result = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    {
      [gameUrl]: { ...game, predownload },
      'https://cdn.example/common/indexFile.json': { resource: [] },
      'https://cdn.example/hd/indexFile.json': { resource: [] },
      'https://cdn.example/pre/common.json': { resource: [] },
      'https://cdn.example/pre/hd.json': { resource: [] },
      'https://cdn.example/pre/uhd.json': { resource: [] },
      'https://cdn.example/pre/sd.json': { resource: [] },
    },
    {
      './Scripts/data/WW/latest_Win_Game_CN.json': JSON.stringify({
        default: { version: '3.7.0' },
      }),
      './Scripts/data/WW/latest_Win_Game_CN_Res.json': JSON.stringify({
        resource: [],
      }),
      './Scripts/data/WW/latest_Win_Game_OS.json': '{}',
    },
  )
  const message = await renderGameMessage(await flushPendingGame(result, 'CN'))
  assert.match(message, /^鸣潮 Win CN PRE 更新/)
  assert.match(message, /`3\.8\.0`/)
  assert.match(message, /极致: `80B`/)
  assert.match(message, /高清: `60B`/)
  assert.match(message, /流畅: `30B`/)
  assert.doesNotMatch(message, /`0` \\=\\> `0`/)
})

test('each field expands only when it differs between resource levels', async () => {
  const data = structuredClone(game)
  for (const name of ['uhd', 'hd', 'sd']) data.resourcePacks[name].size = 20
  data.resourcePacks.uhd.version = '3.8.0'
  data.bundles.UHD.changelog = { 'zh-Hans': '极致日志' }
  data.changelog = { 'zh-Hans': '共同日志' }
  const result = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    {
      [gameUrl]: data,
      'https://cdn.example/sd/indexFile.json': {
        resource: [{ dest: 'sd1.pak' }, { dest: 'sd2.pak' }],
      },
    },
    {
      './Scripts/data/WW/latest_Win_Game_OS.json': '{}',
    },
  )
  const message = await renderGameMessage(await flushPendingGame(result, 'CN'))
  assert.match(
    message,
    /版本:\n极致: `3\.7\.0 \+ 3\.8\.0`\n高清: `3\.7\.0`\n流畅: `3\.7\.0`/,
  )
  assert.match(message, /文件数:\n极致: `2`\n高清: `2`\n流畅: `3`/)
  assert.match(message, /资源大小: `30B`\n/)
  assert.match(
    message,
    /更新日志:\n极致: \n```极致日志```\n高清: \n```共同日志```\n流畅: \n```共同日志```/,
  )
  assert.doesNotMatch(message, /高清文件数|undefined|NaN/)
})

test('equal current counts still show differing changes from previous counts', async () => {
  const result = await runScript(
    'getWWWinGameVersion.js',
    ['cn'],
    { [gameUrl]: game },
    {
      './Scripts/data/WW/latest_Win_Game_OS.json': '{}',
    },
  )
  result.files.set('./Scripts/data/WW/last_Win_Game_CN.json', '{}')
  result.files.set(
    './Scripts/data/WW/last_Win_Game_CN_Res.json',
    JSON.stringify({
      resourceLevels: {
        UHD: { fileCount: 1 },
        HD: { fileCount: 2 },
        SD: { fileCount: 3 },
      },
    }),
  )
  const message = await renderGameMessage(await flushPendingGame(result, 'CN'))
  assert.match(
    message,
    /文件数:\n极致: `1` \\=\\> `2`\n高清: `2`\n流畅: `3` \\=\\> `2`/,
  )
})
