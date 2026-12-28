/** Text decoding and content-type rules for curl responses. */
export type ContentKind = 'html' | 'text'

const CHARSET_ALIASES: Record<string, string> = {
  'gb2312': 'gb18030',
  'gbk': 'gb18030',
  'gb18030': 'gb18030',
  'x-gbk': 'gb18030',
  'gb_2312-80': 'gb18030',
  'utf8': 'utf-8',
  'unicode-1-1-utf-8': 'utf-8',
  'ascii': 'utf-8',
  'us-ascii': 'utf-8',
  'latin1': 'windows-1252',
  'iso-8859-1': 'windows-1252',
  'iso8859-1': 'windows-1252',
  'big5-hkscs': 'big5',
  'shift-jis': 'shift_jis',
  'sjis': 'shift_jis',
  'windows-31j': 'shift_jis',
  'ks_c_5601-1987': 'euc-kr',
}

/** Lower-cased charset parameter of a Content-Type header. */
export function parseCharset(contentType: string | undefined): string | undefined {
  if (!contentType) return undefined
  const m = /(?:^|;)\s*charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType)
  return m?.[1]?.trim().toLowerCase()
}

/** Normalize common charset labels onto TextDecoder-supported names. */
export function normalizeCharset(label: string): string {
  const key = label.trim().replace(/^["']|["']$/g, '').toLowerCase()
  return CHARSET_ALIASES[key] ?? key
}

/** Lower-cased MIME type with parameters stripped. */
export function mimeOf(contentType: string | undefined): string {
  if (!contentType) return ''
  return (contentType.split(';')[0] ?? '').trim().toLowerCase()
}

/** First bytes decoded as Latin-1 for signature checks. */
function asciiPrefix(bytes: Uint8Array, limit: number): string {
  const end = Math.min(bytes.length, limit)
  let out = ''
  for (let i = 0; i < end; i++) out += String.fromCharCode(bytes[i] ?? 0)
  return out
}

/** Charset named by a BOM, when the response carries one. */
export function sniffBomCharset(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  return undefined
}

/** Charset declared in an HTML meta tag or XML declaration. */
export function sniffDeclaredCharset(bytes: Uint8Array): string | undefined {
  const head = asciiPrefix(bytes, 8192).toLowerCase()
  const meta = /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([a-z0-9._:-]+)/i.exec(head)
  if (meta?.[1]) return meta[1]
  const equiv = /<meta\b[^>]*\bcontent\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9._:-]+)/i.exec(head)
  if (equiv?.[1]) return equiv[1]
  const xml = /<\?xml\b[^>]*\bencoding\s*=\s*["']\s*([a-z0-9._:-]+)/i.exec(head)
  return xml?.[1]
}

/** Decode response bytes using BOM, header charset, or document meta. */
export function decodeBytes(bytes: Uint8Array, contentType: string | undefined): string {
  const label = sniffBomCharset(bytes) ?? parseCharset(contentType) ?? sniffDeclaredCharset(bytes) ?? 'utf-8'
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(normalizeCharset(label))
  } catch {
    decoder = new TextDecoder('utf-8')
  }
  return decoder.decode(bytes)
}

/** Heuristic binary detector for responses without a content type. */
export function looksBinary(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 2048)
  let suspicious = 0
  for (let i = 0; i < limit; i++) {
    const b = bytes[i] ?? 0
    if (b === 0) return true
    if (b < 0x09 || (b > 0x0d && b < 0x20) || b === 0x7f) suspicious++
  }
  return limit > 0 && suspicious / limit > 0.1
}

/** Classify a response as html, text, or unsupported binary. */
export function classifyContentKind(contentType: string | undefined, bytes: Uint8Array): ContentKind | undefined {
  const mime = mimeOf(contentType)
  if (mime) {
    if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html'
    if (mime.startsWith('text/')) return 'text'
    if (mime === 'application/json' || mime === 'application/xml' || mime.endsWith('+json') || mime.endsWith('+xml')) return 'text'
    return undefined
  }
  if (looksBinary(bytes)) return undefined
  const head = asciiPrefix(bytes, 512).trimStart().toLowerCase()
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head') || head.startsWith('<body') || head.startsWith('<div') || head.startsWith('<meta') || head.startsWith('<title')) return 'html'
  return 'text'
}
