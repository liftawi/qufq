import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';

export type UserRole = 'admin' | 'supervisor' | 'teacher' | 'student';

export interface SupabaseRuntimeConfig {
  configured: boolean;
  publicConfigured: boolean;
  backendReady: boolean;
  schemaReady?: boolean;
  part1Ok?: boolean;
  part2Ok?: boolean;
  part3Ok?: boolean;
  backendMode: 'edge-function' | 'none';
  edgeBackendReady: boolean;
  edgeFunctionUrl: string;
  url: string;
  anonKey: string;
}

export interface ProfileRecord {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
  email_confirmed?: boolean;
  last_sign_in_at?: string | null;
  enrolledCourses?: Array<{ courseId: string; title: string; activatedAt: string }>;
}

export interface TeacherRecord {
  id: string;
  user_id: string | null;
  name: string;
  bio: string;
  avatar_path: string | null;
  avatar_url: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CourseRecord {
  id: string;
  title: string;
  description: string;
  category: string;
  cover_path: string | null;
  cover_url: string | null;
  teacher_id: string | null;
  is_published: boolean;
  price?: number | null;
  old_price?: number | null;
  currency?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  teacher?: TeacherRecord | null;
  published_lessons_count?: number;
  total_duration?: number;
  is_activated?: boolean;
}

export interface LessonRecord {
  id: string;
  course_id: string;
  title: string;
  description: string;
  lesson_order: number;
  video_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_size: number;
  duration: number;
  width: number;
  height: number;
  status: 'draft' | 'published';
  is_free?: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseFileRecord {
  id: string;
  course_id: string;
  title: string;
  description: string;
  file_path: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ActivationCodeRecord {
  id: string;
  code: string;
  course_id: string;
  status: 'unused' | 'used' | 'revoked';
  created_by: string | null;
  used_by: string | null;
  used_at: string | null;
  created_at: string;
  course?: { id: string; title: string } | null;
  creator?: { full_name: string; email: string } | null;
  student?: { full_name: string; email: string } | null;
}

export interface ReelRecord {
  id: string;
  title: string;
  description: string;
  author_id: string;
  author_name: string;
  video_path: string;
  thumbnail_path: string | null;
  thumbnail_url: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_size: number;
  duration: number;
  width: number;
  height: number;
  is_published: boolean;
  created_at: string;
  updated_at: string;
  likes_count?: number;
  liked_by_me?: boolean;
}

export interface StudyProgressRecord {
  id: string;
  student_id: string;
  course_id: string;
  lesson_id: string;
  study_date: string;
  watched_seconds: number;
  last_position_seconds: number;
  completed: boolean;
  updated_at: string;
}

export interface SupportNoteRecord {
  id: string;
  request_id: string;
  author_id: string;
  note: string;
  is_internal: boolean;
  created_at: string;
  author?: { full_name: string; role: UserRole } | null;
}

export interface SupportRequestRecord {
  id: string;
  student_id: string;
  subject: string;
  message: string;
  status: 'new' | 'in_progress' | 'resolved';
  assigned_to: string | null;
  created_at: string;
  updated_at: string;
  student?: { id: string; full_name: string; email: string } | null;
  notes?: SupportNoteRecord[];
}

export interface AuditLogRecord {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
  actor?: { full_name: string; email: string; role: UserRole } | null;
}

let cachedConfig: SupabaseRuntimeConfig | null = null;
let supabaseInstance: SupabaseClient | null = null;
let directEdgeMode = false;

function buildDirectEdgeConfig(): SupabaseRuntimeConfig | null {
  const rawUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
  const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!rawUrl || !anonKey) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const origin = parsed.origin;
    return {
      configured: true,
      publicConfigured: true,
      backendReady: true,
      schemaReady: true,
      part1Ok: true,
      part2Ok: true,
      part3Ok: true,
      backendMode: 'edge-function',
      edgeBackendReady: true,
      edgeFunctionUrl: `${origin}/functions/v1/admin-api`,
      url: origin,
      anonKey,
    };
  } catch {
    return null;
  }
}

export async function loadRuntimeConfig(force = false): Promise<SupabaseRuntimeConfig> {
  if (cachedConfig && !force) return cachedConfig;
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && contentType.includes('application/json')) {
      const cfg = (await res.json()) as SupabaseRuntimeConfig;
      directEdgeMode = false;
      cachedConfig = cfg;
      return cfg;
    }
  } catch {
    // Fall through to direct Supabase Edge Function config for static hosting (e.g. GitHub Pages)
  }
  const directCfg = buildDirectEdgeConfig();
  if (directCfg) {
    directEdgeMode = true;
    cachedConfig = directCfg;
    return directCfg;
  }
  throw new Error('تعذر الاتصال بخادم المنصة.');
}

export async function getSupabase(): Promise<SupabaseClient | null> {
  if (supabaseInstance) return supabaseInstance;
  const cfg = await loadRuntimeConfig();
  if (!cfg.configured || !cfg.publicConfigured || !cfg.backendReady || !cfg.url || !cfg.anonKey) {
    return null;
  }
  supabaseInstance = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return supabaseInstance;
}

async function getAccessToken(): Promise<string> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ بعد.');
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('انتهت جلسة تسجيل الدخول. يرجى الدخول مجدداً.');
  return token;
}

async function apiRequest<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const token = await getAccessToken();
  const cfg = await loadRuntimeConfig();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  let targetUrl = url;
  if (directEdgeMode && /^\/api(?=\/|$)/.test(url) && cfg.edgeFunctionUrl) {
    targetUrl = `${cfg.edgeFunctionUrl}${url.slice(4)}`;
    headers.set('apikey', cfg.anonKey);
  }
  const res = await fetch(targetUrl, { ...options, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: text };
    }
  }
  if (!res.ok) {
    throw new Error(typeof json.error === 'string' ? json.error : 'حدث خطأ أثناء تنفيذ العملية.');
  }
  return json as T;
}

export async function logAudit(
  action: string,
  targetType: string,
  targetId: string | null = null,
  details: Record<string, unknown> = {},
): Promise<void> {
  try {
    await apiRequest('/api/audit', {
      method: 'POST',
      body: JSON.stringify({ action, targetType, targetId, details }),
    });
  } catch {
    // Non-blocking audit call
  }
}

