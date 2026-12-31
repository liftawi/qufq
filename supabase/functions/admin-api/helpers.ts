import { createClient, type SupabaseClient, type User } from 'https://esm.sh/@supabase/supabase-js@2';

export type Role = 'admin' | 'supervisor' | 'teacher' | 'student';
export interface Profile { id: string; email: string; full_name: string; role: Role; is_active: boolean; avatar_url: string | null }

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ROLES: Role[] = ['admin', 'supervisor', 'teacher', 'student'];
export const BUCKETS = new Set(['course-videos', 'course-files', 'reels', 'course-images', 'teacher-images']);

export const cors = (req: Request): Record<string, string> => {
  const o = req.headers.get('origin') || '';
  const allow = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map((s) => s.trim()).filter(Boolean);
  let ao = '';
  if (o) {
    if (allow.length) { if (allow.includes(o)) ao = o; }
    else {
      try {
        const u = new URL(o);
        if (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === 'localhost')) ao = u.origin;
      } catch { /* */ }
    }
  }
  return {
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    Vary: 'Origin',
    ...(ao ? { 'Access-Control-Allow-Origin': ao } : {}),
  };
};

export const res = (req: Request, s: number, b: unknown) =>
  new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(req) } });

export const err = (req: Request, s: number, m: string) => res(req, s, { error: m });

export const okPath = (p: unknown): p is string =>
  typeof p === 'string' && Boolean(p.trim()) && !p.startsWith('/') && !p.includes('..') && !p.includes('\\');

export const getAdmin = () => {
  const u = (Deno.env.get('SUPABASE_URL') || '').trim();
  const k = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SECRET_KEY') || Deno.env.get('ADMIN_SERVICE_KEY') || '').trim();
  return u && k ? createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
};

export const log = async (sb: SupabaseClient, actor: string, action: string, type: string, tid: string | null = null, details: Record<string, unknown> = {}) => {
  try { await sb.from('audit_logs').insert({ actor_id: actor, action, target_type: type, target_id: tid, details }); } catch { /* */ }
};

export const isCourseTeacher = async (sb: SupabaseClient, uid: string, cid: string) => {
  const { data } = await sb.from('courses').select('id, teachers!inner(user_id, is_active)').eq('id', cid).eq('teachers.user_id', uid).eq('teachers.is_active', true).maybeSingle();
  return Boolean(data);
};

export async function authUser(req: Request, sb: SupabaseClient): Promise<{ user: User; profile: Profile } | Response> {
  const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!tok) return err(req, 401, 'يرجى تسجيل الدخول.');
  const { data: ud, error: ue } = await sb.auth.getUser(tok);
  if (ue || !ud?.user) return err(req, 401, 'الجلسة غير صالحة.');

  const u = ud.user;
  let { data: p, error: pe } = await sb.from('profiles').select('*').eq('id', u.id).maybeSingle<Profile>();
  if (pe) {
    return err(
      req,
      500,
      pe.code === 'PGRST205'
        ? 'جداول قاعدة البيانات غير منشأة بعد؛ شغّل أجزاء SQL في SQL Editor أولاً.'
        : 'خطأ بالحساب.',
    );
  }

  if (!p) {
    const email = (u.email || '').toLowerCase();
    const fn = (typeof u.user_metadata?.full_name === 'string' && u.user_metadata.full_name.trim()) || email.split('@')[0] || 'مستخدم';
    const { data: c, error: ie } = await sb.from('profiles').upsert({ id: u.id, email, full_name: fn, role: 'student', is_active: true }, { onConflict: 'id' }).select('*').single<Profile>();
    if (ie || !c) return err(req, 500, 'تعذر إنشاء الحساب.');
    p = c;
  }
  if (u.email_confirmed_at && p.role !== 'admin') {
    const { data: ok } = await sb.rpc('try_claim_initial_admin', { p_user_id: u.id, p_email: u.email || '', p_confirmed_at: u.email_confirmed_at });
    if (ok === true) {
      const { data: ref } = await sb.from('profiles').select('*').eq('id', u.id).maybeSingle<Profile>();
      if (ref) p = ref;
    }
  }
  return p.is_active ? { user: u, profile: p } : err(req, 403, 'الحساب معطل.');
}

async function createAccount(sb: SupabaseClient, b: Record<string, unknown>, role: Role) {
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const fn = typeof b.fullName === 'string' ? b.fullName.trim() : '';
  const pw = typeof b.password === 'string' ? b.password : '';
  if (!email.includes('@') || !fn || pw.length < 6) return { err: 'بيانات غير مكتملة.', s: 400 };
  const { data: ca, error: ce } = await sb.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { full_name: fn } });
  if (ce || !ca?.user) return { err: ce?.message || 'تعذر الإنشاء.', s: 400 };
  const uid = ca.user.id;
  const { data: pr, error: pe } = await sb.from('profiles').upsert({ id: uid, email, full_name: fn, role, is_active: true }, { onConflict: 'id' }).select('*').single<Profile>();
  if (pe) return { err: 'تعذر حفظ الحساب.', s: 500 };
  if (role === 'teacher') await sb.from('teachers').upsert({ user_id: uid, name: fn, bio: typeof b.teacherBio === 'string' ? b.teacherBio.trim() : '', is_active: true }, { onConflict: 'user_id' });
  return { user: pr, uid, email };
}

