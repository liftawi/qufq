import type { IncomingMessage, ServerResponse } from 'http';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ALL_QUALITY_TIERS = ['1080p', '720p', '480p', '360p'] as const;
const READINESS_TIMEOUT_MS = 10000;
const HEALTHY_CACHE_TTL_MS = 60 * 1000;

export interface PublicSupabaseEnv {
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

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

export function getSupabasePublicEnv(): PublicSupabaseEnv {
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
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

export function resolveValidatedEdgeBaseUrl(env: PublicSupabaseEnv): string | null {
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

export function validateSignedStorageUrl(raw: unknown, env: PublicSupabaseEnv): string | null {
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

export function isSafeStoragePath(p: unknown): p is string {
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

export async function checkEdgeFunctionReady(
  env: PublicSupabaseEnv,
): Promise<{ ready: boolean; baseUrl: string | null }> {
  const baseUrl = resolveValidatedEdgeBaseUrl(env);
  if (!baseUrl) return { ready: false, baseUrl: null };
  const now = Date.now();
  if (lastHealthyEdgeCheck && lastHealthyEdgeCheck.baseUrl === baseUrl && lastHealthyEdgeCheck.expiresAt > now) {
    return { ready: lastHealthyEdgeCheck.ready, baseUrl: lastHealthyEdgeCheck.baseUrl };
  }
  try {
    const headers: Record<string, string> = { apikey: env.anonKey };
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

export async function checkSchemaReady(env: PublicSupabaseEnv): Promise<{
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
    const result = { schemaReady: part1Ok && part2Ok && part3Ok, part1Ok, part2Ok, part3Ok };
    if (result.schemaReady) {
      lastHealthySchemaCheck = { ...result, expiresAt: now + HEALTHY_CACHE_TTL_MS };
    }
    return result;
  } catch {
    return { schemaReady: false, part1Ok: false, part2Ok: false, part3Ok: false };
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readBodyText(req: IncomingMessage & { body?: unknown }): Promise<string> {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}