// ----------------------------------------------------------------------------
// Auth Functions
// ----------------------------------------------------------------------------
export async function getCurrentSession(): Promise<Session | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session;
}

function formatAuthError(msg: string): string {
  const lower = msg.toLowerCase();
  if (lower.includes('email not confirmed')) {
    return 'يرجى تأكيد بريدك الإلكتروني أولاً عبر الرابط المرسل إلى بريدك (أو تفعيله من لوحة Supabase Auth).';
  }
  if (lower.includes('invalid login credentials')) {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'تم تجاوز حد إرسال رسائل البريد المؤقت؛ انتظر قليلاً أو فعّل الحساب يدوياً من لوحة Supabase → Authentication → Users.';
  }
  if (lower.includes('already registered')) {
    return 'هذا البريد مسجّل مسبقاً. انتقل إلى تسجيل الدخول أو استعد كلمة المرور.';
  }
  return msg;
}

export async function signInWithEmail(email: string, password: string) {
  const sb = await getSupabase();
  if (!sb) throw new Error('يرجى إكمال ربط مفاتيح Supabase أولاً.');
  const { data, error } = await sb.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) throw new Error(formatAuthError(error.message));
  return data;
}

export async function signUpStudent(fullName: string, email: string, password: string) {
  const sb = await getSupabase();
  if (!sb) throw new Error('يرجى إكمال ربط مفاتيح Supabase أولاً.');
  const { data, error } = await sb.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: {
      emailRedirectTo: window.location.origin,
      data: {
        full_name: fullName.trim(),
        // لا نرسل أي دور إداري أو إشرافي أبداً — قاعدة البيانات تفرض student تلقائياً
      },
    },
  });
  if (error) throw new Error(formatAuthError(error.message));
  return data;
}

export async function resendConfirmationEmail(email: string) {
  const sb = await getSupabase();
  if (!sb) throw new Error('يرجى إكمال ربط مفاتيح Supabase أولاً.');
  const { error } = await sb.auth.resend({
    type: 'signup',
    email: email.trim().toLowerCase(),
    options: { emailRedirectTo: window.location.origin },
  });
  if (error) throw new Error(formatAuthError(error.message));
}

export async function sendPasswordResetEmail(email: string) {
  const sb = await getSupabase();
  if (!sb) throw new Error('يرجى إكمال ربط مفاتيح Supabase أولاً.');
  const { error } = await sb.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    redirectTo: window.location.origin,
  });
  if (error) throw new Error(formatAuthError(error.message));
}

export async function updateCurrentUserPassword(newPassword: string) {
  const sb = await getSupabase();
  if (!sb) throw new Error('يرجى إكمال ربط مفاتيح Supabase أولاً.');
  const { error } = await sb.auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.message);
}

export async function signOutUser() {
  const sb = await getSupabase();
  if (!sb) return;
  await sb.auth.signOut();
}

export async function fetchMe(): Promise<{ profile: ProfileRecord; teacher: TeacherRecord | null }> {
  return apiRequest<{ profile: ProfileRecord; teacher: TeacherRecord | null }>('/api/me');
}

export async function subscribeAuthChanges(
  callback: (event: string, session: Session | null) => void,
): Promise<(() => void) | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const { data } = sb.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
  return () => data.subscription.unsubscribe();
}

// ----------------------------------------------------------------------------
// Protected Storage Uploads & Signed URLs
// ----------------------------------------------------------------------------
function sanitizeExt(filename: string, fallback: string): string {
  const clean = filename.toLowerCase().trim();
  const match = clean.match(/\.([a-z0-9]{2,5})$/);
  return match ? match[1] : fallback;
}

export async function uploadProtectedFile(
  bucket: 'course-videos' | 'course-files' | 'reels' | 'course-images' | 'teacher-images',
  storagePath: string,
  fileOrBlob: File | Blob,
  courseId?: string,
): Promise<{ path: string; publicUrl: string | null }> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const defaultContentType = bucket.includes('images')
    ? 'image/jpeg'
    : bucket === 'course-files'
      ? 'application/octet-stream'
      : 'video/mp4';
  const contentType = fileOrBlob.type || defaultContentType;

  try {
    const { token, path } = await apiRequest<{ signedUrl: string; token: string; path: string }>(
      '/api/storage/signed-upload',
      {
        method: 'POST',
        body: JSON.stringify({ bucket, path: storagePath, courseId }),
      },
    );

    const { error } = await sb.storage.from(bucket).uploadToSignedUrl(path, token, fileOrBlob, {
      contentType,
      upsert: true,
    });
    if (error) throw new Error(`تعذر رفع الملف إلى التخزين السحابي: ${error.message}`);

    let publicUrl: string | null = null;
    if (bucket === 'course-images' || bucket === 'teacher-images') {
      const { data } = sb.storage.from(bucket).getPublicUrl(path);
      publicUrl = data.publicUrl || null;
    }
    return { path, publicUrl };
  } catch (err) {
    if (bucket !== 'course-files') throw err;
    const { data, error } = await sb.storage.from(bucket).upload(storagePath, fileOrBlob, {
      contentType,
      upsert: true,
    });
    if (error || !data?.path) {
      throw new Error(`تعذر رفع الملف إلى التخزين السحابي: ${error?.message || 'غير مصرح أو الحاوية غير منشأة.'}`);
    }
    return { path: data.path, publicUrl: null };
  }
}

export interface VideoPlaybackTicket {
  ticket: string;
  streamUrl: string;
  liveUrlBase: string;
  fallbackStreamUrl: string;
  qualities: Array<'360p' | '480p' | '720p' | '1080p'>;
  signedUrl: string;
}

