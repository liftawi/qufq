import type { IncomingMessage, ServerResponse } from 'http';
import {
  ALL_QUALITY_TIERS,
  UUID_RE,
  getSupabasePublicEnv,
  isSafeStoragePath,
  readBodyText,
  resolveValidatedEdgeBaseUrl,
  sendJson,
  validateSignedStorageUrl,
} from '../_shared';

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if ((req.method || 'GET').toUpperCase() !== 'POST') {
    sendJson(res, 405, { error: 'الطريقة غير مدعومة.' });
    return;
  }

  const env = getSupabasePublicEnv();
  const edgeBaseUrl = resolveValidatedEdgeBaseUrl(env);
  if (!edgeBaseUrl) {
    sendJson(res, 503, { error: 'إعدادات Supabase العامة غير مكتملة.' });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) {
    sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }

  let bodyObj: {
    bucket?: unknown;
    path?: unknown;
    courseId?: unknown;
    lessonId?: unknown;
  } = {};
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

  try {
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