async function resetLink(sb: SupabaseClient, actor: string, tid: string, email: string, act: string) {
  const { data, error } = await sb.auth.admin.generateLink({ type: 'recovery', email });
  if (error) return null;
  await log(sb, actor, act, 'profile', tid, { email });
  return data?.properties?.action_link || null;
}

export async function handleAdmin(path: string, req: Request, sb: SupabaseClient, profile: Profile, bodyOf: () => Promise<Record<string, unknown>>): Promise<Response | null> {
  if (!path.startsWith('/admin/')) return null;
  if (profile.role !== 'admin') return err(req, 403, 'غير مصرح.');

  if (path === '/admin/users' && req.method === 'GET') {
    const [{ data: ps, error: pe }, { data: al }] = await Promise.all([
      sb.from('profiles').select('*').order('created_at', { ascending: false }),
      sb.auth.admin.listUsers({ page: 1, perPage: 500 }),
    ]);
    if (pe) return err(req, 500, 'تعذر التحميل.');
    const uMap = new Map<string, User>((al?.users || []).map((u) => [u.id, u]));
    return res(req, 200, {
      users: (ps || []).map((p: Profile) => {
        const u = uMap.get(p.id);
        return { ...p, email_confirmed: Boolean(u?.email_confirmed_at), last_sign_in_at: u?.last_sign_in_at || null };
      }),
    });
  }

  if (path === '/admin/users' && req.method === 'POST') {
    const b = await bodyOf();
    const role: Role = ROLES.includes(b.role as Role) ? (b.role as Role) : 'student';
    const cr = await createAccount(sb, b, role);
    if ('err' in cr) return err(req, cr.s, cr.err);
    const rl = b.sendResetLink ? await resetLink(sb, profile.id, cr.uid, cr.email, 'admin_generate_reset_link') : null;
    await log(sb, profile.id, 'admin_create_user', 'profile', cr.uid, { email: cr.email, role });
    return res(req, 201, { user: cr.user, recoveryLink: rl });
  }

  const au = path.match(/^\/admin\/users\/([^/]+)(\/send-reset)?$/);
  if (au) {
    const tid = au[1], reset = Boolean(au[2]);
    if (!UUID.test(tid)) return err(req, 400, 'معرف غير صالح.');
    if (reset && req.method === 'POST') {
      const { data: p } = await sb.from('profiles').select('email').eq('id', tid).maybeSingle();
      if (!p?.email) return err(req, 404, 'غير موجود.');
      const link = await resetLink(sb, profile.id, tid, p.email, 'admin_generate_reset_link');
      return link === null ? err(req, 500, 'تعذر التوليد.') : res(req, 200, { recoveryLink: link, email: p.email });
    }
    if (!reset && req.method === 'PATCH') {
      const b = await bodyOf(), up: Record<string, unknown> = {}, auUp: Record<string, unknown> = {};
      if (typeof b.fullName === 'string' && b.fullName.trim()) { up.full_name = b.fullName.trim(); auUp.user_metadata = { full_name: up.full_name }; }
      if (b.role !== undefined) {
        if (!ROLES.includes(b.role as Role)) return err(req, 400, 'دور غير صالح.');
        if (tid === profile.id && b.role !== 'admin') return err(req, 400, 'لا يمكنك إزالة صلاحيتك.');
        up.role = b.role;
      }
      if (typeof b.isActive === 'boolean') {
        if (tid === profile.id && !b.isActive) return err(req, 400, 'لا يمكنك تعطيل حسابك.');
        up.is_active = b.isActive; auUp.ban_duration = b.isActive ? 'none' : '876000h';
      }
      if (typeof b.password === 'string' && b.password.length >= 6) auUp.password = b.password;
      if (Object.keys(up).length && (await sb.from('profiles').update(up).eq('id', tid)).error) return err(req, 500, 'تعذر التحديث.');
      if (Object.keys(auUp).length) await sb.auth.admin.updateUserById(tid, auUp);
      if (up.role === 'teacher') {
        const { data: p } = await sb.from('profiles').select('*').eq('id', tid).single<Profile>();
        if (p) await sb.from('teachers').upsert({ user_id: p.id, name: p.full_name, is_active: p.is_active }, { onConflict: 'user_id' });
      }
      const { data: updated } = await sb.from('profiles').select('*').eq('id', tid).single();
      await log(sb, profile.id, 'admin_update_user', 'profile', tid, up);
      return res(req, 200, { user: updated });
    }
    if (!reset && req.method === 'DELETE') {
      if (tid === profile.id) return err(req, 400, 'لا يمكنك حذف حسابك.');
      const { error } = await sb.auth.admin.deleteUser(tid);
      if (error) return err(req, 500, 'تعذر الحذف.');
      await log(sb, profile.id, 'admin_delete_user', 'profile', tid);
      return res(req, 200, { ok: true });
    }
  }

  if (path === '/admin/audit-logs' && req.method === 'GET') {
    const { data, error } = await sb.from('audit_logs').select('*, actor:profiles!audit_logs_actor_id_fkey(full_name, email, role)').order('created_at', { ascending: false }).limit(150);
    return error ? err(req, 500, 'تعذر التحميل.') : res(req, 200, { logs: data || [] });
  }
  return null;
}