export async function issueVideoPlaybackTicket(
  bucket: 'course-videos' | 'reels',
  storagePath: string,
  courseId?: string,
  lessonId?: string,
): Promise<VideoPlaybackTicket> {
  await loadRuntimeConfig();
  if (directEdgeMode) {
    const { signedUrl } = await apiRequest<{ signedUrl: string }>('/api/storage/signed-read', {
      method: 'POST',
      body: JSON.stringify({ bucket, path: storagePath, courseId, lessonId }),
    });
    return {
      ticket: 'direct',
      streamUrl: signedUrl,
      liveUrlBase: '',
      fallbackStreamUrl: signedUrl,
      qualities: ['1080p', '720p', '480p', '360p'],
      signedUrl,
    };
  }
  return apiRequest<VideoPlaybackTicket>('/api/video/ticket', {
    method: 'POST',
    body: JSON.stringify({ bucket, path: storagePath, courseId, lessonId }),
  });
}

export async function getSignedReadUrl(
  bucket: 'course-videos' | 'course-files' | 'reels',
  storagePath: string,
  courseId?: string,
  lessonId?: string,
): Promise<string> {
  const { signedUrl } = await apiRequest<{ signedUrl: string }>('/api/storage/signed-read', {
    method: 'POST',
    body: JSON.stringify({ bucket, path: storagePath, courseId, lessonId }),
  });
  return signedUrl;
}

export async function getBatchReelSignedUrls(paths: string[]): Promise<Record<string, string>> {
  const clean = paths.filter((p) => typeof p === 'string' && p.trim()).slice(0, 100);
  if (clean.length === 0) return {};
  try {
    const batch = await apiRequest<{ urls: Record<string, string> }>('/api/storage/signed-read-batch', {
      method: 'POST',
      body: JSON.stringify({ bucket: 'reels', paths: clean }),
    });
    return batch.urls || {};
  } catch {
    return {};
  }
}

export async function removeStorageFiles(
  bucket: 'course-videos' | 'course-files' | 'reels' | 'course-images' | 'teacher-images',
  paths: string[],
  courseId?: string,
): Promise<void> {
  const clean = paths.filter((p) => typeof p === 'string' && p.trim());
  if (clean.length === 0) return;
  try {
    await apiRequest('/api/storage/remove', {
      method: 'POST',
      body: JSON.stringify({ bucket, paths: clean, courseId }),
    });
  } catch (err) {
    if (bucket !== 'course-files') throw err;
    const sb = await getSupabase();
    if (!sb) throw err;
    const { error } = await sb.storage.from(bucket).remove(clean);
    if (error) throw new Error(error.message);
  }
}

// ----------------------------------------------------------------------------
// Teachers & Courses
// ----------------------------------------------------------------------------
export async function listTeachers(includeInactive = false): Promise<TeacherRecord[]> {
  const sb = await getSupabase();
  if (!sb) return [];
  let query = sb.from('teachers').select('*').order('created_at', { ascending: false });
  if (!includeInactive) {
    query = query.eq('is_active', true);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data || []) as TeacherRecord[];
}

export async function upsertTeacher(payload: {
  id?: string;
  user_id?: string | null;
  name: string;
  bio: string;
  is_active?: boolean;
  avatarFile?: File | Blob | null;
  removeAvatar?: boolean;
  existingAvatarPath?: string | null;
}): Promise<TeacherRecord> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const teacherId = payload.id || crypto.randomUUID();
  let avatar_path = payload.removeAvatar ? null : payload.existingAvatarPath || null;
  let avatar_url: string | null = null;

  if (payload.removeAvatar && payload.existingAvatarPath) {
    await removeStorageFiles('teacher-images', [payload.existingAvatarPath]).catch(() => {});
  }

  if (payload.avatarFile) {
    const ext = sanitizeExt((payload.avatarFile as File).name || 'avatar.jpg', 'jpg');
    const path = `teachers/${teacherId}/avatar_${Date.now()}.${ext}`;
    const uploaded = await uploadProtectedFile('teacher-images', path, payload.avatarFile);
    avatar_path = uploaded.path;
    avatar_url = uploaded.publicUrl;
  }

  const row: Record<string, unknown> = {
    id: teacherId,
    name: payload.name.trim(),
    bio: payload.bio.trim(),
    user_id: payload.user_id || null,
    is_active: payload.is_active ?? true,
    avatar_path,
  };
  if (avatar_url !== null || payload.removeAvatar) {
    row.avatar_url = avatar_url;
  }

  const { data, error } = await sb.from('teachers').upsert(row, { onConflict: 'id' }).select('*').single();
  if (error) throw new Error(error.message);

  await logAudit(payload.id ? 'update_teacher' : 'create_teacher', 'teacher', teacherId, {
    name: payload.name.trim(),
    user_id: payload.user_id || null,
  });

  return data as TeacherRecord;
}

export async function listCourses(): Promise<CourseRecord[]> {
  const sb = await getSupabase();
  if (!sb) return [];

  const [{ data: courses, error }, { data: enrollments }, { data: countsData }] = await Promise.all([
    sb
      .from('courses')
      .select('*, teacher:teachers(id, user_id, name, bio, avatar_url, is_active)')
      .order('created_at', { ascending: false }),
    sb.from('student_courses').select('course_id'),
    sb.rpc('get_course_lesson_counts'),
  ]);

  if (error) throw new Error(error.message);

  const enrolledSet = new Set<string>(
    ((enrollments || []) as Array<{ course_id: string }>).map((e) => e.course_id),
  );
  const countMap = new Map<string, { count: number; duration: number }>();
  ((countsData || []) as Array<{ course_id: string; published_lessons_count: number; total_duration: number }>).forEach(
    (row) => {
      countMap.set(row.course_id, {
        count: Number(row.published_lessons_count || 0),
        duration: Number(row.total_duration || 0),
      });
    },
  );

  return ((courses || []) as CourseRecord[]).map((c) => {
    const meta = countMap.get(c.id);
    return {
      ...c,
      published_lessons_count: meta?.count || 0,
      total_duration: meta?.duration || 0,
      is_activated: enrolledSet.has(c.id),
    };
  });
}

