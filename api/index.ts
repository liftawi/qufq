import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALL_QUALITY_TIERS = ['1080p', '720p', '480p', '360p'] as const;
const READINESS_TIMEOUT_MS = 10000;
const HEALTHY_CACHE_TTL_MS = 60 * 1000;

interface PublicSupabaseEnv {
  url: string;
  anonKey: string;
  edgeFunctionUrl: string;
  publicConfigured: boolean;
}

let lastHealthyEdgeCheck: { ready: boolean; baseUrl: string | null; expiresAt: number } | null = null;
let lastHealthySchemaCheck: {
  schemaReady: boolean;
  part1Ok: boolean;
  part2Ok: boolean;
  part3Ok: boolean;
  expiresAt: number;
} | null = null;

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function getSupabasePublicEnv(): PublicSupabaseEnv {
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
  const edgeFunctionUrl = (process.env.SUPABASE_EDGE_FUNCTION_URL || '').trim();

  const normalizedOrigin = (() => {
    if (!rawUrl || rawUrl.includes('YOUR_PROJECT_REF')) return '';
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || isPrivateOrLoopbackHost(parsed.hostname)) return '';
      return parsed.origin;
    } catch {
      return '';
    }
  })();

  const hasValidAnon = Boolean(anonKey && !anonKey.includes('YOUR_SUPABASE_ANON_KEY'));

  return {
    url: normalizedOrigin,
    anonKey: hasValidAnon ? anonKey : '',
    edgeFunctionUrl,
    publicConfigured: Boolean(normalizedOrigin && hasValidAnon),
  };
}

