import { describe, expect, it } from 'vitest'
import { parseBingResults, unwrapBingUrl } from '../src/index.ts'

describe('dsh-web-free-curl parsers', () => {
  it('decodes bing a1 base64 redirect urls', () => {
    const u = 'a1' + Buffer.from('https://github.com/deepseek-ai/deepseek-harness', 'utf8').toString('base64')
    expect(unwrapBingUrl('https://www.bing.com/ck/a?u=' + u)).toBe('https://github.com/deepseek-ai/deepseek-harness')
  })
  it('parses b_algo blocks into clean sources and decodes entities', () => {
    const html = `<ol><li class="b_algo"><h2><a href="https://example.com/a">Title &amp; More</a></h2><div class="b_caption"><p>Some <b>snippet</b> here.</p></div></li><li class="b_algo"><h2><a href="https://example.com/a">Dup</a></h2></li></ol>`
    expect(parseBingResults(html, 5)).toEqual([{ url: 'https://example.com/a', title: 'Title & More', snippet: 'Some snippet here.' }])
  })
})