export async function saveCourse(payload: {
  id?: string;
  title: string;
  description: string;
  category: string;
  teacher_id: string;
  is_published: boolean;
  price?: number | null;
  old_price?: number | null;
  currency?: string | null;
  coverFile?: File | Blob | null;
  removeCover?: boolean;
  existingCoverPath?: string | null;
  createdBy: string;
}): Promise<CourseRecord & { needsPricingPatch?: boolean }> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const courseId = payload.id || crypto.randomUUID();
  let cover_path = payload.removeCover ? null : payload.existingCoverPath || null;
  let cover_url: string | null = null;

  if (payload.removeCover && payload.existingCoverPath) {
    await removeStorageFiles('course-images', [payload.existingCoverPath]).catch(() => {});
  }

  if (payload.coverFile) {
    const ext = sanitizeExt((payload.coverFile as File).name || 'cover.jpg', 'jpg');
    const path = `courses/${courseId}/cover_${Date.now()}.${ext}`;
    const uploaded = await uploadProtectedFile('course-images', path, payload.coverFile);
    cover_path = uploaded.path;
    cover_url = uploaded.publicUrl;
  }

  const normalizedPrice =
    payload.price !== undefined && payload.price !== null && Number.isFinite(Number(payload.price)) && Number(payload.price) >= 0
      ? Number(Number(payload.price).toFixed(2))
      : null;
  const normalizedOldPrice =
    payload.old_price !== undefined &&
    payload.old_price !== null &&
    Number.isFinite(Number(payload.old_price)) &&
    Number(payload.old_price) >= 0
      ? Number(Number(payload.old_price).toFixed(2))
      : null;
  const normalizedCurrency = (payload.currency || 'د.أ').trim().slice(0, 12) || 'د.أ';

  const row: Record<string, unknown> = {
    id: courseId,
    title: payload.title.trim(),
    description: payload.description.trim(),
    category: payload.category.trim() || 'عام',
    teacher_id: payload.teacher_id || null,
    is_published: Boolean(payload.is_published),
    price: normalizedPrice,
    old_price: normalizedOldPrice,
    currency: normalizedCurrency,
    cover_path,
  };
  if (!payload.id) {
    row.created_by = payload.createdBy;
  }
  if (cover_url !== null || payload.removeCover) {
    row.cover_url = cover_url;
  }

  let needsPricingPatch = false;
  let { data, error } = await sb.from('courses').upsert(row, { onConflict: 'id' }).select('*').single();
  if (
    error &&
    /price|old_price|currency/i.test(error.message || '') &&
    (/column/i.test(error.message || '') || /PGRST204/i.test(error.code || '') || /schema cache/i.test(error.message || ''))
  ) {
    needsPricingPatch = true;
    delete row.price;
    delete row.old_price;
    delete row.currency;
    const retry = await sb.from('courses').upsert(row, { onConflict: 'id' }).select('*').single();
    data = retry.data;
    error = retry.error;
  }
  if (error) throw new Error(error.message);

  await logAudit(payload.id ? 'update_course' : 'create_course', 'course', courseId, {
    title: payload.title.trim(),
    is_published: payload.is_published,
    teacher_id: payload.teacher_id,
    price: normalizedPrice,
    old_price: normalizedOldPrice,
  });

  return { ...(data as CourseRecord), needsPricingPatch };
}

export async function deleteCourse(course: CourseRecord): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const { data: lessons } = await sb.from('lessons').select('video_path').eq('course_id', course.id);
  const videoPaths = ((lessons || []) as Array<{ video_path: string | null }>)
    .map((l) => l.video_path)
    .filter((p): p is string => Boolean(p));

  if (videoPaths.length > 0) {
    await removeStorageFiles('course-videos', videoPaths, course.id).catch(() => {});
  }
  const { data: files } = await sb.from('course_files').select('file_path').eq('course_id', course.id);
  const filePaths = ((files || []) as Array<{ file_path: string | null }>)
    .map((f) => f.file_path)
    .filter((p): p is string => Boolean(p));
  if (filePaths.length > 0) {
    await removeStorageFiles('course-files', filePaths, course.id).catch(() => {});
  }
  if (course.cover_path) {
    await removeStorageFiles('course-images', [course.cover_path]).catch(() => {});
  }

  const { error } = await sb.from('courses').delete().eq('id', course.id);
  if (error) throw new Error(error.message);

  await logAudit('delete_course', 'course', course.id, { title: course.title });
}

// ----------------------------------------------------------------------------
// Lessons
// ----------------------------------------------------------------------------
export async function listLessonsForCourse(courseId: string): Promise<LessonRecord[]> {
  const sb = await getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from('lessons')
    .select('*')
    .eq('course_id', courseId)
    .order('lesson_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data || []) as LessonRecord[];
}

export async function saveLesson(payload: {
  id?: string;
  course_id: string;
  title: string;
  description: string;
  lesson_order: number;
  status: 'draft' | 'published';
  is_free?: boolean;
  videoFile?: File | Blob | null;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  duration?: number;
  width?: number;
  height?: number;
  existingVideoPath?: string | null;
  createdBy: string;
}): Promise<LessonRecord & { needsFreeLessonPatch?: boolean }> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const lessonId = payload.id || crypto.randomUUID();
  let video_path = payload.existingVideoPath || null;

  if (payload.videoFile) {
    const ext = sanitizeExt(payload.fileName || 'lesson.mp4', 'mp4');
    const storagePath = `courses/${payload.course_id}/${lessonId}_${Date.now()}.${ext}`;
    const uploaded = await uploadProtectedFile('course-videos', storagePath, payload.videoFile, payload.course_id);
    if (payload.existingVideoPath && payload.existingVideoPath !== uploaded.path) {
      await removeStorageFiles('course-videos', [payload.existingVideoPath], payload.course_id).catch(() => {});
    }
    video_path = uploaded.path;
  }

  const isFree = payload.status === 'published' && Boolean(payload.is_free);
  const row: Record<string, unknown> = {
    id: lessonId,
    course_id: payload.course_id,
    title: payload.title.trim(),
    description: payload.description.trim(),
    lesson_order: Math.max(1, Math.floor(Number(payload.lesson_order) || 1)),
    status: payload.status,
    is_free: isFree,
    video_path,
  };
  if (!payload.id) {
    row.created_by = payload.createdBy;
  }
  if (payload.videoFile) {
    row.file_name = payload.fileName || 'lesson.mp4';
    row.mime_type = payload.mimeType || 'video/mp4';
    row.file_size = payload.fileSize || payload.videoFile.size || 0;
    row.duration = Math.round(payload.duration || 0);
    row.width = Math.round(payload.width || 0);
    row.height = Math.round(payload.height || 0);
  }

  let needsFreeLessonPatch = false;
  let { data, error } = await sb.from('lessons').upsert(row, { onConflict: 'id' }).select('*').single();
  if (
    error &&
    /is_free/i.test(error.message || '') &&
    (/column/i.test(error.message || '') || /PGRST204/i.test(error.code || '') || /schema cache/i.test(error.message || ''))
  ) {
    needsFreeLessonPatch = true;
    delete row.is_free;
    const retry = await sb.from('lessons').upsert(row, { onConflict: 'id' }).select('*').single();
    data = retry.data;
    error = retry.error;
  }
  if (error) throw new Error(error.message);

  await logAudit(
    payload.id ? (payload.status === 'published' ? 'publish_lesson' : 'update_lesson') : 'create_lesson',
    'lesson',
    lessonId,
    { course_id: payload.course_id, title: payload.title.trim(), status: payload.status, is_free: isFree },
  );

  return { ...(data as LessonRecord), needsFreeLessonPatch };
}