export async function handleSupervisor(path: string, req: Request, sb: SupabaseClient, profile: Profile, bodyOf: () => Promise<Record<string, unknown>>): Promise<Response | null> {
  if (!path.startsWith('/supervisor/')) return null;
  if (profile.role !== 'admin' && profile.role !== 'supervisor') return err(req, 403, 'غير مصرح.');

  if (path === '/supervisor/students' && req.method === 'GET') {
    const [{ data: ss, error }, { data: en }] = await Promise.all([
      sb.from('profiles').select('*').eq('role', 'student').order('created_at', { ascending: false }),
      sb.from('student_courses').select('id, student_id, course_id, activated_at, courses(id, title)'),
    ]);
    if (error) return err(req, 500, 'تعذر التحميل.');
    const map = new Map<string, Array<{ courseId: string; title: string; activatedAt: string }>>();
    (en || []).forEach((r: Record<string, unknown>) => {
      const sid = String(r.student_id || ''), c = r.courses as { id?: string; title?: string } | null;
      if (sid && c?.id) map.set(sid, [...(map.get(sid) || []), { courseId: c.id, title: c.title || '', activatedAt: String(r.activated_at || '') }]);
    });
    return res(req, 200, { students: (ss || []).map((s: Profile) => ({ ...s, enrolledCourses: map.get(s.id) || [] })) });
  }

  if (path === '/supervisor/students' && req.method === 'POST') {
    const b = await bodyOf();
    if (b.role && b.role !== 'student') return err(req, 403, 'للطلاب فقط.');
    const cr = await createAccount(sb, b, 'student');
    if ('err' in cr) return err(req, cr.s, cr.err);
    await log(sb, profile.id, 'supervisor_create_student', 'profile', cr.uid, { email: cr.email });
    return res(req, 201, { student: cr.user });
  }

  const ss = path.match(/^\/supervisor\/students\/([^/]+)(\/reset-password)?$/);
  if (ss) {
    const tid = ss[1], reset = Boolean(ss[2]);
    if (!UUID.test(tid)) return err(req, 400, 'معرف غير صالح.');
    const { data: ex } = await sb.from('profiles').select('*').eq('id', tid).maybeSingle<Profile>();
    if (!ex || ex.role !== 'student') return err(req, 403, 'للطلاب فقط.');
    if (reset && req.method === 'POST') {
      const link = await resetLink(sb, profile.id, tid, ex.email, 'supervisor_student_reset_link');
      return link === null ? err(req, 500, 'تعذر التوليد.') : res(req, 200, { recoveryLink: link, email: ex.email });
    }
    if (!reset && req.method === 'PATCH') {
      const b = await bodyOf(), up: Record<string, unknown> = {}, auUp: Record<string, unknown> = {};
      if (typeof b.fullName === 'string' && b.fullName.trim()) {
        up.full_name = b.fullName.trim();
        auUp.user_metadata = { full_name: up.full_name };
      }
      if (typeof b.isActive === 'boolean') {
        up.is_active = b.isActive;
        auUp.ban_duration = b.isActive ? 'none' : '876000h';
      }
      if (typeof b.password === 'string' && b.password.length > 0) {
        if (b.password.length < 6) return err(req, 400, 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
        auUp.password = b.password;
      }
      if (Object.keys(up).length) {
        const { error: upErr } = await sb.from('profiles').update(up).eq('id', tid);
        if (upErr) return err(req, 500, 'تعذر التحديث.');
      }
      if (Object.keys(auUp).length) {
        const { error: authErr } = await sb.auth.admin.updateUserById(tid, auUp);
        if (authErr) return err(req, 500, 'تعذر تحديث بيانات الدخول.');
      }
      const { data: updated } = await sb.from('profiles').select('*').eq('id', tid).single();
      await log(sb, profile.id, 'supervisor_update_student', 'profile', tid, {
        ...up,
        password_changed: Boolean(auUp.password),
      });
      return res(req, 200, { student: updated });
    }
  }
  return null;
}
