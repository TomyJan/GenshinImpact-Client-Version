import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { fetchWithRetry } from './fetchWithRetry.js'

export const LOCAL_HTTP_PROXY = 'http://127.0.0.1:7890'

function getOutboxPath() {
  if (process.env.TG_OUTBOX_PATH) return process.env.TG_OUTBOX_PATH
  const dataRoot = process.env.LOCALAPPDATA || os.tmpdir()
  return path.join(
    dataRoot,
    'GenshinImpact-Client-Version',
    'telegram-outbox.json',
  )
}

function getNotificationId({ chatId, text, parseMode }) {
  return createHash('sha256')
    .update(`${chatId}\0${parseMode}\0${text}`)
    .digest('hex')
}

async function readOutbox(outboxPath) {
  try {
    const contents = await readFile(outboxPath, 'utf8')
    const items = JSON.parse(contents)
    if (!Array.isArray(items)) throw new Error('Invalid outbox format')
    return items
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw new Error('Unable to read Telegram retry queue')
  }
}

async function writeOutbox(outboxPath, items) {
  await mkdir(path.dirname(outboxPath), { recursive: true })
  const temporaryPath = `${outboxPath}.${randomUUID()}.tmp`
  await writeFile(temporaryPath, `${JSON.stringify(items, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  await rename(temporaryPath, outboxPath)
}

async function enqueueTelegramMessage(payload, outboxPath) {
  const queue = await readOutbox(outboxPath)
  const id = getNotificationId(payload)
  if (!queue.some((item) => item.id === id)) {
    queue.push({ id, ...payload, queuedAt: new Date().toISOString() })
    await writeOutbox(outboxPath, queue)
  }
}

async function postTelegramMessage(payload, { request, proxyUrl, proxyOnly }) {
  const endpoint = new URL(
    `/bot${payload.token}/sendMessage`,
    'https://api.telegram.org',
  )
  let response
  try {
    response = await request(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: payload.chatId,
        text: payload.text,
        parse_mode: payload.parseMode,
        disable_web_page_preview: true,
      }),
      timeout: 15000,
      retries: 0,
      proxyUrl,
      proxyOnly,
    })
  } catch (error) {
    throw new Error(
      'Telegram request failed directly and through the configured proxy',
      {
        cause: error,
      },
    )
  }

  let result
  try {
    result = await response.json()
  } catch (error) {
    throw new Error('Telegram returned an invalid response', { cause: error })
  }

  if (!response.ok || result?.ok !== true) {
    throw new Error(
      `Telegram rejected the message (HTTP ${response.status}, API code ${result?.error_code ?? 'unknown'})`,
    )
  }

  return result
}

export async function sendTelegramMessage(
  { token, chatId, text, parseMode = 'MarkdownV2' },
  {
    request = fetchWithRetry,
    proxyUrl = process.env.TG_PROXY_URL ||
      (process.platform === 'win32' && !process.env.CI
        ? LOCAL_HTTP_PROXY
        : undefined),
    outboxPath = getOutboxPath(),
    queueOnFailure = Boolean(
      process.env.TG_OUTBOX_PATH ||
      (process.env.LOCALAPPDATA && !process.env.CI),
    ),
    proxyOnly = false,
  } = {},
) {
  if (!token) throw new Error('TGBotToken is not configured')
  if (!chatId) throw new Error('Telegram target is not configured')
  if (typeof text !== 'string' || !text)
    throw new Error('Telegram message is empty')

  const payload = { token, chatId, text, parseMode }
  try {
    const result = await postTelegramMessage(payload, {
      request,
      proxyUrl,
      proxyOnly,
    })
    return { ok: true, result }
  } catch (error) {
    if (!queueOnFailure) throw error
    await enqueueTelegramMessage({ chatId, text, parseMode }, outboxPath)
    console.error(
      error.message.startsWith('Telegram rejected the message')
        ? `Telegram rejected delivery (${error.message}); saved it for retry.`
        : 'Telegram delivery is pending; saved it for retry through the local proxy.',
    )
    return { ok: false, queued: true }
  }
}

export async function flushTelegramOutbox(options = {}) {
  const outboxPath = options.outboxPath || getOutboxPath()
  const token = options.token || process.env.TGBotToken
  const queue = await readOutbox(outboxPath)
  let pending = [...queue]
  let delivered = 0
  const targets = {
    GI: process.env.TGMsgID_GI || process.env.TGMsgID,
    SR: process.env.TGMsgID_SR || process.env.TGMsgID,
    WW: process.env.TGMsgID_WW || process.env.TGMsgID,
  }

  for (const item of queue) {
    const chatId = item.chatId || targets[item.target]
    if (!chatId) {
      console.error(
        'Telegram retry item has no configured target; it remains pending.',
      )
      continue
    }

    try {
      const result = await sendTelegramMessage(
        { ...item, token, chatId },
        {
          ...options,
          outboxPath,
          queueOnFailure: false,
          proxyOnly: options.proxyOnly ?? true,
        },
      )
      if (result.ok) {
        delivered += 1
        pending = pending.filter((queuedItem) => queuedItem.id !== item.id)
        await writeOutbox(outboxPath, pending)
      } else {
        console.error(
          'Telegram retry item remains pending after a failed attempt.',
        )
      }
    } catch {
      console.error(
        'Telegram rejected a queued notification; it remains pending.',
      )
    }
  }

  return { delivered, pending: pending.length }
}