export async function deleteLesson(lesson: LessonRecord): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  if (lesson.video_path) {
    await removeStorageFiles('course-videos', [lesson.video_path], lesson.course_id).catch(() => {});
  }
  const { error } = await sb.from('lessons').delete().eq('id', lesson.id);
  if (error) throw new Error(error.message);

  await logAudit('delete_lesson', 'lesson', lesson.id, { course_id: lesson.course_id, title: lesson.title });
}

export async function reorderLessons(courseId: string, orderedIds: string[]): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  await Promise.all(
    orderedIds.map((id, index) =>
      sb.from('lessons').update({ lesson_order: index + 1 }).eq('id', id).eq('course_id', courseId),
    ),
  );
  await logAudit('reorder_lessons', 'course', courseId, { orderedIds });
}

// ----------------------------------------------------------------------------
// Course Files (الملفات)
// ----------------------------------------------------------------------------
export async function listCourseFiles(
  courseId: string,
): Promise<{ files: CourseFileRecord[]; schemaMissing: boolean }> {
  const sb = await getSupabase();
  if (!sb) return { files: [], schemaMissing: false };
  const { data, error } = await sb
    .from('course_files')
    .select('*')
    .eq('course_id', courseId)
    .order('created_at', { ascending: false });

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (error.code === 'PGRST205' || error.code === '42P01' || msg.includes('course_files')) {
      return { files: [], schemaMissing: true };
    }
    throw new Error(error.message);
  }
  return { files: (data || []) as CourseFileRecord[], schemaMissing: false };
}

export async function saveCourseFile(payload: {
  course_id: string;
  title: string;
  description: string;
  file: File;
  createdBy: string;
}): Promise<CourseFileRecord> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const fileId = crypto.randomUUID();
  const ext = sanitizeExt(payload.file.name || 'file.bin', 'bin');
  const storagePath = `courses/${payload.course_id}/${fileId}_${Date.now()}.${ext}`;
  const uploaded = await uploadProtectedFile('course-files', storagePath, payload.file, payload.course_id);

  const row = {
    id: fileId,
    course_id: payload.course_id,
    title: payload.title.trim(),
    description: payload.description.trim(),
    file_path: uploaded.path,
    file_name: payload.file.name || `${payload.title.trim()}.${ext}`,
    mime_type: payload.file.type || 'application/octet-stream',
    file_size: payload.file.size || 0,
    created_by: payload.createdBy,
  };

  const { data, error } = await sb.from('course_files').insert(row).select('*').single();
  if (error) {
    await removeStorageFiles('course-files', [uploaded.path], payload.course_id).catch(() => {});
    throw new Error(error.message);
  }

  await logAudit('create_course_file', 'course_file', fileId, {
    course_id: payload.course_id,
    title: row.title,
    file_name: row.file_name,
  });

  return data as CourseFileRecord;
}

export async function getCourseFileSignedUrl(file: CourseFileRecord, forceDownload = false): Promise<string> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const { data, error } = await sb.storage.from('course-files').createSignedUrl(file.file_path, 3600, {
    download: forceDownload ? file.file_name : false,
  });
  if (!error && data?.signedUrl) {
    return data.signedUrl;
  }

  return getSignedReadUrl('course-files', file.file_path, file.course_id);
}

export async function deleteCourseFile(file: CourseFileRecord): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  if (file.file_path) {
    await removeStorageFiles('course-files', [file.file_path], file.course_id).catch(() => {});
  }
  const { error } = await sb.from('course_files').delete().eq('id', file.id);
  if (error) throw new Error(error.message);

  await logAudit('delete_course_file', 'course_file', file.id, {
    course_id: file.course_id,
    title: file.title,
  });
}

// ----------------------------------------------------------------------------
// Activation Codes
// ----------------------------------------------------------------------------
function generateRandomActivationCode(prefix = 'OFQ'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(8);
  crypto.getRandomValues(arr);
  const seg1 = Array.from(arr.slice(0, 4), (b) => chars[b % chars.length]).join('');
  const seg2 = Array.from(arr.slice(4, 8), (b) => chars[b % chars.length]).join('');
  const cleanPrefix = (prefix || 'OFQ').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'OFQ';
  return `${cleanPrefix}-${seg1}-${seg2}`;
}

export async function listActivationCodes(): Promise<ActivationCodeRecord[]> {
  const sb = await getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from('activation_codes')
    .select(
      '*, course:courses(id, title), creator:profiles!activation_codes_created_by_fkey(full_name, email), student:profiles!activation_codes_used_by_fkey(full_name, email)',
    )
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []) as ActivationCodeRecord[];
}

