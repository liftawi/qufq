import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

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
