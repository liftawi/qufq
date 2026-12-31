import type { IncomingMessage, ServerResponse } from 'node:http';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALL_QUALITY_TIERS = ['1080p', '720p', '480p', '360p'] as const;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function getEnv() {
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  const edgeFunctionUrl = (process.env.SUPABASE_EDGE_FUNCTION_URL || '').trim();
  let url = '';
  if (rawUrl && !rawUrl.includes('YOUR_PROJECT_REF')) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' && !isPrivateOrLoopbackHost(parsed.hostname)) url = parsed.origin;
    } catch {}
  }
  const validAnon = anonKey && !anonKey.includes('YOUR_SUPABASE_ANON_KEY') ? anonKey : '';
  return { url, anonKey: validAnon, edgeFunctionUrl, publicConfigured: Boolean(url && validAnon) };
}

function resolveEdgeBaseUrl(env: ReturnType<typeof getEnv>): string | null {
  if (!env.publicConfigured || !env.url) return null;
  const supabaseHost = new URL(env.url).hostname;
  const candidate = env.edgeFunctionUrl || `${env.url}/functions/v1/admin-api`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || isPrivateOrLoopbackHost(parsed.hostname)) return null;
    if (parsed.hostname !== supabaseHost || !parsed.pathname.startsWith('/functions/v1/')) return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function validateSignedStorageUrl(raw: unknown, env: ReturnType<typeof getEnv>): string | null {
  if (typeof raw !== 'string' || !env.url) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.origin !== new URL(env.url).origin) return null;
    if (!parsed.pathname.startsWith('/storage/v1/object/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function isSafeStoragePath(p: unknown): p is string {
  return typeof p === 'string' && Boolean(p.trim()) && !p.startsWith('/') && !p.includes('..') && !p.includes('\\');
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBodyText(req: IncomingMessage & { body?: unknown }): Promise<string> {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  try {
    if ((req.method || 'GET').toUpperCase() !== 'POST') {
      sendJson(res, 405, { error: 'الطريقة غير مدعومة.' });
      return;
    }

    const env = getEnv();
    const edgeBaseUrl = resolveEdgeBaseUrl(env);
    if (!edgeBaseUrl) {
      sendJson(res, 503, { error: 'إعدادات Supabase العامة غير مكتملة.' });
      return;
    }

    const authHeader = String(req.headers.authorization || '');
    if (!authHeader.startsWith('Bearer ')) {
      sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً.' });
      return;
    }

    let bodyObj: { bucket?: unknown; path?: unknown; courseId?: unknown; lessonId?: unknown } = {};
    try {
      const raw = await readBodyText(req);
      bodyObj = raw ? (JSON.parse(raw) as typeof bodyObj) : {};
    } catch {
      sendJson(res, 400, { error: 'بيانات الطلب غير صالحة.' });
      return;
    }

    const { bucket, path: storagePath, courseId, lessonId } = bodyObj;
    if ((bucket !== 'course-videos' && bucket !== 'reels') || !isSafeStoragePath(storagePath)) {
      sendJson(res, 400, { error: 'معاملات الفيديو غير صالحة.' });
      return;
    }
    if (courseId !== undefined && (typeof courseId !== 'string' || !UUID_RE.test(courseId))) {
      sendJson(res, 400, { error: 'معرف الدورة غير صالح.' });
      return;
    }
    if (lessonId !== undefined && (typeof lessonId !== 'string' || !UUID_RE.test(lessonId))) {
      sendJson(res, 400, { error: 'معرف الدرس غير صالح.' });
      return;
    }

    const upstream = await fetch(`${edgeBaseUrl}/storage/signed-read`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        apikey: env.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bucket, path: storagePath, courseId, lessonId }),
      signal: AbortSignal.timeout(12000),
    });

    const payload = (await upstream.json().catch(() => ({}))) as { signedUrl?: unknown; error?: string };
    if (!upstream.ok) {
      sendJson(res, upstream.status, { error: payload.error || 'غير مصرح بتشغيل الفيديو.' });
      return;
    }

    const validSignedUrl = validateSignedStorageUrl(payload.signedUrl, env);
    if (!validSignedUrl) {
      sendJson(res, 502, { error: 'رابط الفيديو المستلم غير موثوق.' });
      return;
    }

    sendJson(res, 200, {
      ticket: 'direct',
      streamUrl: validSignedUrl,
      liveUrlBase: '/api/video/live-unavailable',
      fallbackStreamUrl: validSignedUrl,
      qualities: ALL_QUALITY_TIERS,
      signedUrl: validSignedUrl,
    });
  } catch {
    sendJson(res, 503, { error: 'تعذر تجهيز بث الفيديو.' });
  }
}
