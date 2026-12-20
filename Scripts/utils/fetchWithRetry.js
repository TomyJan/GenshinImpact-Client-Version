import { fetch as undiciFetch, ProxyAgent } from 'undici'

const RETRYABLE_STATUS_CODES = new Set([408, 429])
const proxyAgents = new Map()

function getProxyAgent(url) {
  if (!proxyAgents.has(url)) proxyAgents.set(url, new ProxyAgent(url))
  return proxyAgents.get(url)
}

process.once('beforeExit', () => {
  for (const agent of proxyAgents.values()) void agent.close().catch(() => {})
  proxyAgents.clear()
})

export async function fetchWithRetry(resource, options = {}) {
  const {
    timeout = 10000,
    retries = 2,
    retryDelay = 1000,
    proxyUrl,
    proxyOnly = false,
    fetchImpl = globalThis.fetch,
    proxyFetchImpl = undiciFetch,
    proxyAgentFactory,
    ...fetchOptions
  } = options

  let lastError
  let lastResponse

  for (let attempt = 0; !proxyOnly && attempt <= retries; attempt += 1) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeout)

    try {
      const response = await fetchImpl(resource, {
        ...fetchOptions,
        signal: controller.signal,
      })
      const shouldRetry =
        RETRYABLE_STATUS_CODES.has(response.status) || response.status >= 500

      if (!shouldRetry) return response

      if (attempt === retries) {
        if (proxyUrl) await response.body?.cancel()
        lastResponse = response
        break
      }

      await response.body?.cancel()
      console.warn(
        `请求失败 (${response.status})，将在 ${retryDelay * (attempt + 1)}ms 后重试 (${attempt + 1}/${retries})...`,
      )
    } catch (error) {
      if (attempt === retries) {
        lastError = error
        break
      }

      console.warn(
        `请求异常 (${error.name}: ${error.message})，将在 ${retryDelay * (attempt + 1)}ms 后重试 (${attempt + 1}/${retries})...`,
      )
    } finally {
      clearTimeout(timeoutId)
    }

    await new Promise((resolve) =>
      setTimeout(resolve, retryDelay * (attempt + 1)),
    )
  }

  if (proxyUrl && (proxyOnly || lastError || lastResponse)) {
    if (!proxyOnly)
      console.warn(
        'Direct request failed; retrying through the configured proxy...',
      )
    const dispatcher = proxyAgentFactory
      ? await proxyAgentFactory(proxyUrl)
      : getProxyAgent(proxyUrl)
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeout)

    try {
      return await proxyFetchImpl(resource, {
        ...fetchOptions,
        signal: controller.signal,
        dispatcher,
      })
    } catch (proxyError) {
      throw new Error(
        proxyOnly
          ? 'Request failed through the configured proxy'
          : 'Request failed both directly and through the configured proxy',
        {
          cause: proxyError,
        },
      )
    } finally {
      clearTimeout(timeoutId)
    }
  }

  if (lastResponse) return lastResponse
  throw lastError
}
