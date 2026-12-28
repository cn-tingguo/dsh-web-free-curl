/** DSH web providers backed by local curl: Bing search and page fetch. */
import z from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import type { WebFetchRequest, WebFetchResult, WebSearchRequest, WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import { classifyContentKind, decodeBytes, mimeOf } from './content.ts'
import { looksLikeBingChallenge, parseBingResults, parseBingRss } from './bing.ts'
import { asWebProviderError, messageOf, WebProviderError } from './errors.ts'
import { fetchWithFallback, type CurlResponse, type TransportOptions } from './transport.ts'

export { decodeEntities, htmlToText, looksLikeBingChallenge, parseBingResults, parseBingRss, stripTags, unwrapBingUrl } from './bing.ts'

export const name = 'web-free-curl'
export const inject = ['web']

export interface Config {
  searchProviderId?: string
  fetchProviderId?: string
  proxyUrl?: string
  timeoutMs?: number
  maxResponseBytes?: number
  maxBodyChars?: number
  maxRedirects?: number
  useProxy?: boolean
  searchBaseUrl?: string
}

const DEFAULT_PROXY = 'http://127.0.0.1:6152'
const DEFAULT_TIMEOUT_MS = 20000
const DEFAULT_MAX_RESPONSE_BYTES = 5_000_000
const DEFAULT_MAX_BODY_CHARS = 100_000
const DEFAULT_MAX_REDIRECTS = 5
const SEARCH_MAX_RESULTS = 50
const DEFAULT_SEARCH_BASE_URL = 'https://www.bing.com'

export const Config: z<Config> = z.object({
  searchProviderId: z.string().default('bing-curl'),
  fetchProviderId: z.string().default('curl-http'),
  proxyUrl: z.string().default(DEFAULT_PROXY),
  timeoutMs: z.number().min(1000).max(120000).default(DEFAULT_TIMEOUT_MS),
  maxResponseBytes: z.number().min(1024).max(50_000_000).default(DEFAULT_MAX_RESPONSE_BYTES),
  maxBodyChars: z.number().min(1000).max(1_000_000).default(DEFAULT_MAX_BODY_CHARS),
  maxRedirects: z.number().min(0).max(20).default(DEFAULT_MAX_REDIRECTS),
  useProxy: z.boolean().default(true),
  searchBaseUrl: z.string().default(DEFAULT_SEARCH_BASE_URL),
})

/** Resolved transport limits shared by search and fetch. */
function resolveOptions(config: Config): TransportOptions {
  const proxyUrl = config.proxyUrl?.trim() ?? ''
  return {
    timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxResponseBytes: config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
    maxRedirects: config.maxRedirects ?? DEFAULT_MAX_REDIRECTS,
    maxBodyChars: config.maxBodyChars ?? DEFAULT_MAX_BODY_CHARS,
    ...(proxyUrl ? { proxyUrl } : {}),
    useProxy: config.useProxy ?? true,
  }
}

/** Run one search attempt against a specific Bing endpoint shape. */
async function searchOnce(
  url: string,
  options: TransportOptions,
  limit: number,
  signal: AbortSignal | undefined,
): Promise<{ sources: WebSearchSource[]; response: CurlResponse }> {
  const response = await fetchWithFallback(url, options, signal)
  const status = response.meta.httpCode
  if (status < 200 || status >= 300) {
    throw new WebProviderError('WEB_PROVIDER_ERROR', 'Bing returned HTTP ' + status + ' for ' + url)
  }
  const contentType = response.meta.contentType ?? ''
  const text = decodeBytes(response.body, contentType)
  if (/xml/i.test(mimeOf(contentType)) || /^\s*<\?xml/i.test(text) || /^\s*<rss/i.test(text)) {
    return { sources: parseBingRss(text, limit + 1), response }
  }
  if (looksLikeBingChallenge(text)) {
    throw new WebProviderError('WEB_PROVIDER_ERROR', 'Bing returned an anti-bot challenge page; retry later')
  }
  return { sources: parseBingResults(text, limit + 1), response }
}

/** Search Bing via RSS first, falling back to HTML. */
async function searchBing(query: string, limit: number, options: TransportOptions, searchBaseUrl: string, signal?: AbortSignal): Promise<WebSearchResult> {
  const trimmed = query.trim()
  if (!trimmed) throw new WebProviderError('WEB_PROVIDER_ERROR', 'search query is empty')
  const count = Math.min(SEARCH_MAX_RESULTS, Math.max(limit + 1, 10))
  const params = new URLSearchParams({ q: trimmed, count: String(count), setlang: 'zh-CN' })
  const base = searchBaseUrl.replace(/\/+$/, '')
  const rssUrl = base + '/search?' + params.toString() + '&format=rss'
  const htmlUrl = base + '/search?' + params.toString()
  const deadline = Date.now() + options.timeoutMs
  let lastError: unknown
  for (const url of [rssUrl, htmlUrl]) {
    const remaining = deadline - Date.now()
    if (remaining < 250) break
    try {
      const { sources } = await searchOnce(url, { ...options, timeoutMs: remaining }, limit, signal)
      if (sources.length > 0) {
        const truncated = sources.length > limit
        return { sources: sources.slice(0, limit), truncated }
      }
    } catch (error) {
      lastError = error
      if (signal?.aborted) throw asWebProviderError(error, 'search aborted')
    }
  }
  if (lastError) throw asWebProviderError(lastError, 'search failed')
  return { sources: [], truncated: false }
}

/** Execute one page fetch and decode the body according to its type. */
async function fetchPage(request: WebFetchRequest, options: TransportOptions, signal?: AbortSignal): Promise<WebFetchResult> {
  const response = await fetchWithFallback(request.url, options, signal)
  const { meta, body, sizeTruncated } = response
  const kind = classifyContentKind(meta.contentType, body)
  if (kind === undefined) {
    const label = meta.contentType ? mimeOf(meta.contentType) || meta.contentType : 'unknown'
    throw new WebProviderError('WEB_UNSUPPORTED_CONTENT_TYPE', 'unsupported content type "' + label + '"')
  }
  const decoded = decodeBytes(body, meta.contentType)
  const charTruncated = decoded.length > options.maxBodyChars
  const content = charTruncated ? decoded.slice(0, options.maxBodyChars) : decoded
  return {
    url: meta.effectiveUrl,
    statusCode: meta.httpCode,
    body: { kind, content },
    truncated: sizeTruncated || charTruncated,
  }
}

/** Register the free curl-backed search and fetch providers. */
export function apply(ctx: Context, config: Config): void {
  const searchId = config.searchProviderId ?? 'bing-curl'
  const fetchId = config.fetchProviderId ?? 'curl-http'
  const options = resolveOptions(config)
  const searchBaseUrl = config.searchBaseUrl ?? DEFAULT_SEARCH_BASE_URL

  ctx.web.registerSearchProvider({
    id: searchId,
    title: 'Bing (curl, free)',
    description: 'Free Bing RSS and HTML search via curl; no paid Search API',
    available: () => true,
    async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
      const limit = Math.min(SEARCH_MAX_RESULTS, Math.max(1, Math.floor(request.maxResults ?? 8)))
      try {
        return await searchBing(request.query, limit, options, searchBaseUrl, signal)
      } catch (error) {
        throw asWebProviderError(error, 'search failed: ' + messageOf(error))
      }
    },
  })

  ctx.web.registerFetchProvider({
    id: fetchId,
    title: 'curl HTTP (free)',
    description: 'Direct curl fetch with local proxy routing, charset decoding, and HTML classification',
    available: () => true,
    async fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult> {
      try {
        return await fetchPage(request, options, signal)
      } catch (error) {
        throw asWebProviderError(error, 'fetch failed: ' + messageOf(error))
      }
    },
  })
}
