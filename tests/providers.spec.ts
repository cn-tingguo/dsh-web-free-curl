import { afterEach, describe, expect, it } from 'vitest'
import type { WebFetchResult, WebSearchResult } from '@deepseek-ai/dsh-web'
import { apply, WebProviderError } from '../src/index.ts'
import { fakeWebContext, startServer, type RegisteredProviders } from './helpers.ts'

/** Build a registry by calling apply with a minimal config. */
function setup(config: Record<string, unknown> = {}): RegisteredProviders {
  const registry: RegisteredProviders = {}
  const defaults = { proxyUrl: '', timeoutMs: 4000, maxRedirects: 3, maxResponseBytes: 200_000, maxBodyChars: 10_000, useProxy: false }
  apply(fakeWebContext(registry) as never, { ...defaults, ...config } as never)
  return registry
}

const closers: (() => Promise<void>)[] = []
afterEach(async () => { while (closers.length) await closers.pop()?.() })

async function withServer(handler: Parameters<typeof startServer>[0]): Promise<string> {
  const srv = await startServer(handler)
  closers.push(srv.close)
  return srv.base
}

describe('curl-http fetch provider', () => {
  it('fetches html with charset headers and returns html kind', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<html><body><h1>Hello</h1><p>World</p></body></html>')
    })
    const registry = setup()
    const result = await registry.fetch!.fetch({ url: base + '/page' })
    expect(result.statusCode).toBe(200)
    expect(result.body.kind).toBe('html')
    expect(result.body.content).toContain('Hello')
    expect(result.url).toBe(base + '/page')
    expect(result.truncated).toBe(false)
  })

  it('keeps json as text without HTML stripping', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ html: '<b>keep</b>', n: 1 }))
    })
    const registry = setup()
    const result = await registry.fetch!.fetch({ url: base + '/data.json' })
    expect(result.body.kind).toBe('text')
    expect(result.body.content).toContain('<b>keep</b>')
  })

  it('passes non-2xx status through as a result', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('missing')
    })
    const result = await setup().fetch!.fetch({ url: base + '/nope' })
    expect(result.statusCode).toBe(404)
    expect(result.body.content).toBe('missing')
  })

  it('follows same-origin redirects and reports the final url', async () => {
    const base = await withServer((req, res) => {
      if (req.url === '/start') { res.writeHead(302, { location: '/final' }); res.end() }
      else { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('done') }
    })
    const result = await setup().fetch!.fetch({ url: base + '/start' })
    expect(result.url).toBe(base + '/final')
    expect(result.body.content).toBe('done')
  })

  it('truncates oversized chunked responses and still reports the real status', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.write('x'.repeat(50_000))
      res.write('y'.repeat(50_000))
      res.end()
    })
    const result = await setup({ maxResponseBytes: 10_000, maxBodyChars: 1_000 }).fetch!.fetch({ url: base + '/big' })
    expect(result.statusCode).toBe(200)
    expect(result.truncated).toBe(true)
    expect(result.body.content.length).toBeLessThanOrEqual(1_000)
  })

  it('rejects binary content with an unsupported content type error', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]))
    })
    await expect(setup().fetch!.fetch({ url: base + '/a.png' })).rejects.toMatchObject({ code: 'WEB_UNSUPPORTED_CONTENT_TYPE' })
  })

  it('maps a timeout to WEB_FETCH_TIMEOUT within the configured budget', async () => {
    const base = await withServer((req, res) => {
      setTimeout(() => { try { res.writeHead(200); res.end('late') } catch {} }, 3000)
    })
    const started = Date.now()
    await expect(setup({ timeoutMs: 1000 }).fetch!.fetch({ url: base + '/slow' })).rejects.toMatchObject({ code: 'WEB_FETCH_TIMEOUT' })
    expect(Date.now() - started).toBeLessThan(2500)
  })

  it('aborts when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const base = await withServer((req, res) => { res.writeHead(200); res.end('x') })
    await expect(setup().fetch!.fetch({ url: base + '/' }, controller.signal)).rejects.toMatchObject({ code: 'WEB_ABORTED' })
  })

  it('rejects malformed and credentialed urls before network', async () => {
    const registry = setup()
    await expect(registry.fetch!.fetch({ url: 'file:///etc/passwd' })).rejects.toMatchObject({ code: 'WEB_INVALID_URL' })
    await expect(registry.fetch!.fetch({ url: 'not a url' })).rejects.toMatchObject({ code: 'WEB_INVALID_URL' })
    await expect(registry.fetch!.fetch({ url: 'https://user:pass@example.com/' })).rejects.toMatchObject({ code: 'WEB_BLOCKED_URL' })
  })

  it('decodes gbk body declared via meta', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(Buffer.concat([Buffer.from('<html><head><meta charset="gbk"></head><body>'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from('</body></html>')]))
    })
    const result = await setup().fetch!.fetch({ url: base + '/gbk' })
    expect(result.body.kind).toBe('html')
    expect(result.body.content).toContain('中文')
  })
})