function resolveValidatedEdgeBaseUrl(env: PublicSupabaseEnv): string | null {
  if (!env.publicConfigured || !env.url) return null;
  const supabaseHost = new URL(env.url).hostname;
  const candidate = env.edgeFunctionUrl || `${env.url}/functions/v1/admin-api`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return null;
    if (parsed.hostname !== supabaseHost) return null;
    if (!parsed.pathname.startsWith('/functions/v1/')) return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function validateSignedStorageUrl(raw: unknown, env: PublicSupabaseEnv): string | null {
  if (typeof raw !== 'string' || !env.url) return null;
  try {
    const parsed = new URL(raw);
    const supabaseOrigin = new URL(env.url).origin;
    if (parsed.protocol !== 'https:' || parsed.origin !== supabaseOrigin) return null;
    if (!parsed.pathname.startsWith('/storage/v1/object/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function isSafeStoragePath(p: unknown): p is string {
  return typeof p === 'string' && Boolean(p.trim()) && !p.startsWith('/') && !p.includes('..') && !p.includes('\\');
}

async function fetchWithRetry(url: string, init: RequestInit, retries = 1): Promise<globalThis.Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(READINESS_TIMEOUT_MS) });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function checkEdgeFunctionReady(env: PublicSupabaseEnv): Promise<{ ready: boolean; baseUrl: string | null }> {
  const baseUrl = resolveValidatedEdgeBaseUrl(env);
  if (!baseUrl) return { ready: false, baseUrl: null };
  const now = Date.now();
  if (lastHealthyEdgeCheck && lastHealthyEdgeCheck.baseUrl === baseUrl && lastHealthyEdgeCheck.expiresAt > now) {
    return { ready: lastHealthyEdgeCheck.ready, baseUrl: lastHealthyEdgeCheck.baseUrl };
  }
  try {
    const headers: Record<string, string> = {
      apikey: env.anonKey,
    };
    if (env.anonKey.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${env.anonKey}`;
    }
    const res = await fetchWithRetry(`${baseUrl}/health`, { method: 'GET', headers });
    if (!res.ok) return { ready: false, baseUrl };
    const data = (await res.json()) as { ok?: boolean; edgeReady?: boolean; hasServiceRole?: boolean };
    const ready = Boolean(data?.ok && (data?.edgeReady || data?.hasServiceRole));
    if (ready) {
      lastHealthyEdgeCheck = { ready, baseUrl, expiresAt: now + HEALTHY_CACHE_TTL_MS };
    }
    return { ready, baseUrl };
  } catch {
    return { ready: false, baseUrl };
  }
}

async function checkSchemaReady(env: PublicSupabaseEnv): Promise<{
  schemaReady: boolean;
  part1Ok: boolean;
  part2Ok: boolean;
  part3Ok: boolean;
}> {
  if (!env.publicConfigured || !env.url) {
    return { schemaReady: false, part1Ok: false, part2Ok: false, part3Ok: false };
  }
  const now = Date.now();
  if (lastHealthySchemaCheck && lastHealthySchemaCheck.expiresAt > now) {
    return {
      schemaReady: lastHealthySchemaCheck.schemaReady,
      part1Ok: lastHealthySchemaCheck.part1Ok,
      part2Ok: lastHealthySchemaCheck.part2Ok,
      part3Ok: lastHealthySchemaCheck.part3Ok,
    };
  }
  try {
    const [tblRes, rpcRes, bucketRes] = await Promise.all([
      fetchWithRetry(`${env.url}/rest/v1/profiles?select=id&limit=1`, {
        method: 'GET',
        headers: { apikey: env.anonKey },
      }),
      fetchWithRetry(`${env.url}/rest/v1/rpc/get_course_lesson_counts`, {
        method: 'POST',
        headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      fetchWithRetry(`${env.url}/storage/v1/object/public/course-images/.ping`, {
        method: 'GET',
      }),
    ]);

    const [tblText, rpcText, bucketText] = await Promise.all([tblRes.text(), rpcRes.text(), bucketRes.text()]);
    const part1Ok = tblRes.status !== 404 && !tblText.includes('PGRST205');
    const part2Ok = rpcRes.status !== 404 && !rpcText.includes('PGRST202');
    const part3Ok = !bucketText.includes('Bucket not found') && !bucketText.includes('NoSuchBucket');
    const result = {
      schemaReady: part1Ok && part2Ok && part3Ok,
      part1Ok,
      part2Ok,
      part3Ok,
    };
    if (result.schemaReady) {
      lastHealthySchemaCheck = { ...result, expiresAt: now + HEALTHY_CACHE_TTL_MS };
    }
    return result;
  } catch {
    return { schemaReady: false, part1Ok: false, part2Ok: false, part3Ok: false };
  }
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', async (_req: Request, res: Response) => {
  const env = getSupabasePublicEnv();
  const [edgeCheck, schemaCheck] = env.publicConfigured
    ? await Promise.all([checkEdgeFunctionReady(env), checkSchemaReady(env)])
    : [{ ready: false, baseUrl: null }, { schemaReady: false, part1Ok: false, part2Ok: false, part3Ok: false }];
  res.json({
    ok: true,
    publicConfigured: env.publicConfigured,
    backendReady: edgeCheck.ready,
    schemaReady: schemaCheck.schemaReady,
    part1Ok: schemaCheck.part1Ok,
    part2Ok: schemaCheck.part2Ok,
    part3Ok: schemaCheck.part3Ok,
    backendMode: edgeCheck.ready ? 'edge-function' : 'none',
    supabaseConfigured: env.publicConfigured && edgeCheck.ready && schemaCheck.schemaReady,
  });
});

app.get('/api/config', async (_req: Request, res: Response) => {
  const env = getSupabasePublicEnv();
  const [edgeCheck, schemaCheck] = env.publicConfigured
    ? await Promise.all([checkEdgeFunctionReady(env), checkSchemaReady(env)])
    : [{ ready: false, baseUrl: null }, { schemaReady: false, part1Ok: false, part2Ok: false, part3Ok: false }];
  res.json({
    configured: env.publicConfigured && edgeCheck.ready && schemaCheck.schemaReady,
    publicConfigured: env.publicConfigured,
    backendReady: edgeCheck.ready,
    schemaReady: schemaCheck.schemaReady,
    part1Ok: schemaCheck.part1Ok,
    part2Ok: schemaCheck.part2Ok,
    part3Ok: schemaCheck.part3Ok,
    backendMode: edgeCheck.ready ? 'edge-function' : 'none',
    edgeBackendReady: edgeCheck.ready,
    edgeFunctionUrl: edgeCheck.baseUrl || '',
    url: env.url,
    anonKey: env.anonKey,
  });
});

app.get('/api/setup/schema', (req: Request, res: Response) => {
  const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    res.status(404).send('-- schema.sql not found');
    return;
  }
  const fullSql = fs.readFileSync(schemaPath, 'utf8');
  const part = String(req.query.part || '').trim();
  if (part === '1' || part === '2' || part === '3' || part === '4') {
    const stripComments = (s: string) =>
      s
        .split('\n')
        .map((line) => line.replace(/^\s*--.*$/, '').trimEnd())
        .filter((line, i, arr) => line !== '' || (i > 0 && arr[i - 1] !== ''))
        .join('\n')
        .trim() + '\n';

    const idx3 = fullSql.indexOf('-- 3. حماية الصلاحيات');
    const idx5 = fullSql.indexOf('-- 5. تفعيل Row Level Security');
    const idx6 = fullSql.indexOf('-- 6. حاويات التخزين');
    if (idx3 > 0 && idx5 > idx3 && idx6 > idx5) {
      const rawChunk =
        part === '1'
          ? stripComments(fullSql.slice(0, idx3))
          : part === '2'
            ? stripComments(fullSql.slice(idx3, idx5))
            : part === '3'
              ? stripComments(fullSql.slice(idx5, idx6))
              : stripComments(fullSql.slice(idx6));
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(`\n-- Ofoq Schema Part ${part}\n${rawChunk}`);
      return;
    }
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(fullSql);
});

app.get('/api/setup/course-files-sql', (_req: Request, res: Response) => {
  const sql = `\n-- Ofoq Course Files Addon\ncreate table if not exists public.course_files (\n  id uuid primary key default gen_random_uuid(),\n  course_id uuid not null references public.courses(id) on delete cascade,\n  title text not null,\n  description text not null default '',\n  file_path text not null,\n  file_name text not null,\n  mime_type text not null default 'application/octet-stream',\n  file_size bigint not null default 0 check (file_size >= 0),\n  created_by uuid references public.profiles(id) on delete set null,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now()\n);\ncreate index if not exists idx_course_files_course on public.course_files(course_id, created_at desc);\ndrop trigger if exists trg_course_files_updated on public.course_files;\ncreate trigger trg_course_files_updated before update on public.course_files for each row execute function public.touch_updated_at();\ngrant select, insert, update, delete on public.course_files to authenticated;\nalter table public.course_files enable row level security;\ndrop policy if exists "course_files_select_authorized" on public.course_files;\ncreate policy "course_files_select_authorized" on public.course_files for select to authenticated using (public.is_staff() or public.is_teacher_of_course(course_id) or public.is_student_enrolled(course_id));\ndrop policy if exists "course_files_insert_admin_or_course_teacher" on public.course_files;\ncreate policy "course_files_insert_admin_or_course_teacher" on public.course_files for insert to authenticated with check (public.is_admin() or public.is_teacher_of_course(course_id));\ndrop policy if exists "course_files_update_admin_or_course_teacher" on public.course_files;\ncreate policy "course_files_update_admin_or_course_teacher" on public.course_files for update to authenticated using (public.is_admin() or public.is_teacher_of_course(course_id)) with check (public.is_admin() or public.is_teacher_of_course(course_id));\ndrop policy if exists "course_files_delete_admin_or_course_teacher" on public.course_files;\ncreate policy "course_files_delete_admin_or_course_teacher" on public.course_files for delete to authenticated using (public.is_admin() or public.is_teacher_of_course(course_id));\ninsert into storage.buckets (id, name, public) values ('course-files', 'course-files', false) on conflict (id) do update set public = excluded.public;\ndrop policy if exists "storage_course_files_select" on storage.objects;\ncreate policy "storage_course_files_select" on storage.objects for select to authenticated using (bucket_id = 'course-files' and (public.is_staff() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and (public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2])) or public.is_student_enrolled(public.safe_uuid((storage.foldername(name))[2]))))));\ndrop policy if exists "storage_course_files_insert" on storage.objects;\ncreate policy "storage_course_files_insert" on storage.objects for insert to authenticated with check (bucket_id = 'course-files' and (public.is_admin() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2])))));\ndrop policy if exists "storage_course_files_update" on storage.objects;\ncreate policy "storage_course_files_update" on storage.objects for update to authenticated using (bucket_id = 'course-files' and (public.is_admin() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))))) with check (bucket_id = 'course-files' and (public.is_admin() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2])))));\ndrop policy if exists "storage_course_files_delete" on storage.objects;\ncreate policy "storage_course_files_delete" on storage.objects for delete to authenticated using (bucket_id = 'course-files' and (public.is_admin() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2])))));\n`;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(sql);
});

app.get('/api/setup/supervisor-sql', (_req: Request, res: Response) => {
  const sql = `\n-- Ofoq Supervisor Full Course & Lesson Access Patch\ncreate or replace function public.get_course_lesson_counts()\nreturns table (course_id uuid, published_lessons_count bigint, total_duration bigint)\nlanguage sql stable security definer set search_path = public as $$\n  select l.course_id, count(*) as published_lessons_count, coalesce(sum(l.duration), 0) as total_duration\n  from public.lessons l join public.courses c on c.id = l.course_id\n  where public.is_active_user() and l.status = 'published'\n    and (c.is_published = true or public.is_staff() or public.is_teacher_of_course(c.id))\n  group by l.course_id;\n$$;\ndrop policy if exists "courses_select_policy" on public.courses;\ncreate policy "courses_select_policy" on public.courses for select to authenticated using (public.is_staff() or public.is_teacher_of_course(id) or (public.is_active_user() and (is_published = true or public.is_student_enrolled(id))));\ndrop policy if exists "lessons_select_authorized" on public.lessons;\ncreate policy "lessons_select_authorized" on public.lessons for select to authenticated using (public.is_staff() or public.is_teacher_of_course(course_id) or (status = 'published' and (public.is_student_enrolled(course_id) or exists (select 1 from public.courses c where c.id = course_id and c.is_published = true))));\ndrop policy if exists "course_files_select_authorized" on public.course_files;\ncreate policy "course_files_select_authorized" on public.course_files for select to authenticated using (public.is_staff() or public.is_teacher_of_course(course_id) or public.is_student_enrolled(course_id));\ndrop policy if exists "storage_course_videos_select" on storage.objects;\ncreate policy "storage_course_videos_select" on storage.objects for select to authenticated using (bucket_id = 'course-videos' and (public.is_staff() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and (public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2])) or public.is_student_enrolled(public.safe_uuid((storage.foldername(name))[2]))))));\ndrop policy if exists "storage_course_files_select" on storage.objects;\ncreate policy "storage_course_files_select" on storage.objects for select to authenticated using (bucket_id = 'course-files' and (public.is_staff() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and (public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2])) or public.is_student_enrolled(public.safe_uuid((storage.foldername(name))[2]))))));\n`;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(sql);
});

app.get('/api/setup/pricing-free-lessons-sql', (_req: Request, res: Response) => {
  const sql = `\n-- Ofoq Course Pricing & Free Preview Lessons Patch\nalter table public.courses add column if not exists price numeric(10,2) check (price is null or price >= 0);\nalter table public.courses add column if not exists old_price numeric(10,2) check (old_price is null or old_price >= 0);\nalter table public.courses add column if not exists currency text not null default 'د.أ';\nalter table public.lessons add column if not exists is_free boolean not null default false;\ndrop policy if exists "lessons_select_authorized" on public.lessons;\ncreate policy "lessons_select_authorized" on public.lessons for select to authenticated using (public.is_staff() or public.is_teacher_of_course(course_id) or (status = 'published' and (public.is_student_enrolled(course_id) or exists (select 1 from public.courses c where c.id = course_id and c.is_published = true))));\ndrop policy if exists "storage_course_videos_select" on storage.objects;\ncreate policy "storage_course_videos_select" on storage.objects for select to authenticated using (bucket_id = 'course-videos' and (public.is_staff() or (array_length(storage.foldername(name), 1) >= 2 and (storage.foldername(name))[1] = 'courses' and public.safe_uuid((storage.foldername(name))[2]) is not null and (public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2])) or public.is_student_enrolled(public.safe_uuid((storage.foldername(name))[2])) or exists (select 1 from public.lessons l where l.course_id = public.safe_uuid((storage.foldername(name))[2]) and l.video_path = name and l.status = 'published' and l.is_free = true)))));\n`;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(sql);
});

app.get('/api/setup/edge-function', (req: Request, res: Response) => {
  const file = String(req.query.file || 'index').trim() === 'helpers' ? 'helpers.ts' : 'index.ts';
  const edgePath = path.resolve(process.cwd(), 'supabase', 'functions', 'admin-api', file);
  if (!fs.existsSync(edgePath)) {
    res.status(404).send(`// supabase/functions/admin-api/${file} not found`);
    return;
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(fs.readFileSync(edgePath, 'utf8'));
});

