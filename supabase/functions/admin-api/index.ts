import { authUser, BUCKETS, cors, err, getAdmin, handleAdmin, handleSupervisor, isCourseTeacher, log, okPath, res, UUID } from './helpers.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  let path = new URL(req.url).pathname;
  const i = path.indexOf('/admin-api');
  path = ((i >= 0 ? path.slice(i + 10) : path) || '/').replace(/\/+$/, '') || '/';

  const sb = getAdmin();
  if (path === '/health' && req.method === 'GET') return res(req, 200, { ok: Boolean(sb), mode: 'edge-function', edgeReady: Boolean(sb) });
  if (!sb) return err(req, 503, 'المفتاح السري للدالة غير متوفر.');

  const auth = await authUser(req, sb);
  if (auth instanceof Response) return auth;
  const { profile } = auth;
  const isAdmin = profile.role === 'admin';
  const bodyOf = async () => { try { return (await req.json()) as Record<string, unknown>; } catch { return {}; } };

  if (path === '/me' && req.method === 'GET') {
    const teacher = profile.role === 'teacher' || isAdmin ? (await sb.from('teachers').select('*').eq('user_id', profile.id).maybeSingle()).data || null : null;
    return res(req, 200, { profile, teacher });
  }

  const adminRes = await handleAdmin(path, req, sb, profile, bodyOf);
  if (adminRes) return adminRes;

  const supRes = await handleSupervisor(path, req, sb, profile, bodyOf);
  if (supRes) return supRes;

  if (path === '/storage/signed-read' && req.method === 'POST') {
    const { bucket, path: fp, courseId, lessonId } = await bodyOf();
    if (!okPath(fp)) return err(req, 400, 'مسار غير صالح.');
    if (bucket === 'course-videos' || bucket === 'course-files') {
      if (typeof courseId !== 'string' || !UUID.test(courseId) || !fp.startsWith(`courses/${courseId}/`)) return err(req, 403, 'مسار الدورة غير صالح.');
      let ok =
        isAdmin ||
        profile.role === 'supervisor' ||
        (profile.role === 'teacher' && await isCourseTeacher(sb, profile.id, courseId));
      if (!ok) {
        const { data: en } = await sb.from('student_courses').select('id').eq('student_id', profile.id).eq('course_id', courseId).maybeSingle();
        if (en) {
          if (bucket === 'course-videos' && typeof lessonId === 'string' && UUID.test(lessonId)) {
            const { data: lr } = await sb.from('lessons').select('status, video_path').eq('id', lessonId).eq('course_id', courseId).maybeSingle();
            ok = Boolean(lr && lr.status === 'published' && lr.video_path === fp);
          } else ok = true;
        } else if (bucket === 'course-videos' && typeof lessonId === 'string' && UUID.test(lessonId)) {
          const { data: lr } = await sb.from('lessons').select('status, is_free, video_path').eq('id', lessonId).eq('course_id', courseId).maybeSingle();
          ok = Boolean(lr && lr.status === 'published' && lr.is_free === true && lr.video_path === fp);
        }
      }
      if (!ok) return err(req, 403, 'الدورة غير مفعّلة.');
      const { data, error } = await sb.storage.from(bucket).createSignedUrl(fp, 3600);
      return error || !data?.signedUrl ? err(req, 404, 'غير موجود.') : res(req, 200, { signedUrl: data.signedUrl });
    }
    if (bucket === 'reels') {
      const { data, error } = await sb.storage.from('reels').createSignedUrl(fp, 3600);
      return error || !data?.signedUrl ? err(req, 404, 'غير موجود.') : res(req, 200, { signedUrl: data.signedUrl });
    }
    return err(req, 400, 'حاوية غير مدعومة.');
  }

  if (path === '/storage/signed-read-batch' && req.method === 'POST') {
    const b = await bodyOf();
    if (b.bucket !== 'reels' || !Array.isArray(b.paths)) return err(req, 400, 'طلب غير صالح.');
    const paths = b.paths.filter(okPath).slice(0, 100);
    if (!paths.length) return res(req, 200, { urls: {} });
    const { data, error } = await sb.storage.from('reels').createSignedUrls(paths, 3600);
    const urls: Record<string, string> = {};
    if (!error && data) data.forEach((x) => { if (x.path && x.signedUrl) urls[x.path] = x.signedUrl; });
    return res(req, 200, { urls });
  }

  if (path === '/storage/signed-upload' && req.method === 'POST') {
    const { bucket, path: fp, courseId } = await bodyOf();
    if (typeof bucket !== 'string' || !BUCKETS.has(bucket) || !okPath(fp)) return err(req, 400, 'مسار غير صالح.');
    let ok = false;
    if (bucket === 'course-images' || bucket === 'teacher-images') ok = isAdmin;
    else if ((bucket === 'course-videos' || bucket === 'course-files') && typeof courseId === 'string' && UUID.test(courseId) && fp.startsWith(`courses/${courseId}/`)) {
      ok = isAdmin || (profile.role === 'teacher' && await isCourseTeacher(sb, profile.id, courseId));
    } else if (bucket === 'reels') {
      ok = isAdmin || ((profile.role === 'supervisor' || profile.role === 'teacher') && fp.startsWith(`${profile.id}/`));
    }
    if (!ok) return err(req, 403, 'غير مصرح بالرفع.');
    const { data, error } = await sb.storage.from(bucket).createSignedUploadUrl(fp);
    return error || !data ? err(req, 500, 'تعذر الرفع.') : res(req, 200, { signedUrl: data.signedUrl, token: data.token, path: data.path });
  }

  if (path === '/storage/remove' && req.method === 'POST') {
    const { bucket, paths, courseId } = await bodyOf();
    if (typeof bucket !== 'string' || !BUCKETS.has(bucket) || !Array.isArray(paths) || !paths.length || !paths.every(okPath)) return err(req, 400, 'بيانات غير صالحة.');
    let ok = isAdmin;
    if (!ok && (bucket === 'course-videos' || bucket === 'course-files') && typeof courseId === 'string' && UUID.test(courseId) && profile.role === 'teacher' && paths.every((p) => p.startsWith(`courses/${courseId}/`))) {
      ok = await isCourseTeacher(sb, profile.id, courseId);
    } else if (!ok && bucket === 'reels' && (profile.role === 'teacher' || profile.role === 'supervisor')) {
      ok = paths.every((p) => p.startsWith(`${profile.id}/`));
    }
    if (!ok) return err(req, 403, 'غير مصرح بالحذف.');
    const { error } = await sb.storage.from(bucket).remove(paths);
    return error ? err(req, 500, 'تعذر الحذف.') : res(req, 200, { ok: true });
  }

  if (path === '/audit' && req.method === 'POST') {
    const b = await bodyOf();
    if (typeof b.action !== 'string' || typeof b.targetType !== 'string') return err(req, 400, 'بيانات ناقصة.');
    await log(sb, profile.id, b.action.slice(0, 80), b.targetType.slice(0, 60), typeof b.targetId === 'string' ? b.targetId.slice(0, 120) : null, b.details && typeof b.details === 'object' ? (b.details as Record<string, unknown>) : {});
    return res(req, 200, { ok: true });
  }

  return err(req, 404, 'المسار غير موجود.');
});
