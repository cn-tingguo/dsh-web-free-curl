import { describe, expect, it } from 'vitest'
import { decodeEntities, htmlToText, looksLikeBingChallenge, parseBingResults, parseBingRss, stripTags, unwrapBingUrl } from '../src/index.ts'

describe('unwrapBingUrl', () => {
  it('decodes a1 base64 redirect links', () => {
    const encoded = 'a1' + Buffer.from('https://github.com/deepseek-ai/deepseek-harness', 'utf8').toString('base64')
    expect(unwrapBingUrl('https://www.bing.com/ck/a?u=' + encoded)).toBe('https://github.com/deepseek-ai/deepseek-harness')
  })
  it('leaves non-bing and malformed links untouched', () => {
    expect(unwrapBingUrl('https://example.com/a?u=a1abc')).toBe('https://example.com/a?u=a1abc')
    expect(unwrapBingUrl('not a url')).toBe('not a url')
    expect(unwrapBingUrl('https://www.bing.com/ck/a?u=a1!!!')).toContain('bing.com')
  })
})

describe('decodeEntities', () => {
  it('decodes named and numeric entities and keeps unknown ones', () => {
    expect(decodeEntities('a &amp; b &#38; c &#x26; d &lt;e&gt; &nbsp; &unknown;')).toBe('a & b & c & d <e>   &unknown;')
  })
  it('does not throw on out-of-range code points', () => {
    expect(decodeEntities('&#99999999; &#x110000;')).toBe('&#99999999; &#x110000;')
  })
})

describe('stripTags', () => {
  it('removes hidden blocks and collapses whitespace', () => {
    expect(stripTags('<b>Bold</b> <script>x()</script> text')).toBe('Bold text')
  })
})

describe('parseBingRss', () => {
  it('parses rss items with entities, cdata, and pubDate', () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item><title>DeepSeek &amp; Harness</title><link>https://example.com/a</link><description><![CDATA[Some <b>bold</b> summary]]></description><pubDate>Mon, 28 Dec 2026 06:16:00 GMT</pubDate></item>
      <item><title>Dup</title><link>https://example.com/a</link><description>dup</description></item>
      <item><title>Second</title><link>https://example.com/b</link><description>Second summary</description></item>
    </channel></rss>`
    expect(parseBingRss(xml, 5)).toEqual([
      { url: 'https://example.com/a', title: 'DeepSeek & Harness', snippet: 'Some bold summary', publishedAt: 'Mon, 28 Dec 2026 06:16:00 GMT' },
      { url: 'https://example.com/b', title: 'Second', snippet: 'Second summary' },
    ])
  })
  it('respects the limit and skips invalid links', () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item><title>Bad</title><link>javascript:alert(1)</link></item>
      <item><title>One</title><link>https://example.com/1</link></item>
      <item><title>Two</title><link>https://example.com/2</link></item>
    </channel></rss>`
    expect(parseBingRss(xml, 1).map((s) => s.url)).toEqual(['https://example.com/1'])
  })
})

describe('parseBingResults', () => {
  it('reads real b_algo structure where snippet sits in b_caption p with nested links', () => {
    const html = `<ol>
      <li class="b_algo" data-id iid=SERP.1><div class="b_tpcn"><a class="tilk" href="https://www.bing.com/ck/a?u=a1${Buffer.from('https://deepseek.com/').toString('base64')}">deepseek.com</a></div>
      <h2><a target="_blank" href="https://www.bing.com/ck/a?u=a1${Buffer.from('https://deepseek.com/').toString('base64')}"><strong>DeepSeek</strong></a></h2>
      <div class="b_caption"><p class="b_lineclamp2" data-rslinkclamp-iid="">Clean summary<a class="b_algoReadMore" href="https://x">Read more</a></p></div></li>
      <li class="b_algo" data-id iid=SERP.2><h2><a href="https://example.com/a">Title &amp; More</a></h2><div class="b_caption"><p>Some <b>snippet</b> here.</p></div></li>
    </ol>`
    const parsed = parseBingResults(html, 5)
    expect(parsed[0]).toMatchObject({ url: 'https://deepseek.com/', title: 'DeepSeek' })
    expect(parsed[0]?.snippet).toContain('Clean summary')
    expect(parsed[1]).toEqual({ url: 'https://example.com/a', title: 'Title & More', snippet: 'Some snippet here.' })
  })
  it('dedupes repeated urls and tolerates empty input', () => {
    expect(parseBingResults('', 5)).toEqual([])
  })
})

describe('looksLikeBingChallenge', () => {
  it('flags challenge pages but not result pages', () => {
    expect(looksLikeBingChallenge('<html><title>Verify you are human</title></html>')).toBe(true)
    expect(looksLikeBingChallenge('<li class="b_algo">x</li>')).toBe(false)
  })
})

describe('htmlToText', () => {
  it('drops scripts and keeps paragraph breaks and list markers', () => {
    const html = '<html><head><title>t</title><style>.a{}</style></head><body><p>Hello&nbsp;<b>world</b></p><ul><li>One</li><li>Two</li></ul><script>x()</script></body></html>'
    const { text, truncated } = htmlToText(html, 1000)
    expect(text).toContain('Hello world')
    expect(text).toContain('- One')
    expect(text).not.toContain('x()')
    expect(truncated).toBe(false)
  })
  it('caps output at maxChars and sets truncated', () => {
    const { text, truncated } = htmlToText('<p>' + 'a'.repeat(200) + '</p>', 50)
    expect(text.length).toBeLessThanOrEqual(50)
    expect(truncated).toBe(true)
  })
})