// Stateless video ticket endpoint for Vercel serverless — returns authorized direct Supabase Storage CDN signed URL
app.post('/api/video/ticket', async (req: Request, res: Response) => {
  const env = getSupabasePublicEnv();
  const edgeBaseUrl = resolveValidatedEdgeBaseUrl(env);
  if (!edgeBaseUrl) {
    res.status(503).json({ error: 'إعدادات Supabase العامة غير مكتملة.' });
    return;
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }

  const { bucket, path: storagePath, courseId, lessonId } = (req.body || {}) as {
    bucket?: unknown;
    path?: unknown;
    courseId?: unknown;
    lessonId?: unknown;
  };

  if ((bucket !== 'course-videos' && bucket !== 'reels') || !isSafeStoragePath(storagePath)) {
    res.status(400).json({ error: 'معاملات الفيديو غير صالحة.' });
    return;
  }
  if (courseId !== undefined && (typeof courseId !== 'string' || !UUID_RE.test(courseId))) {
    res.status(400).json({ error: 'معرف الدورة غير صالح.' });
    return;
  }
  if (lessonId !== undefined && (typeof lessonId !== 'string' || !UUID_RE.test(lessonId))) {
    res.status(400).json({ error: 'معرف الدرس غير صالح.' });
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
      res.status(upstream.status).json({ error: payload.error || 'غير مصرح بتشغيل الفيديو.' });
      return;
    }

    const validSignedUrl = validateSignedStorageUrl(payload.signedUrl, env);
    if (!validSignedUrl) {
      res.status(502).json({ error: 'رابط الفيديو المستلم غير موثوق.' });
      return;
    }

    res.json({
      ticket: 'direct',
      streamUrl: validSignedUrl,
      liveUrlBase: '/api/video/live-unavailable',
      fallbackStreamUrl: validSignedUrl,
      qualities: ALL_QUALITY_TIERS,
      signedUrl: validSignedUrl,
    });
  } catch {
    res.status(503).json({ error: 'تعذر تجهيز بث الفيديو.' });
  }
});

