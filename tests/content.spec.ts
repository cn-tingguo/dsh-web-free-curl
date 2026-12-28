import { describe, expect, it } from 'vitest'
import { classifyContentKind, decodeBytes, looksBinary, normalizeCharset, parseCharset, sniffBomCharset, sniffDeclaredCharset } from '../src/content.ts'

describe('parseCharset', () => {
  it('extracts quoted and unquoted charset parameters', () => {
    expect(parseCharset('text/html; charset=GBK')).toBe('gbk')
    expect(parseCharset('text/html; charset="UTF-8"')).toBe('utf-8')
    expect(parseCharset(undefined)).toBeUndefined()
  })
})

describe('normalizeCharset', () => {
  it('maps common aliases onto decoder names', () => {
    expect(normalizeCharset('GB2312')).toBe('gb18030')
    expect(normalizeCharset('utf8')).toBe('utf-8')
  })
})

describe('decodeBytes', () => {
  it('decodes GBK bytes declared by header', () => {
    const bytes = Buffer.from([0xd6, 0xd0, 0xce, 0xc4])
    expect(decodeBytes(bytes, 'text/html; charset=gbk')).toBe('中文')
  })
  it('falls back to html meta charset when header omits it', () => {
    const html = '<html><head><meta charset="gbk"></head><body>' + Buffer.from([0xd6, 0xd0, 0xce, 0xc4]).toString('latin1') + '</body></html>'
    const bytes = Buffer.from(html, 'latin1')
    expect(decodeBytes(bytes, 'text/html')).toContain('中文')
  })
  it('handles UTF-8 BOM and invalid labels without throwing', () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69])
    expect(decodeBytes(bom, 'text/plain')).toBe('hi')
    expect(sniffBomCharset(bom)).toBe('utf-8')
    expect(decodeBytes(Buffer.from('ok'), 'text/plain; charset=bogus-999')).toBe('ok')
  })
  it('detects xml declaration encoding', () => {
    const bytes = Buffer.from('<?xml version="1.0" encoding="utf-8"?><rss></rss>', 'utf8')
    expect(sniffDeclaredCharset(bytes)).toBe('utf-8')
  })
})

describe('classifyContentKind', () => {
  it('classifies html, text, and json', () => {
    expect(classifyContentKind('text/html; charset=utf-8', Buffer.from(''))).toBe('html')
    expect(classifyContentKind('application/json', Buffer.from('{}'))).toBe('text')
    expect(classifyContentKind('text/plain', Buffer.from('hi'))).toBe('text')
  })
  it('rejects binary media types and NUL-content bodies', () => {
    expect(classifyContentKind('image/png', Buffer.from([1, 2]))).toBeUndefined()
    expect(classifyContentKind(undefined, Buffer.from([0, 1, 2, 3]))).toBeUndefined()
  })
  it('sniffs html without content type', () => {
    expect(classifyContentKind(undefined, Buffer.from('  <!DOCTYPE html><html>...'))).toBe('html')
  })
  it('looksBinary follows the zero-byte and control-byte ratio', () => {
    expect(looksBinary(Buffer.from([0x00, 0x41]))).toBe(true)
    expect(looksBinary(Buffer.from('plain text'))).toBe(false)
  })
})
