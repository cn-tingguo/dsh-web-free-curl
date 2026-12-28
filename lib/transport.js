/** Curl runner with cancellation, timeout budget, and size caps. */
import { spawn } from 'node:child_process';
import { WebProviderError } from "./errors.js";
const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const META_MARKER = '__DSH_WEB_CURL_META__';
const KILL_GRACE_MS = 200;
const CAP_KILL_DELAY_MS = 600;
const MAX_STDERR_BYTES = 64 * 1024;
/** Exit codes that map to a specific transport failure. */
const EXIT_CODES = {
    5: ['WEB_FETCH_DNS_FAILED', 'could not resolve the proxy host name'],
    6: ['WEB_FETCH_DNS_FAILED', 'could not resolve the host name'],
    7: ['WEB_FETCH_CONNECTION_REFUSED', 'could not connect to the server'],
    18: ['WEB_FETCH_CONNECTION_INTERRUPTED', 'connection closed before the transfer finished'],
    28: ['WEB_FETCH_TIMEOUT', 'request timed out'],
    35: ['WEB_FETCH_CERTIFICATE_INVALID', 'TLS handshake failed'],
    47: ['WEB_REDIRECT_BLOCKED', 'too many redirects'],
    51: ['WEB_FETCH_CERTIFICATE_INVALID', 'TLS certificate verification failed'],
    52: ['WEB_FETCH_NETWORK_ERROR', 'server returned an empty reply'],
    56: ['WEB_FETCH_CONNECTION_INTERRUPTED', 'connection reset while receiving data'],
    60: ['WEB_FETCH_CERTIFICATE_INVALID', 'TLS certificate is not trusted'],
    63: ['WEB_FETCH_TOO_LARGE', 'response exceeds the maximum size'],
    97: ['WEB_FETCH_NETWORK_ERROR', 'proxy connection failed'],
};
/** Map curl stderr text onto a stable failure when no exit code matched. */
function classifyStderr(exitCode, stderr) {
    const known = EXIT_CODES[exitCode];
    if (known)
        return known;
    const lower = stderr.toLowerCase();
    if (lower.includes('certificate') || lower.includes('ssl'))
        return ['WEB_FETCH_CERTIFICATE_INVALID', 'TLS certificate verification failed'];
    if (lower.includes('resolve host') || lower.includes('could not resolve'))
        return ['WEB_FETCH_DNS_FAILED', 'could not resolve the host name'];
    if (lower.includes('timed out') || lower.includes('timeout'))
        return ['WEB_FETCH_TIMEOUT', 'request timed out'];
    if (lower.includes('connection refused'))
        return ['WEB_FETCH_CONNECTION_REFUSED', 'connection refused'];
    return undefined;
}
/** Parse the curl write-out JSON emitted to stderr. */
export function parseCurlMeta(stderr, fallbackUrl) {
    const idx = stderr.lastIndexOf(META_MARKER);
    if (idx < 0)
        return undefined;
    const jsonStart = stderr.indexOf('{', idx);
    const lineEnd = stderr.indexOf('\n', idx);
    const jsonText = lineEnd > jsonStart ? stderr.slice(jsonStart, lineEnd) : stderr.slice(jsonStart);
    try {
        const raw = JSON.parse(jsonText);
        const num = (key, fallback = 0) => {
            const v = raw[key];
            return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
        };
        const str = (key) => {
            const v = raw[key];
            return typeof v === 'string' && v.length > 0 ? v : undefined;
        };
        return {
            httpCode: num('http_code'),
            contentType: str('content_type'),
            effectiveUrl: str('url_effective') ?? fallbackUrl,
            sizeDownload: num('size_download'),
            numRedirects: num('num_redirects'),
            exitcode: num('exitcode'),
            errormsg: str('errormsg'),
        };
    }
    catch {
        return undefined;
    }
}
/** Build the curl argv for one GET request. */
export function buildCurlArgs(url, options) {
    const seconds = Math.max(0.1, options.timeoutMs / 1000).toFixed(3);
    const connectSeconds = Math.min(8, Math.max(0.1, options.timeoutMs / 1000)).toFixed(3);
    const args = [
        '-sS', '-L', '--compressed',
        '--proto', '=http,https', '--proto-redir', '=http,https',
        '--max-time', seconds, '--connect-timeout', connectSeconds,
        '--max-redirs', String(options.maxRedirects),
        '--max-filesize', String(options.maxResponseBytes),
        '-A', options.userAgent ?? DEFAULT_USER_AGENT,
        '-H', 'Accept-Language: zh-CN,zh;q=0.9,en;q=0.8',
        '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,application/json;q=0.7,*/*;q=0.5',
    ];
    if (options.proxyUrl)
        args.push('-x', options.proxyUrl);
    args.push('-w', '%{stderr}' + META_MARKER + ' %{json}\n', '--', url);
    return args;
}
/** Run one curl request, rejecting with a coded provider error. */
export function runCurl(url, options, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new WebProviderError('WEB_ABORTED', 'request aborted'));
            return;
        }
        if (options.timeoutMs <= 0) {
            reject(new WebProviderError('WEB_FETCH_TIMEOUT', 'request budget exhausted'));
            return;
        }
        const child = spawn('curl', buildCurlArgs(url, options), { stdio: ['ignore', 'pipe', 'pipe'] });
        const chunks = [];
        let received = 0;
        let sizeTruncated = false;
        let stderr = '';
        let settled = false;
        let gracefulKill;
        let hardKill;
        const terminate = () => {
            if (child.exitCode !== null || child.killed)
                return;
            child.kill('SIGTERM');
            hardKill ??= setTimeout(() => {
                if (child.exitCode === null)
                    child.kill('SIGKILL');
            }, KILL_GRACE_MS);
            hardKill.unref?.();
        };
        const cleanup = () => {
            signal?.removeEventListener('abort', onAbort);
            clearTimeout(deadlineTimer);
            if (gracefulKill)
                clearTimeout(gracefulKill);
            if (hardKill)
                clearTimeout(hardKill);
        };
        const settle = (fn) => {
            if (settled)
                return;
            settled = true;
            cleanup();
            fn();
        };
        const fail = (error) => settle(() => { terminate(); reject(error); });
        const onAbort = () => fail(new WebProviderError('WEB_ABORTED', 'request aborted'));
        // A process-level timer backstops curl --max-time in case curl stalls.
        const deadlineTimer = setTimeout(() => {
            fail(new WebProviderError('WEB_FETCH_TIMEOUT', 'request exceeded ' + options.timeoutMs + 'ms'));
        }, options.timeoutMs + KILL_GRACE_MS);
        deadlineTimer.unref?.();
        signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout.on('data', (chunk) => {
            if (sizeTruncated)
                return;
            const room = options.maxResponseBytes - received;
            if (chunk.length >= room) {
                if (room > 0) {
                    chunks.push(chunk.subarray(0, room));
                    received += room;
                }
                sizeTruncated = true;
                // Closing stdout makes curl exit with code 23 and still emit -w metadata.
                child.stdout.destroy();
                gracefulKill = setTimeout(() => {
                    if (child.exitCode === null)
                        terminate();
                }, CAP_KILL_DELAY_MS);
                gracefulKill.unref?.();
                return;
            }
            chunks.push(chunk);
            received += chunk.length;
        });
        child.stderr.on('data', (chunk) => {
            if (stderr.length < MAX_STDERR_BYTES)
                stderr += chunk.toString('utf8');
        });
        child.on('error', (error) => {
            const detail = error.code === 'ENOENT' ? 'curl binary was not found on PATH' : error.message;
            settle(() => reject(new WebProviderError('WEB_PROVIDER_ERROR', detail, { cause: error })));
        });
        child.on('close', (exitCode) => {
            settle(() => {
                const meta = parseCurlMeta(stderr, url);
                if (sizeTruncated) {
                    const partialMeta = meta ?? {
                        httpCode: 0,
                        effectiveUrl: url,
                        sizeDownload: received,
                        numRedirects: 0,
                        exitcode: exitCode ?? 0,
                    };
                    resolve({ meta: partialMeta, body: Buffer.concat(chunks, received), sizeTruncated: true, usedProxy: Boolean(options.proxyUrl) });
                    return;
                }
                if (!meta) {
                    const classified = classifyStderr(exitCode ?? 0, stderr);
                    const detail = classified?.[1] ?? (stderr.trim().split('\n').pop() || 'curl exited with code ' + String(exitCode));
                    reject(new WebProviderError(classified?.[0] ?? 'WEB_PROVIDER_ERROR', detail));
                    return;
                }
                const exit = exitCode ?? meta.exitcode;
                if (exit === 63) {
                    resolve({ meta, body: Buffer.concat(chunks, received), sizeTruncated: true, usedProxy: Boolean(options.proxyUrl) });
                    return;
                }
                if (exit !== 0) {
                    const classified = classifyStderr(exit, stderr);
                    const fallback = meta.errormsg ?? 'curl exited with code ' + String(exit);
                    reject(new WebProviderError(classified?.[0] ?? 'WEB_PROVIDER_ERROR', classified?.[1] ?? fallback));
                    return;
                }
                if (meta.httpCode === 0) {
                    reject(new WebProviderError('WEB_FETCH_NETWORK_ERROR', meta.errormsg ?? 'no HTTP response received'));
                    return;
                }
                resolve({ meta, body: Buffer.concat(chunks, received), sizeTruncated: false, usedProxy: Boolean(options.proxyUrl) });
            });
        });
    });
}
/** Reject non-http(s) URLs and credentials before network work. */
export function validateUrl(url) {
    if (url.length > 2048)
        throw new WebProviderError('WEB_INVALID_URL', 'URL exceeds 2048 characters');
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch (error) {
        throw new WebProviderError('WEB_INVALID_URL', 'invalid URL: ' + url, { cause: error });
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new WebProviderError('WEB_INVALID_URL', 'unsupported URL scheme "' + parsed.protocol + '" (only http and https are allowed)');
    }
    if (parsed.username.length > 0 || parsed.password.length > 0) {
        throw new WebProviderError('WEB_BLOCKED_URL', 'credentials in URLs are not allowed');
    }
    return parsed;
}
/** Hosts that should never be sent through an outbound proxy. */
export function isDirectHost(hostname) {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local'))
        return true;
    if (host === '::1' || host === '0:0:0:0:0:0:0:1')
        return true;
    if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host))
        return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host))
        return true;
    if (/^169\.254\./.test(host))
        return true;
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host))
        return true;
    if (/^fc[0-9a-f]{2}:/i.test(host) || /^fd[0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host))
        return true;
    return false;
}
/** Common mainland Chinese domains that work better without a proxy. */
export function isChineseDomain(hostname) {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    if (host.endsWith('.cn') || host.endsWith('.中国'))
        return true;
    if (host === '中国' || host === 'xn--fiqs8s')
        return true;
    const brands = [
        'baidu.com', 'qq.com', 'weibo.com', 'taobao.com', 'tmall.com', 'jd.com',
        'bilibili.com', 'zhihu.com', 'douban.com', 'csdn.net', 'cnblogs.com', 'gitee.com',
        '163.com', '126.com', 'sina.com', 'sohu.com', 'aliyun.com', 'tencent.com',
        'toutiao.com', 'douyin.com', 'xiaohongshu.com', 'meituan.com', 'dianping.com',
        'pinduoduo.com', 'bytedance.com', 'deepseek.com', 'youku.com', 'iqiyi.com',
        'kuaishou.com', 'alipay.com', 'dingtalk.com', 'jianshu.com', 'oschina.net',
        'segmentfault.com', 'runoob.com', 'sina.com.cn',
    ];
    return brands.some((brand) => host === brand || host.endsWith('.' + brand));
}
/** Whether a request should use the configured local proxy. */
export function shouldUseProxy(url, options) {
    const proxy = options.proxyUrl?.trim();
    if (!proxy || options.useProxy === false)
        return false;
    let host;
    try {
        host = new URL(url).hostname;
    }
    catch {
        return false;
    }
    return !isDirectHost(host) && !isChineseDomain(host);
}
/** Fetch foreign hosts via proxy first, then direct fallback. */
export async function fetchWithFallback(url, options, signal) {
    validateUrl(url);
    const deadline = Date.now() + options.timeoutMs;
    const remaining = () => deadline - Date.now();
    const timeoutOptions = (proxyUrl) => {
        const { proxyUrl: _defaultProxy, ...rest } = options;
        return {
            ...rest,
            timeoutMs: Math.max(1, remaining()),
            ...(proxyUrl ? { proxyUrl } : {}),
        };
    };
    const proxy = options.proxyUrl?.trim() || undefined;
    if (proxy && shouldUseProxy(url, options)) {
        let proxyError;
        try {
            return await runCurl(url, timeoutOptions(proxy), signal);
        }
        catch (error) {
            proxyError = error;
            if (signal?.aborted)
                throw error;
        }
        if (remaining() < 250)
            throw proxyError;
        try {
            return await runCurl(url, timeoutOptions(undefined), signal);
        }
        catch (directError) {
            if (signal?.aborted)
                throw directError;
            const a = proxyError instanceof WebProviderError ? proxyError : undefined;
            const b = directError instanceof WebProviderError ? directError : undefined;
            const primary = b && b.code !== 'WEB_FETCH_TIMEOUT' ? b : a ?? b;
            const detail = primary ? primary.detail + ' (proxy: ' + (a?.detail ?? 'n/a') + '; direct: ' + (b?.detail ?? 'n/a') + ')' : String(directError);
            throw new WebProviderError(primary?.code ?? 'WEB_PROVIDER_ERROR', detail, { cause: directError });
        }
    }
    return runCurl(url, timeoutOptions(undefined), signal);
}
