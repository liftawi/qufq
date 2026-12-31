import type { IncomingMessage, ServerResponse } from 'http';
import { checkEdgeFunctionReady, checkSchemaReady, getSupabasePublicEnv, sendJson } from './_shared';

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  const env = getSupabasePublicEnv();
  const [edgeCheck, schemaCheck] = env.publicConfigured
    ? await Promise.all([checkEdgeFunctionReady(env), checkSchemaReady(env)])
    : [{ ready: false, baseUrl: null }, { schemaReady: false, part1Ok: false, part2Ok: false, part3Ok: false }];

  sendJson(res, 200, {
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
}
