import { flushTelegramOutbox } from '../utils/telegramClient.js'

try {
  const result = await flushTelegramOutbox()
  console.log(
    `Telegram retry queue: ${result.delivered} delivered, ${result.pending} pending.`,
  )
} catch (error) {
  console.error('Unable to flush the Telegram retry queue:', error.message)
  process.exitCode = 1
}