describe('bing-curl search provider', () => {
  const rss = `<?xml version="1.0"?><rss><channel><item><title>Result One</title><link>https://example.com/one</link><description>First summary</description><pubDate>Mon, 28 Dec 2026 06:16:00 GMT</pubDate></item><item><title>Result Two</title><link>https://example.com/two</link><description>Second summary</description></item></channel></rss>`

  it('uses the rss endpoint first and returns parsed sources', async () => {
    let rssHits = 0
    const base = await withServer((req, res) => {
      if (req.url?.includes('format=rss')) { rssHits++; res.writeHead(200, { 'content-type': 'text/xml; charset=utf-8' }); res.end(rss); return }
      res.writeHead(500); res.end('unexpected html call')
    })
    const registry = setup({ searchBaseUrl: base })
    const result = await registry.search!.search({ query: 'DeepSeek Harness', maxResults: 2 })
    expect(rssHits).toBe(1)
    expect(result.sources).toEqual([
      { url: 'https://example.com/one', title: 'Result One', snippet: 'First summary', publishedAt: 'Mon, 28 Dec 2026 06:16:00 GMT' },
      { url: 'https://example.com/two', title: 'Result Two', snippet: 'Second summary' },
    ])
    expect(result.truncated).toBe(false)
  })

  it('falls back to html when rss yields nothing', async () => {
    const base = await withServer((req, res) => {
      if (req.url?.includes('format=rss')) { res.writeHead(200, { 'content-type': 'application/xml' }); res.end('<rss><channel></channel></rss>'); return }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<html><body><ol><li class="b_algo"><h2><a href="https://example.com/html">From HTML</a></h2><div class="b_caption"><p>Html snippet</p></div></li></ol></body></html>')
    })
    const result = await setup({ searchBaseUrl: base }).search!.search({ query: 'x', maxResults: 5 })
    expect(result.sources[0]).toEqual({ url: 'https://example.com/html', title: 'From HTML', snippet: 'Html snippet' })
  })

  it('throws a coded error on challenge pages', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<html><body>Verify you are human captcha</body></html>')
    })
    await expect(setup({ searchBaseUrl: base }).search!.search({ query: 'x', maxResults: 5 })).rejects.toMatchObject({ code: 'WEB_PROVIDER_ERROR' })
  })

  it('returns truncated when more results exist than the limit', async () => {
    const base = await withServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/xml' })
      res.end(rss)
    })
    const result = await setup({ searchBaseUrl: base }).search!.search({ query: 'x', maxResults: 1 })
    expect(result.sources).toHaveLength(1)
    expect(result.truncated).toBe(true)
  })
})

describe('proxy routing', () => {

  it('classifies foreign, domestic, and private hosts for proxy routing', async () => {
    const { shouldUseProxy } = await import('../src/transport.ts')
    const options = { timeoutMs: 4000, maxResponseBytes: 100_000, maxRedirects: 3, maxBodyChars: 10_000, proxyUrl: 'http://127.0.0.1:6152' }
    expect(shouldUseProxy('https://github.com/deepseek-ai', options)).toBe(true)
    expect(shouldUseProxy('https://example.com/', options)).toBe(true)
    expect(shouldUseProxy('https://www.baidu.com', options)).toBe(false)
    expect(shouldUseProxy('https://www.deepseek.com/harness/', options)).toBe(false)
    expect(shouldUseProxy('https://www.zhihu.com/question/1', options)).toBe(false)
    expect(shouldUseProxy('https://python.org/docs', options)).toBe(true)
    expect(shouldUseProxy('http://127.0.0.1:8080/x', options)).toBe(false)
    expect(shouldUseProxy('http://192.168.1.2/x', options)).toBe(false)
    expect(shouldUseProxy('http://localhost:3000', options)).toBe(false)
  })

  it('honours proxyUrl empty and useProxy false', async () => {
    const { shouldUseProxy } = await import('../src/transport.ts')
    expect(shouldUseProxy('https://github.com/', { timeoutMs: 4000, maxResponseBytes: 100_000, maxRedirects: 3, maxBodyChars: 10_000 })).toBe(false)
    expect(shouldUseProxy('https://github.com/', { timeoutMs: 4000, maxResponseBytes: 100_000, maxRedirects: 3, maxBodyChars: 10_000, proxyUrl: 'http://127.0.0.1:6152', useProxy: false })).toBe(false)
  })
  it('keeps localhost direct even when a proxy is configured', async () => {
    const base = await withServer((req, res) => { res.writeHead(200); res.end('direct ok') })
    const registry = setup({ proxyUrl: 'http://127.0.0.1:1' })
    const result = await registry.fetch!.fetch({ url: base + '/' })
    expect(result.body.content).toBe('direct ok')
  })
})