export async function createActivationCodesBatch(
  courseId: string,
  count: number,
  createdBy: string,
  customCode?: string,
  prefix = 'OFQ',
): Promise<ActivationCodeRecord[]> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const safeCount = customCode ? 1 : Math.min(Math.max(1, Math.floor(count)), 50);
  const rows: Array<{ code: string; course_id: string; status: 'unused'; created_by: string }> = [];
  const seen = new Set<string>();

  if (customCode) {
    rows.push({
      code: customCode.trim().replace(/\s+/g, '').toUpperCase(),
      course_id: courseId,
      status: 'unused',
      created_by: createdBy,
    });
  } else {
    while (rows.length < safeCount) {
      const code = generateRandomActivationCode(prefix);
      if (!seen.has(code)) {
        seen.add(code);
        rows.push({ code, course_id: courseId, status: 'unused', created_by: createdBy });
      }
    }
  }

  const { data, error } = await sb.from('activation_codes').insert(rows).select('*');
  if (error) throw new Error(error.message);

  await logAudit('create_activation_codes', 'activation_code', courseId, {
    count: rows.length,
    course_id: courseId,
  });

  return (data || []) as ActivationCodeRecord[];
}

export async function revokeActivationCode(codeId: string): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  const { error } = await sb
    .from('activation_codes')
    .update({ status: 'revoked' })
    .eq('id', codeId)
    .eq('status', 'unused');
  if (error) throw new Error(error.message);

  await logAudit('revoke_activation_code', 'activation_code', codeId, {});
}

export async function redeemActivationCode(
  code: string,
): Promise<{ ok: boolean; error?: string; course_id?: string; course_title?: string }> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  const { data, error } = await sb.rpc('redeem_activation_code', { p_code: code });
  if (error) throw new Error(error.message);
  return (data || { ok: false, error: 'تعذر التحقق من الكود.' }) as {
    ok: boolean;
    error?: string;
    course_id?: string;
    course_title?: string;
  };
}

// ----------------------------------------------------------------------------
// Reels
// ----------------------------------------------------------------------------
export async function listReels(currentUserId?: string): Promise<ReelRecord[]> {
  const sb = await getSupabase();
  if (!sb) return [];
  const [{ data: reels, error }, { data: likes }] = await Promise.all([
    sb.from('reels').select('*').order('created_at', { ascending: false }),
    sb.from('reel_likes').select('reel_id, user_id'),
  ]);
  if (error) throw new Error(error.message);

  const countMap = new Map<string, number>();
  const myLiked = new Set<string>();
  ((likes || []) as Array<{ reel_id: string; user_id: string }>).forEach((l) => {
    countMap.set(l.reel_id, (countMap.get(l.reel_id) || 0) + 1);
    if (currentUserId && l.user_id === currentUserId) {
      myLiked.add(l.reel_id);
    }
  });

  const rawReels = (reels || []) as ReelRecord[];
  const thumbPaths = rawReels
    .map((r) => r.thumbnail_path)
    .filter((p): p is string => Boolean(p));

  let thumbUrlMap: Record<string, string> = {};
  if (thumbPaths.length > 0) {
    try {
      const batch = await apiRequest<{ urls: Record<string, string> }>('/api/storage/signed-read-batch', {
        method: 'POST',
        body: JSON.stringify({ bucket: 'reels', paths: thumbPaths }),
      });
      thumbUrlMap = batch.urls || {};
    } catch {
      thumbUrlMap = {};
    }
  }

  return rawReels.map((r) => ({
    ...r,
    thumbnail_url: (r.thumbnail_path && thumbUrlMap[r.thumbnail_path]) || r.thumbnail_url || null,
    likes_count: countMap.get(r.id) || 0,
    liked_by_me: myLiked.has(r.id),
  }));
}

export async function saveReel(payload: {
  id?: string;
  title: string;
  description: string;
  authorId: string;
  authorName: string;
  videoFile?: File | Blob | null;
  thumbBlob?: Blob | null;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  duration?: number;
  width?: number;
  height?: number;
  existingVideoPath?: string;
  existingThumbPath?: string | null;
  removeThumb?: boolean;
}): Promise<ReelRecord> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');

  const reelId = payload.id || crypto.randomUUID();
  let video_path = payload.existingVideoPath || '';
  let thumbnail_path = payload.removeThumb ? null : payload.existingThumbPath || null;

  if (payload.videoFile) {
    const ext = sanitizeExt(payload.fileName || 'reel.mp4', 'mp4');
    const storagePath = `${payload.authorId}/${reelId}_${Date.now()}.${ext}`;
    const uploaded = await uploadProtectedFile('reels', storagePath, payload.videoFile);
    if (payload.existingVideoPath && payload.existingVideoPath !== uploaded.path) {
      await removeStorageFiles('reels', [payload.existingVideoPath]).catch(() => {});
    }
    video_path = uploaded.path;
  }

  if (payload.removeThumb && payload.existingThumbPath) {
    await removeStorageFiles('reels', [payload.existingThumbPath]).catch(() => {});
  }
  if (payload.thumbBlob) {
    const thumbPath = `${payload.authorId}/thumb_${reelId}_${Date.now()}.jpg`;
    const uploadedThumb = await uploadProtectedFile('reels', thumbPath, payload.thumbBlob);
    if (payload.existingThumbPath && payload.existingThumbPath !== uploadedThumb.path) {
      await removeStorageFiles('reels', [payload.existingThumbPath]).catch(() => {});
    }
    thumbnail_path = uploadedThumb.path;
  }

  const row: Record<string, unknown> = {
    id: reelId,
    title: payload.title.trim(),
    description: payload.description.trim(),
    author_name: payload.authorName.trim(),
    video_path,
    thumbnail_path,
    is_published: true,
  };
  if (!payload.id) {
    row.author_id = payload.authorId;
  }
  if (payload.videoFile) {
    row.file_name = payload.fileName || 'reel.mp4';
    row.mime_type = payload.mimeType || 'video/mp4';
    row.file_size = payload.fileSize || payload.videoFile.size || 0;
    row.duration = Math.round(payload.duration || 0);
    row.width = Math.round(payload.width || 0);
    row.height = Math.round(payload.height || 0);
  }

  const { data, error } = await sb.from('reels').upsert(row, { onConflict: 'id' }).select('*').single();
  if (error) throw new Error(error.message);

  await logAudit(payload.id ? 'update_reel' : 'create_reel', 'reel', reelId, { title: payload.title.trim() });
  return data as ReelRecord;
}

