import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { flushTelegramOutbox, sendTelegramMessage } from './telegramClient.js'

test('sends the message as a POST and returns only an acknowledged result', async () => {
  let requestUrl
  let requestOptions
  const response = new Response(
    JSON.stringify({ ok: true, result: { message_id: 42 } }),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    },
  )

  const result = await sendTelegramMessage(
    { token: 'test-token', chatId: '-100-test-chat', text: 'test update' },
    {
      proxyUrl: 'http://127.0.0.1:7890',
      request: async (url, options) => {
        requestUrl = new URL(url)
        requestOptions = options
        return response
      },
    },
  )

  assert.equal(requestUrl.pathname, '/bottest-token/sendMessage')
  assert.equal(requestOptions.method, 'POST')
  assert.deepEqual(JSON.parse(requestOptions.body), {
    chat_id: '-100-test-chat',
    text: 'test update',
    parse_mode: 'MarkdownV2',
    disable_web_page_preview: true,
  })
  assert.equal(requestOptions.proxyUrl, 'http://127.0.0.1:7890')
  assert.equal(result.ok, true)
})

test('treats a Telegram API rejection as a failed delivery', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'tg-rejected-'))
  const outboxPath = path.join(directory, 'outbox.json')
  try {
    const delivery = await sendTelegramMessage(
      { token: 'test-token', chatId: 'test-chat', text: 'test update' },
      {
        outboxPath,
        queueOnFailure: true,
        request: async () =>
          new Response(JSON.stringify({ ok: false, error_code: 403 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      },
    )

    assert.equal(delivery.ok, false)
    assert.equal(delivery.queued, true)
    assert.equal(JSON.parse(await readFile(outboxPath, 'utf8')).length, 1)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('persists a failed message without its bot token and flushes it later', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'tg-outbox-'))
  const outboxPath = path.join(directory, 'outbox.json')
  try {
    const queued = await sendTelegramMessage(
      {
        token: 'secret-test-token',
        chatId: 'test-chat',
        text: 'missed update',
      },
      {
        outboxPath,
        queueOnFailure: true,
        request: async () => {
          throw new TypeError('network unavailable')
        },
      },
    )

    assert.equal(queued.ok, false)
    assert.equal(queued.queued, true)
    const saved = await readFile(outboxPath, 'utf8')
    assert.equal(saved.includes('secret-test-token'), false)
    assert.equal(JSON.parse(saved).length, 1)

    const flushed = await flushTelegramOutbox({
      outboxPath,
      token: 'secret-test-token',
      request: async (_url, options) => {
        assert.equal(JSON.parse(options.body).text, 'missed update')
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 43 } }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        )
      },
    })

    assert.deepEqual(flushed, { delivered: 1, pending: 0 })
    assert.deepEqual(JSON.parse(await readFile(outboxPath, 'utf8')), [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('fails the caller when delivery fails and persistent queuing is disabled', async () => {
  await assert.rejects(
    sendTelegramMessage(
      { token: 'test-token', chatId: 'test-chat', text: 'update' },
      {
        queueOnFailure: false,
        request: async () =>
          new Response(JSON.stringify({ ok: false, error_code: 403 }), {
            status: 200,
          }),
      },
    ),
    /Telegram rejected the message/,
  )
})

test('deduplicates queued notifications and preserves text and parse mode on retry', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'tg-dedupe-'))
  const outboxPath = path.join(directory, 'outbox.json')
  const payload = {
    token: 'test-token',
    chatId: 'test-chat',
    text: '<b>版本 4.0.0</b>\noriginal & text',
    parseMode: 'HTML',
  }
  try {
    const options = {
      outboxPath,
      queueOnFailure: true,
      request: async () => {
        throw new Error('unavailable')
      },
    }
    await sendTelegramMessage(payload, options)
    await sendTelegramMessage(payload, options)
    assert.equal(JSON.parse(await readFile(outboxPath, 'utf8')).length, 1)
    const failed = await flushTelegramOutbox({
      ...options,
      token: payload.token,
    })
    assert.deepEqual(failed, { delivered: 0, pending: 1 })
    const result = await flushTelegramOutbox({
      outboxPath,
      token: payload.token,
      request: async (_url, requestOptions) => {
        assert.equal(requestOptions.proxyOnly, true)
        const body = JSON.parse(requestOptions.body)
        assert.equal(body.text, payload.text)
        assert.equal(body.parse_mode, payload.parseMode)
        return new Response(JSON.stringify({ ok: true }))
      },
    })
    assert.deepEqual(result, { delivered: 1, pending: 0 })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
