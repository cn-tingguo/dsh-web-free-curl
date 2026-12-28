const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™', times: '×', bull: '•' };
/** Decode numeric and common named HTML entities without throwing. */
export function decodeEntities(text) {
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, ent) => {
        if (ent.startsWith('#x') || ent.startsWith('#X')) {
            const cp = parseInt(ent.slice(2), 16);
            return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
        }
        if (ent.startsWith('#')) {
            const cp = parseInt(ent.slice(1), 10);
            return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
        }
        return NAMED_ENTITIES[ent.toLowerCase()] ?? match;
    });
}
/** Decode Bing a1 base64 redirect links to the underlying target URL. */
export function unwrapBingUrl(url) {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        return url;
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'bing.com' && !host.endsWith('.bing.com'))
        return url;
    const wrapped = parsed.searchParams.get('u') ?? '';
    if (!wrapped.startsWith('a1'))
        return url;
    const encoded = wrapped.slice(2).replace(/-/g, '+').replace(/_/g, '/');
    const padded = encoded + '='.repeat((4 - (encoded.length % 4)) % 4);
    try {
        const decoded = Buffer.from(padded, 'base64').toString('utf8');
        return /^https?:\/\//i.test(decoded) ? decoded : url;
    }
    catch {
        return url;
    }
}
/** Strip markup, decode entities, and collapse whitespace. */
export function stripTags(fragment) {
    const withoutHidden = fragment.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    const withoutTags = withoutHidden.replace(/<[^>]+>/g, ' ');
    return decodeEntities(withoutTags).replace(/\s+/g, ' ').trim();
}
/** Extract text from an XML/CDATA field. */
function xmlText(raw) {
    const cdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    return decodeEntities(cdata.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
/** Extract one XML tag value by name. */
function pickTag(block, tag) {
    const m = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'i').exec(block);
    return m?.[1] ? xmlText(m[1]) : '';
}
/** Parse Bing RSS items into search sources. */
export function parseBingRss(xml, limit) {
    const out = [];
    const seen = new Set();
    const items = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) ?? [];
    for (const item of items) {
        const rawLink = pickTag(item, 'link');
        if (!rawLink)
            continue;
        const url = unwrapBingUrl(rawLink);
        if (!/^https?:\/\//i.test(url) || seen.has(url))
            continue;
        const title = pickTag(item, 'title');
        const snippet = pickTag(item, 'description');
        const publishedAt = pickTag(item, 'pubDate');
        if (!title && !snippet)
            continue;
        seen.add(url);
        out.push({ url, ...(title ? { title } : {}), ...(snippet ? { snippet } : {}), ...(publishedAt ? { publishedAt } : {}) });
        if (out.length >= limit)
            break;
    }
    return out;
}
/** Split HTML into b_algo result chunks, tolerating nested list markup. */
function splitResultBlocks(html) {
    const starts = [];
    const re = /<li\b[^>]*class\s*=\s*"[^"]*\bb_algo\b[^"]*"[^>]*>/gi;
    let m;
    while ((m = re.exec(html)) !== null)
        starts.push(m.index);
    if (starts.length === 0) {
        const single = /<li\b[^>]*class\s*=\s*'[^']*\bb_algo\b[^']*'[^>]*>/gi;
        while ((m = single.exec(html)) !== null)
            starts.push(m.index);
    }
    const blocks = [];
    for (let i = 0; i < starts.length; i++) {
        const start = starts[i] ?? 0;
        const end = i + 1 < starts.length ? starts[i + 1] ?? html.length : html.length;
        blocks.push(html.slice(start, end));
    }
    return blocks;
}
/** Parse Bing HTML result blocks into sources. */
export function parseBingResults(html, limit) {
    const out = [];
    const seen = new Set();
    for (const block of splitResultBlocks(html)) {
        const h2 = /<h2[^>]*>[\s\S]*?<a\b[^>]*\bhref\s*=\s*(["\'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a>/i.exec(block);
        if (!h2)
            continue;
        const rawHref = decodeEntities(h2[2] ?? '');
        const url = unwrapBingUrl(rawHref);
        if (!/^https?:\/\//i.test(url) || seen.has(url))
            continue;
        if (/^https?:\/\/(www\.)?bing\.com\/ck\//i.test(url))
            continue;
        const title = stripTags(h2[3] ?? '');
        if (!title)
            continue;
        const caption = /<(p|div)\b[^>]*class\s*=\s*["'][^"']*\b(b_caption|b_snippet|b_lineclamp\w*|b_snippetExpansion)\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i.exec(block);
        let snippet = caption?.[3] ? stripTags(caption[3]) : '';
        if (!snippet) {
            const p = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(block);
            snippet = p?.[1] ? stripTags(p[1]) : '';
        }
        if (!snippet) {
            const capt = /<div\b[^>]*class\s*=\s*["'][^"']*\bb_caption\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(block);
            snippet = capt?.[1] ? stripTags(capt[1]) : '';
        }
        seen.add(url);
        out.push({ url, title, ...(snippet ? { snippet } : {}) });
        if (out.length >= limit)
            break;
    }
    return out;
}
/** Heuristic detector for a Bing challenge or consent page. */
export function looksLikeBingChallenge(html) {
    if (/b_algo|<item[\s>]/i.test(html))
        return false;
    return /captcha|verify you are human|challenge-form|想要确认你是|我们只是想要确认|unusual traffic/i.test(html);
}
/** Convert HTML into readable plain text while keeping block breaks. */
export function htmlToText(raw, maxChars) {
    let cleaned = raw;
    cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, ' ');
    cleaned = cleaned.replace(/<(script|style|noscript|template|svg|iframe|canvas|object)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    cleaned = cleaned.replace(/<(head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    cleaned = cleaned.replace(/<(?:br|hr)\s*\/?>/gi, '\n');
    cleaned = cleaned.replace(/<\/(?:p|div|section|article|main|header|footer|aside|nav|h[1-6]|li|tr|blockquote|pre|table|ul|ol|dl|dt|dd|figure|figcaption|caption|summary|details)>\s*/gi, '\n');
    cleaned = cleaned.replace(/<li\b[^>]*>/gi, '\n- ');
    cleaned = cleaned.replace(/<(?:p|div|section|article|main|header|footer|aside|nav|h[1-6]|tr|blockquote|pre|table|ul|ol|dl|dt|dd|figure|figcaption|caption|summary|details)\b[^>]*>/gi, '\n');
    cleaned = cleaned.replace(/<td\b[^>]*>/gi, ' | ');
    cleaned = cleaned.replace(/<[^>]*>/g, '');
    let text = decodeEntities(cleaned)
        .replace(/[\u00a0\u200b\u200c\u200d\ufeff]/g, ' ')
        .replace(/[ \t\r\f\v]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    const truncated = text.length > maxChars;
    if (truncated)
        text = text.slice(0, maxChars).trimEnd();
    return { text, truncated };
}