export async function deleteReel(reel: ReelRecord): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  const paths = [reel.video_path, reel.thumbnail_path].filter((p): p is string => Boolean(p));
  if (paths.length > 0) {
    await removeStorageFiles('reels', paths).catch(() => {});
  }
  const { error } = await sb.from('reels').delete().eq('id', reel.id);
  if (error) throw new Error(error.message);
  await logAudit('delete_reel', 'reel', reel.id, { title: reel.title });
}

export async function toggleReelLike(reelId: string, userId: string, currentlyLiked: boolean): Promise<boolean> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  if (currentlyLiked) {
    const { error } = await sb.from('reel_likes').delete().eq('reel_id', reelId).eq('user_id', userId);
    if (error) throw new Error(error.message);
    return false;
  } else {
    const { error } = await sb.from('reel_likes').insert({ reel_id: reelId, user_id: userId });
    if (error) throw new Error(error.message);
    return true;
  }
}

// ----------------------------------------------------------------------------
// Study Progress & Support
// ----------------------------------------------------------------------------
export async function listMyStudyProgress(studentId: string): Promise<StudyProgressRecord[]> {
  const sb = await getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from('study_progress')
    .select('*')
    .eq('student_id', studentId)
    .order('study_date', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []) as StudyProgressRecord[];
}

export async function recordStudyHeartbeat(
  courseId: string,
  lessonId: string,
  deltaSeconds: number,
  positionSeconds: number,
  completed: boolean,
): Promise<void> {
  const sb = await getSupabase();
  if (!sb) return;
  await sb.rpc('record_study_heartbeat', {
    p_course_id: courseId,
    p_lesson_id: lessonId,
    p_delta_seconds: Math.round(deltaSeconds),
    p_position_seconds: Math.round(positionSeconds),
    p_completed: Boolean(completed),
  });
}

export async function listSupportRequests(): Promise<SupportRequestRecord[]> {
  const sb = await getSupabase();
  if (!sb) return [];
  const [{ data: requests, error }, { data: notes }] = await Promise.all([
    sb
      .from('support_requests')
      .select('*, student:profiles!support_requests_student_id_fkey(id, full_name, email)')
      .order('updated_at', { ascending: false }),
    sb
      .from('support_notes')
      .select('*, author:profiles!support_notes_author_id_fkey(full_name, role)')
      .order('created_at', { ascending: true }),
  ]);
  if (error) throw new Error(error.message);

  const notesMap = new Map<string, SupportNoteRecord[]>();
  ((notes || []) as SupportNoteRecord[]).forEach((n) => {
    const arr = notesMap.get(n.request_id) || [];
    arr.push(n);
    notesMap.set(n.request_id, arr);
  });

  return ((requests || []) as SupportRequestRecord[]).map((r) => ({
    ...r,
    notes: notesMap.get(r.id) || [],
  }));
}

export async function createSupportRequest(studentId: string, subject: string, message: string): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  const { error } = await sb.from('support_requests').insert({
    student_id: studentId,
    subject: subject.trim(),
    message: message.trim(),
    status: 'new',
  });
  if (error) throw new Error(error.message);
  await logAudit('create_support_request', 'support_request', null, { subject: subject.trim() });
}

export async function updateSupportStatus(
  requestId: string,
  status: 'new' | 'in_progress' | 'resolved',
): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  const { error } = await sb.from('support_requests').update({ status }).eq('id', requestId);
  if (error) throw new Error(error.message);
  await logAudit('update_support_status', 'support_request', requestId, { status });
}

export async function addSupportNote(
  requestId: string,
  authorId: string,
  note: string,
  isInternal = false,
): Promise<void> {
  const sb = await getSupabase();
  if (!sb) throw new Error('Supabase غير مهيأ.');
  const { error } = await sb.from('support_notes').insert({
    request_id: requestId,
    author_id: authorId,
    note: note.trim(),
    is_internal: isInternal,
  });
  if (error) throw new Error(error.message);
  await logAudit('add_support_note', 'support_request', requestId, { is_internal: isInternal });
}

// ----------------------------------------------------------------------------
// Server-Backed Admin & Supervisor APIs
// ----------------------------------------------------------------------------
export async function adminListUsers(): Promise<ProfileRecord[]> {
  const res = await apiRequest<{ users: ProfileRecord[] }>('/api/admin/users');
  return res.users;
}

