import type { IncomingMessage, ServerResponse } from 'http';
import fs from 'fs';
import path from 'path';
import { getSupabasePublicEnv, readBodyText, resolveValidatedEdgeBaseUrl, sendJson } from './_shared';

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  const parsedUrl = new URL(req.url || '/api', 'http://localhost');
  const fullPath = parsedUrl.pathname.startsWith('/api') ? parsedUrl.pathname : `/api${parsedUrl.pathname}`;
  const subPath = fullPath.replace(/^\/api(?=\/|$)/, '') || '/';

  if (subPath === '/video/live-unavailable') {
    sendJson(res, 503, { error: 'التحويل المباشر غير متاح على هذه الاستضافة. استخدم البث المباشر السريع.' });
    return;
  }

  if (subPath === '/setup/course-files-sql') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(
      `\n-- Ofoq Course Files Addon\ncreate table if not exists public.course_files (\n  id uuid primary key default gen_random_uuid(),\n  course_id uuid not null references public.courses(id) on delete cascade,\n  title text not null,\n  description text not null default '',\n  file_path text not null,\n  file_name text not null,\n  mime_type text not null default 'application/octet-stream',\n  file_size bigint not null default 0 check (file_size >= 0),\n  created_by uuid references public.profiles(id) on delete set null,\n  created_at timestamptz not null default now(),\n  updated_at timestamptz not null default now()\n);\ncreate index if not exists idx_course_files_course on public.course_files(course_id, created_at desc);\n`,
    );
    return;
  }

  if (subPath === '/setup/pricing-free-lessons-sql') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(
      `\n-- Ofoq Course Pricing & Free Preview Lessons Patch\nalter table public.courses add column if not exists price numeric(10,2) check (price is null or price >= 0);\nalter table public.courses add column if not exists old_price numeric(10,2) check (old_price is null or old_price >= 0);\nalter table public.courses add column if not exists currency text not null default 'د.أ';\nalter table public.lessons add column if not exists is_free boolean not null default false;\n`,
    );
    return;
  }

  if (subPath === '/setup/schema') {
    const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
    if (!fs.existsSync(schemaPath)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('-- schema.sql not found');
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(fs.readFileSync(schemaPath, 'utf8'));
    return;
  }

  if (subPath === '/setup/edge-function') {
    const file = parsedUrl.searchParams.get('file') === 'helpers' ? 'helpers.ts' : 'index.ts';
    const edgePath = path.resolve(process.cwd(), 'supabase', 'functions', 'admin-api', file);
    if (!fs.existsSync(edgePath)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(`// supabase/functions/admin-api/${file} not found`);
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(fs.readFileSync(edgePath, 'utf8'));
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

  try {
    const method = (req.method || 'GET').toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const bodyText = hasBody ? await readBodyText(req) : undefined;
    const upstream = await fetch(`${edgeBaseUrl}${subPath}${parsedUrl.search}`, {
      method,
      headers: {
        Authorization: authHeader,
        apikey: env.anonKey,
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      },
      body: hasBody ? bodyText || '{}' : undefined,
      signal: AbortSignal.timeout(15000),
    });

    const text = await upstream.text();
    if (upstream.status === 404 && !text.includes('Edge Function')) {
      sendJson(res, 503, {
        error: 'دالة Supabase Edge Function (admin-api) غير منشورة أو غير مفعّلة بعد.',
      });
      return;
    }

    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
    res.end(text);
  } catch {
    sendJson(res, 503, {
      error: 'تعذر الوصول إلى دالة admin-api في Supabase Edge Functions.',
    });
  }
}
