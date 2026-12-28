import { spawn } from 'node:child_process'
import { URL } from 'node:url'
import z from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import type { WebFetchResult, WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'

export const name = 'web-free-curl'
export const inject = ['web']

export interface Config {
  searchProviderId?: string
  fetchProviderId?: string
  proxyUrl?: string
  timeoutMs?: number
}

export const Config: z<Config> = z.object({
  searchProviderId: z.string().default('bing-curl'),
  fetchProviderId: z.string().default('curl-http'),
  proxyUrl: z.string().default('http://127.0.0.1:6152'),
  timeoutMs: z.number().min(1000).max(120000).default(20000),
})

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

interface CurlResult { code: number; body: string }

function runCurl(url: string, timeoutMs: number, proxyUrl?: string, signal?: AbortSignal): Promise<CurlResult> {
  return new Promise((resolve, reject) => {
    const args = ['-sL', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', UA, '-H', 'Accept-Language: zh-CN,zh;q=0.9,en;q=0.8']
    if (proxyUrl) args.push('-x', proxyUrl)
    args.push('-w', '\n%{http_code}', url)
    const child = spawn('curl', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const onAbort = () => { child.kill('SIGKILL') }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (c: Buffer) => {
      if (out.length < 4 * 1024 * 1024) out += c.toString('utf8')
    })
    child.stderr.on('data', (c: Buffer) => { err += c.toString('utf8') })
    child.on('error', reject)
    child.on('close', () => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) { reject(new Error('aborted')); return }
      const idx = out.lastIndexOf('\n')
      const code = idx >= 0 ? Number(out.slice(idx + 1).trim()) || 0 : 0
      const body = idx >= 0 ? out.slice(0, idx) : out
      resolve({ code: code || (err ? 0 : 200), body })
    })
  })
}

async function fetchResilient(url: string, timeoutMs: number, proxyUrl?: string, signal?: AbortSignal): Promise<CurlResult> {
  const direct = await runCurl(url, timeoutMs, undefined, signal).catch(() => ({ code: 0, body: '' }))
  if (direct.code >= 200 && direct.code < 300 && direct.body.length > 1500) return direct
  if (!proxyUrl || signal?.aborted) return direct
  const proxied = await runCurl(url, timeoutMs, proxyUrl, signal).catch(() => ({ code: 0, body: '' }))
  return proxied.code >= 200 ? proxied : direct
}

export function decodeEntities(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', hellip: '…' }
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (_m, ent: string) => {
    if (ent.startsWith('#x')) return String.fromCodePoint(parseInt(ent.slice(2), 16))
    if (ent.startsWith('#')) return String.fromCodePoint(parseInt(ent.slice(1), 10))
    return named[ent] ?? '&' + ent + ';'
  })
}

export function unwrapBingUrl(u: string): string {
  try {
    const q = new URL(u).searchParams.get('u') ?? ''
    if (q.startsWith('a1')) {
      return Buffer.from(q.slice(2), 'base64').toString('utf8')
    }
  } catch { /* not a bing redirect */ }
  return u
}

function stripTags(fragment: string): string {
  return decodeEntities(fragment.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
}

export function parseBingResults(html: string, limit: number): WebSearchSource[] {
  const out: WebSearchSource[] = []
  const blocks = html.match(/<li class="b_algo"[\s\S]*?<\/li>/g) ?? []
  for (const block of blocks) {
    const m = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!m || !m[1] || !m[2]) continue
    const url = unwrapBingUrl(decodeEntities(m[1]))
    if (!url.startsWith('http') || url.includes('bing.com/ck/')) continue
    const title = stripTags(m[2])
    const pMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
    const snippet = pMatch && pMatch[1] ? stripTags(pMatch[1]) : ''
    if (title && !out.some(x => x.url === url)) out.push({ url, title, ...(snippet ? { snippet } : {}) })
    if (out.length >= limit) break
  }
  return out
}

function htmlToText(raw: string): string {
  const cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<\/(?:p|div|h[1-6]|li|tr|br)>\s*/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
  const text = decodeEntities(cleaned.replace(/<[^>]+>/g, ''))
  return text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n')
}

export function apply(ctx: Context, config: Config): void {
  const searchId = config.searchProviderId ?? 'bing-curl'
  const fetchId = config.fetchProviderId ?? 'curl-http'
  const proxy = config.proxyUrl !== undefined && config.proxyUrl !== '' ? config.proxyUrl : undefined
  const timeoutMs = config.timeoutMs ?? 20000

  ctx.web.registerSearchProvider({
    id: searchId,
    title: 'Bing (curl, free)',
    description: 'Free Bing HTML search via curl; no paid Search API',
    available: () => true,
    async search(request: { query: string; maxResults?: number }, signal?: AbortSignal): Promise<WebSearchResult> {
      const limit = request.maxResults ?? 8
      const url = `https://www.bing.com/search?q=${encodeURIComponent(request.query)}&setlang=zh-CN&count=${Math.max(limit * 2, 10)}`
      const res = await fetchResilient(url, timeoutMs, proxy, signal)
      const sources = parseBingResults(res.body, limit)
      if (sources.length === 0) throw new Error(`bing-curl: no results parsed (http ${res.code}, body ${res.body.length} chars); try again or switch searchProvider`)
      return { sources, truncated: sources.length >= limit }
    },
  })

  ctx.web.registerFetchProvider({
    id: fetchId,
    title: 'curl HTTP (free)',
    description: 'Direct curl fetch with proxy fallback and HTML-to-text cleanup',
    available: () => true,
    async fetch(request: { url: string }, signal?: AbortSignal): Promise<WebFetchResult> {
      const res = await fetchResilient(request.url, timeoutMs, proxy, signal)
      const isHtml = /<html|<body/i.test(res.body)
      return {
        url: request.url,
        statusCode: res.code || 200,
        body: { kind: isHtml ? 'text' : 'text', content: isHtml ? htmlToText(res.body) : res.body },
        truncated: false,
      }
    },
  })
}