// Vercel serverless doesn't include ffmpeg; tell the player to fall back cleanly to direct CDN stream
app.get('/api/video/live-unavailable', (_req: Request, res: Response) => {
  res.status(503).json({ error: 'التحويل المباشر غير متاح على هذه الاستضافة. استخدم البث المباشر السريع.' });
});

app.use('/api', async (req: Request, res: Response) => {
  const env = getSupabasePublicEnv();
  const edgeBaseUrl = resolveValidatedEdgeBaseUrl(env);
  if (!edgeBaseUrl) {
    res.status(503).json({ error: 'إعدادات Supabase العامة غير مكتملة.' });
    return;
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }

  try {
    const targetUrl = `${edgeBaseUrl}${req.path}`;
    const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: {
        Authorization: authHeader,
        apikey: env.anonKey,
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      },
      body: hasBody ? JSON.stringify(req.body || {}) : undefined,
      signal: AbortSignal.timeout(15000),
    });

    const text = await upstream.text();
    if (upstream.status === 404 && !text.includes('Edge Function')) {
      res.status(503).json({
        error: 'دالة Supabase Edge Function (admin-api) غير منشورة أو غير مفعّلة بعد.',
      });
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
    res.send(text);
  } catch {
    res.status(503).json({
      error: 'تعذر الوصول إلى دالة admin-api في Supabase Edge Functions.',
    });
  }
});

export default app;