export async function adminCreateUser(payload: {
  email: string;
  password: string;
  fullName: string;
  role: UserRole;
  sendResetLink?: boolean;
  teacherBio?: string;
}): Promise<{ user: ProfileRecord; recoveryLink: string | null }> {
  return apiRequest('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function adminUpdateUser(
  userId: string,
  payload: { fullName?: string; role?: UserRole; isActive?: boolean; password?: string },
): Promise<{ user: ProfileRecord }> {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function adminDeleteUser(userId: string): Promise<void> {
  await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}

export async function adminSendResetLink(userId: string): Promise<{ recoveryLink: string | null; email: string }> {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/send-reset`, { method: 'POST' });
}

export async function adminListAuditLogs(): Promise<AuditLogRecord[]> {
  const res = await apiRequest<{ logs: AuditLogRecord[] }>('/api/admin/audit-logs');
  return res.logs;
}

export async function supervisorListStudents(): Promise<ProfileRecord[]> {
  const res = await apiRequest<{ students: ProfileRecord[] }>('/api/supervisor/students');
  return res.students;
}

export async function supervisorCreateStudent(payload: {
  email: string;
  password: string;
  fullName: string;
}): Promise<{ student: ProfileRecord }> {
  return apiRequest('/api/supervisor/students', {
    method: 'POST',
    body: JSON.stringify({ ...payload, role: 'student' }),
  });
}

export async function supervisorUpdateStudent(
  studentId: string,
  payload: { fullName?: string; isActive?: boolean; password?: string },
): Promise<{ student: ProfileRecord }> {
  return apiRequest(`/api/supervisor/students/${encodeURIComponent(studentId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function supervisorSendStudentReset(
  studentId: string,
): Promise<{ recoveryLink: string | null; email: string }> {
  return apiRequest(`/api/supervisor/students/${encodeURIComponent(studentId)}/reset-password`, {
    method: 'POST',
  });
}

// ----------------------------------------------------------------------------
// Local IndexedDB + localStorage Inspection & Migration to Supabase
// ----------------------------------------------------------------------------
interface LocalCourseRaw {
  id: string;
  title: string;
  instructor: string;
  description?: string;
  category?: string;
  thumbnailUrl?: string;
}

interface LocalLessonRaw {
  id: string;
  courseId: string;
  order?: number;
  title: string;
  description?: string;
  videoId?: string;
}

interface LocalVideoRaw {
  id: string;
  title: string;
  authorName?: string;
  description?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  duration?: number;
  width?: number;
  height?: number;
  source?: string;
  mediaMode?: string;
  opfsKey?: string;
  blob?: Blob;
  thumbnailBlob?: Blob;
}

export interface LocalDataSummary {
  coursesCount: number;
  lessonsCount: number;
  reelsCount: number;
  hasAny: boolean;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

async function readLocalIndexedDbVideos(): Promise<Map<string, LocalVideoRaw>> {
  const map = new Map<string, LocalVideoRaw>();
  if (typeof indexedDB === 'undefined') return map;

  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('ofoq_educational_videos_db');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!db.objectStoreNames.contains('videos')) {
      db.close();
      return map;
    }
    const items = await new Promise<LocalVideoRaw[]>((resolve, reject) => {
      const tx = db.transaction('videos', 'readonly');
      const store = tx.objectStore('videos');
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result || []) as LocalVideoRaw[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    items.forEach((v) => map.set(v.id, v));
  } catch {
    // No local IndexedDB store yet
  }
  return map;
}

async function resolveLocalVideoBlob(item: LocalVideoRaw): Promise<Blob | null> {
  if (item.blob instanceof Blob && item.blob.size > 0) return item.blob;
  if (item.mediaMode === 'opfs' && item.opfsKey && navigator.storage?.getDirectory) {
    try {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('ofoq_videos');
      const handle = await dir.getFileHandle(item.opfsKey);
      return await handle.getFile();
    } catch {
      return null;
    }
  }
  return null;
}

export async function inspectLocalLegacyData(): Promise<LocalDataSummary> {
  const courses = readLocalJson<LocalCourseRaw[]>('ofoq_courses_v1', []);
  const lessons = readLocalJson<LocalLessonRaw[]>('ofoq_lessons_v1', []);
  const videos = await readLocalIndexedDbVideos();
  let reelsCount = 0;
  videos.forEach((v) => {
    if (v.source !== 'lesson') reelsCount += 1;
  });
  return {
    coursesCount: courses.length,
    lessonsCount: lessons.length,
    reelsCount,
    hasAny: courses.length > 0 || lessons.length > 0 || reelsCount > 0,
  };
}

export async function migrateLocalDataToSupabase(
  adminId: string,
  onProgress: (msg: string) => void,
): Promise<{ courses: number; lessons: number; reels: number }> {
  const localCourses = readLocalJson<LocalCourseRaw[]>('ofoq_courses_v1', []);
  const localLessons = readLocalJson<LocalLessonRaw[]>('ofoq_lessons_v1', []);
  const localVideos = await readLocalIndexedDbVideos();

  const existingTeachers = await listTeachers(true);
  const teacherByName = new Map<string, TeacherRecord>();
  existingTeachers.forEach((t) => teacherByName.set(t.name.trim(), t));

  const courseIdMap = new Map<string, string>();
  let migratedCourses = 0;
  let migratedLessons = 0;
  let migratedReels = 0;

  for (const lc of localCourses) {
    onProgress(`جاري ترحيل دورة: ${lc.title}...`);
    const tName = (lc.instructor || 'أستاذ المنصة').trim();
    let teacher = teacherByName.get(tName);
    if (!teacher) {
      teacher = await upsertTeacher({
        name: tName,
        bio: 'تم الترحيل من البيانات المحلية للمنصة.',
        is_active: true,
      });
      teacherByName.set(tName, teacher);
    }

    const createdCourse = await saveCourse({
      title: lc.title || 'دورة بدون عنوان',
      description: lc.description || '',
      category: lc.category || 'عام',
      teacher_id: teacher.id,
      is_published: true,
      createdBy: adminId,
    });
    courseIdMap.set(lc.id, createdCourse.id);
    migratedCourses += 1;
  }

  for (const ll of localLessons) {
    const newCourseId = courseIdMap.get(ll.courseId);
    if (!newCourseId) continue;
    onProgress(`جاري ترحيل درس: ${ll.title}...`);
    const vMeta = ll.videoId ? localVideos.get(ll.videoId) : undefined;
    const blob = vMeta ? await resolveLocalVideoBlob(vMeta) : null;

    await saveLesson({
      course_id: newCourseId,
      title: ll.title || 'درس',
      description: ll.description || '',
      lesson_order: ll.order || 1,
      status: 'published',
      videoFile: blob,
      fileName: vMeta?.fileName || 'lesson.mp4',
      mimeType: vMeta?.mimeType || 'video/mp4',
      fileSize: blob ? blob.size : 0,
      duration: vMeta?.duration || 0,
      width: vMeta?.width || 0,
      height: vMeta?.height || 0,
      createdBy: adminId,
    });
    migratedLessons += 1;
  }

  for (const lv of localVideos.values()) {
    if (lv.source === 'lesson') continue;
    const blob = await resolveLocalVideoBlob(lv);
    if (!blob) continue;
    onProgress(`جاري ترحيل ريلز: ${lv.title}...`);
    await saveReel({
      title: lv.title || 'ريلز',
      description: lv.description || '',
      authorId: adminId,
      authorName: lv.authorName || 'أفق التعليمية',
      videoFile: blob,
      thumbBlob: lv.thumbnailBlob instanceof Blob ? lv.thumbnailBlob : null,
      fileName: lv.fileName || 'reel.mp4',
      mimeType: lv.mimeType || 'video/mp4',
      fileSize: blob.size,
      duration: lv.duration || 0,
      width: lv.width || 0,
      height: lv.height || 0,
    });
    migratedReels += 1;
  }

  await logAudit('migrate_local_data', 'platform', null, {
    courses: migratedCourses,
    lessons: migratedLessons,
    reels: migratedReels,
  });

  return { courses: migratedCourses, lessons: migratedLessons, reels: migratedReels };
}
