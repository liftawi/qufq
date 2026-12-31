import type { IncomingMessage, ServerResponse } from 'node:http';

const READINESS_TIMEOUT_MS = 10000;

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
      if (parsed.protocol === 'https:' && !isPrivateOrLoopbackHost(parsed.hostname)) {
        url = parsed.origin;
      }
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

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  try {
    const env = getEnv();
    const baseUrl = resolveEdgeBaseUrl(env);
    let backendReady = false;
    let part1Ok = false;
    let part2Ok = false;
    let part3Ok = false;

    if (env.publicConfigured && env.url && baseUrl) {
      const edgeHeaders: Record<string, string> = { apikey: env.anonKey };
      if (env.anonKey.startsWith('eyJ')) edgeHeaders.Authorization = `Bearer ${env.anonKey}`;

      const [edgeRes, tblRes, rpcRes, bucketRes] = await Promise.allSettled([
        fetch(`${baseUrl}/health`, { method: 'GET', headers: edgeHeaders, signal: AbortSignal.timeout(READINESS_TIMEOUT_MS) }),
        fetch(`${env.url}/rest/v1/profiles?select=id&limit=1`, {
          method: 'GET',
          headers: { apikey: env.anonKey },
          signal: AbortSignal.timeout(READINESS_TIMEOUT_MS),
        }),
        fetch(`${env.url}/rest/v1/rpc/get_course_lesson_counts`, {
          method: 'POST',
          headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(READINESS_TIMEOUT_MS),
        }),
        fetch(`${env.url}/storage/v1/object/public/course-images/.ping`, {
          method: 'GET',
          signal: AbortSignal.timeout(READINESS_TIMEOUT_MS),
        }),
      ]);

      if (edgeRes.status === 'fulfilled' && edgeRes.value.ok) {
        const data = (await edgeRes.value.json().catch(() => ({}))) as {
          ok?: boolean;
          edgeReady?: boolean;
          hasServiceRole?: boolean;
        };
        backendReady = Boolean(data?.ok && (data?.edgeReady || data?.hasServiceRole));
      }
      if (tblRes.status === 'fulfilled') {
        const text = await tblRes.value.text().catch(() => '');
        part1Ok = tblRes.value.status !== 404 && !text.includes('PGRST205');
      }
      if (rpcRes.status === 'fulfilled') {
        const text = await rpcRes.value.text().catch(() => '');
        part2Ok = rpcRes.value.status !== 404 && !text.includes('PGRST202');
      }
      if (bucketRes.status === 'fulfilled') {
        const text = await bucketRes.value.text().catch(() => '');
        part3Ok = !text.includes('Bucket not found') && !text.includes('NoSuchBucket');
      }
    }

    const schemaReady = part1Ok && part2Ok && part3Ok;
    sendJson(res, 200, {
      configured: env.publicConfigured && backendReady && schemaReady,
      publicConfigured: env.publicConfigured,
      backendReady,
      schemaReady,
      part1Ok,
      part2Ok,
      part3Ok,
      backendMode: backendReady ? 'edge-function' : 'none',
      edgeBackendReady: backendReady,
      edgeFunctionUrl: baseUrl || '',
      url: env.url,
      anonKey: env.anonKey,
    });
  } catch (err) {
    sendJson(res, 200, {
      configured: false,
      publicConfigured: false,
      backendReady: false,
      schemaReady: false,
      part1Ok: false,
      part2Ok: false,
      part3Ok: false,
      backendMode: 'none',
      edgeBackendReady: false,
      edgeFunctionUrl: '',
      url: '',
      anonKey: '',
      error: err instanceof Error ? err.message : 'Config error',
    });
  }
}
