-- ============================================================================
-- منصة أفق التعليمية (Ofoq Educational Platform) — Complete Supabase Schema,
-- Security Triggers, Atomic RPCs, Table RLS & Storage RLS
-- نفّذ هذا الملف بالكامل داخل: Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. الجداول الأساسية (Core Tables)
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  full_name text not null default '',
  role text not null default 'student' check (role in ('admin', 'supervisor', 'teacher', 'student')),
  is_active boolean not null default true,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- جدول إعدادات التهيئة الأمنية الداخلية (مقفل بالكامل عن الواجهة — للنظام والخادم فقط)
create table if not exists public.platform_security_settings (
  id integer primary key default 1 check (id = 1),
  primary_admin_email text not null default 'abood@gmail.com',
  bootstrap_enabled boolean not null default true,
  primary_admin_user_id uuid references auth.users(id) on delete set null,
  bootstrapped_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.platform_security_settings (id, primary_admin_email, bootstrap_enabled)
values (1, 'abood@gmail.com', true)
on conflict (id) do nothing;

create table if not exists public.teachers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles(id) on delete set null,
  name text not null,
  bio text not null default '',
  avatar_path text,
  avatar_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  category text not null default 'عام',
  cover_path text,
  cover_url text,
  teacher_id uuid references public.teachers(id) on delete set null,
  is_published boolean not null default false,
  price numeric(10,2) check (price is null or price >= 0),
  old_price numeric(10,2) check (old_price is null or old_price >= 0),
  currency text not null default 'د.أ',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null,
  description text not null default '',
  lesson_order integer not null default 1 check (lesson_order >= 1),
  video_path text,
  file_name text,
  mime_type text,
  file_size bigint not null default 0 check (file_size >= 0),
  duration integer not null default 0 check (duration >= 0),
  width integer not null default 0 check (width >= 0),
  height integer not null default 0 check (height >= 0),
  status text not null default 'published' check (status in ('draft', 'published')),
  is_free boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.activation_codes (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  course_id uuid not null references public.courses(id) on delete cascade,
  status text not null default 'unused' check (status in ('unused', 'used', 'revoked')),
  created_by uuid references public.profiles(id) on delete set null,
  used_by uuid references public.profiles(id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.student_courses (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  activation_code_id uuid references public.activation_codes(id) on delete set null,
  activated_at timestamptz not null default now(),
  unique (student_id, course_id)
);

create table if not exists public.reels (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null default '',
  video_path text not null,
  thumbnail_path text,
  thumbnail_url text,
  file_name text,
  mime_type text,
  file_size bigint not null default 0 check (file_size >= 0),
  duration integer not null default 0 check (duration >= 0),
  width integer not null default 0 check (width >= 0),
  height integer not null default 0 check (height >= 0),
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.reel_likes (
  id uuid primary key default gen_random_uuid(),
  reel_id uuid not null references public.reels(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (reel_id, user_id)
);

create table if not exists public.study_progress (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  study_date date not null default current_date,
  watched_seconds integer not null default 0 check (watched_seconds >= 0),
  last_position_seconds integer not null default 0 check (last_position_seconds >= 0),
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (student_id, lesson_id, study_date)
);

create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null,
  message text not null,
  status text not null default 'new' check (status in ('new', 'in_progress', 'resolved')),
  assigned_to uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_notes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.support_requests(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  note text not null,
  is_internal boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.course_files (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null,
  description text not null default '',
  file_path text not null,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  file_size bigint not null default 0 check (file_size >= 0),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_courses_teacher on public.courses(teacher_id);
create index if not exists idx_lessons_course_order on public.lessons(course_id, lesson_order);
create index if not exists idx_course_files_course on public.course_files(course_id, created_at desc);
create index if not exists idx_activation_codes_course on public.activation_codes(course_id);
create index if not exists idx_activation_codes_code on public.activation_codes(code);
create index if not exists idx_student_courses_student on public.student_courses(student_id);
create index if not exists idx_study_progress_student_date on public.study_progress(student_id, study_date);
create index if not exists idx_support_requests_student on public.support_requests(student_id);
create index if not exists idx_support_notes_request on public.support_notes(request_id);
create index if not exists idx_audit_logs_created on public.audit_logs(created_at desc);

-- ----------------------------------------------------------------------------
-- 2. الدوال الأمنية والمساعدة (Security Helper Functions)
-- ----------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid() and is_active = true
  );
$$;

create or replace function public.get_my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and is_active = true limit 1;
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and is_active = true
  );
$$;

create or replace function public.is_supervisor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid() and role = 'supervisor' and is_active = true
  );
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'supervisor') and is_active = true
  );
$$;

create or replace function public.safe_uuid(p_text text)
returns uuid
language sql
immutable
as $$
  select case
    when p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then p_text::uuid
    else null
  end;
$$;

create or replace function public.is_teacher_of_course(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1
    from public.courses c
    join public.teachers t on t.id = c.teacher_id
    join public.profiles p on p.id = t.user_id
    where c.id = p_course_id
      and t.user_id = auth.uid()
      and t.is_active = true
      and p.role = 'teacher'
      and p.is_active = true
  );
$$;

create or replace function public.is_student_enrolled(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1
    from public.student_courses sc
    join public.profiles p on p.id = sc.student_id
    where sc.course_id = p_course_id
      and sc.student_id = auth.uid()
      and p.is_active = true
  );
$$;

-- ----------------------------------------------------------------------------
-- 3. حماية الصلاحيات والتهيئة الموثوقة للمسؤول الرئيسي المؤقت
-- ----------------------------------------------------------------------------

-- تهيئة موثوقة لمرة واحدة فقط في قاعدة البيانات للحساب المصرّح به بعد تأكيد البريد
-- لا تُمنح صلاحية Admin تلقائياً بعد إتمام التهيئة الأولية أو إذا وُجد مسؤول مسبقاً
create or replace function public.try_claim_initial_admin(p_user_id uuid, p_email text, p_confirmed_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.platform_security_settings%rowtype;
  v_has_other_admin boolean;
begin
  if p_user_id is null or p_confirmed_at is null then
    return false;
  end if;

  select * into v_settings
  from public.platform_security_settings
  where id = 1
  for update;

  if not found or v_settings.bootstrap_enabled = false or v_settings.primary_admin_user_id is not null then
    return false;
  end if;

  if lower(coalesce(p_email, '')) <> lower(v_settings.primary_admin_email) then
    return false;
  end if;

  select exists(
    select 1 from public.profiles where role = 'admin' and id <> p_user_id
  ) into v_has_other_admin;

  if v_has_other_admin then
    update public.platform_security_settings
    set bootstrap_enabled = false, updated_at = now()
    where id = 1;
    return false;
  end if;

  update public.platform_security_settings
  set bootstrap_enabled = false,
      primary_admin_user_id = p_user_id,
      bootstrapped_at = now(),
      updated_at = now()
  where id = 1;

  update public.profiles
  set role = 'admin',
      is_active = true,
      updated_at = now()
  where id = p_user_id and role <> 'admin';

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (
    case when exists(select 1 from public.profiles where id = p_user_id) then p_user_id else null end,
    'bootstrap_primary_admin',
    'profile',
    p_user_id::text,
    jsonb_build_object('email', lower(p_email), 'method', 'trusted_db_one_time_bootstrap')
  );

  return true;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_name text;
begin
  v_user_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(coalesce(new.email, 'مستخدم'), '@', 1)
  );

  -- أي تسجيل جديد من الواجهة يبدأ بدور student دائماً، ولا يتم الترويج إلا عبر آلية التهيئة الموثوقة لمرة واحدة بعد تأكيد البريد
  insert into public.profiles (id, email, full_name, role, is_active)
  values (new.id, lower(coalesce(new.email, '')), v_user_name, 'student', true)
  on conflict (id) do update
    set email = excluded.email,
        full_name = case when public.profiles.full_name = '' then excluded.full_name else public.profiles.full_name end;

  if new.email_confirmed_at is not null then
    perform public.try_claim_initial_admin(new.id, new.email, new.email_confirmed_at);
  end if;

  return new;
end;
$$;

create or replace function public.handle_user_email_confirmed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    if public.try_claim_initial_admin(new.id, new.email, new.email_confirmed_at) then
      update public.profiles
      set role = 'admin', updated_at = now()
      where id = new.id and role <> 'admin';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row execute function public.handle_user_email_confirmed();

-- دالة إدارية موثوقة لتعيين المسؤول الرئيسي من SQL Editor أو من الخادم الآمن فقط (محظورة عن الواجهة)
create or replace function public.assign_primary_admin_trusted(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user auth.users%rowtype;
begin
  if auth.uid() is not null then
    raise exception 'غير مصرح باستدعاء هذه الدالة من الواجهة الأمامية.';
  end if;

  select * into v_user
  from auth.users
  where lower(email) = lower(trim(coalesce(p_email, '')))
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'المستخدم غير موجود في auth.users');
  end if;

  if v_user.email_confirmed_at is null then
    return jsonb_build_object('ok', false, 'error', 'يجب تأكيد البريد الإلكتروني أولاً قبل منح صلاحية المسؤول.');
  end if;

  insert into public.profiles (id, email, full_name, role, is_active)
  values (
    v_user.id,
    lower(v_user.email),
    coalesce(nullif(trim(v_user.raw_user_meta_data ->> 'full_name'), ''), split_part(v_user.email, '@', 1)),
    'admin',
    true
  )
  on conflict (id) do update
    set role = 'admin', is_active = true, updated_at = now();

  update public.platform_security_settings
  set primary_admin_email = lower(v_user.email),
      primary_admin_user_id = v_user.id,
      bootstrap_enabled = false,
      bootstrapped_at = coalesce(bootstrapped_at, now()),
      updated_at = now()
  where id = 1;

  return jsonb_build_object('ok', true, 'admin_user_id', v_user.id, 'email', lower(v_user.email));
end;
$$;

-- حارس لمنع تصعيد الصلاحيات أو تغيير البريد أو المعرف عبر طلبات المتصفح المباشرة
create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- السماح فقط لعمليات قاعدة البيانات الداخلية أو Edge Function (service_role حيث auth.uid() is null) أو المسؤول الرئيسي الفعلي
  if auth.uid() is not null and not public.is_admin() then
    if new.id is distinct from old.id then
      raise exception 'غير مصرح بتغيير معرف الحساب.';
    end if;
    if new.email is distinct from old.email then
      raise exception 'غير مصرح بتغيير البريد الإلكتروني مباشرة.';
    end if;
    if new.role is distinct from old.role then
      raise exception 'غير مصرح بتغيير نوع الحساب من طرف المستخدم.';
    end if;
    if new.is_active is distinct from old.is_active and not (public.is_supervisor() and old.role = 'student') then
      raise exception 'غير مصرح بتعطيل أو تفعيل الحساب.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_role_guard on public.profiles;
create trigger trg_profiles_role_guard
  before update on public.profiles
  for each row execute function public.prevent_role_self_escalation();

-- تحديث updated_at تلقائياً
do $$
declare
  tbl text;
begin
  foreach tbl in array array['profiles', 'teachers', 'courses', 'lessons', 'course_files', 'reels', 'study_progress', 'support_requests']
  loop
    execute format('drop trigger if exists trg_%I_updated on public.%I', tbl, tbl);
    execute format('create trigger trg_%I_updated before update on public.%I for each row execute function public.touch_updated_at()', tbl, tbl);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 4. الدوال الذرية (RPCs): تفعيل الأكواد، التقدم الدراسي، وملخص الدورات
-- ----------------------------------------------------------------------------

create or replace function public.redeem_activation_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_normalized text;
  v_code_row public.activation_codes%rowtype;
  v_course_row public.courses%rowtype;
  v_profile public.profiles%rowtype;
begin
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'يجب تسجيل الدخول أولاً لتفعيل الدورة.');
  end if;

  select * into v_profile from public.profiles where id = v_user_id;
  if not found or v_profile.is_active = false then
    return jsonb_build_object('ok', false, 'error', 'حسابك معطّل حالياً أو غير مكتمل. يرجى التواصل مع المشرف.');
  end if;

  v_normalized := upper(regexp_replace(trim(coalesce(p_code, '')), '\s+', '', 'g'));
  if v_normalized = '' then
    return jsonb_build_object('ok', false, 'error', 'يرجى إدخال كود التفعيل أولاً.');
  end if;

  -- قفل الصف ذرياً لمنع استخدام نفس الكود بالتزامن
  select * into v_code_row
  from public.activation_codes
  where upper(regexp_replace(code, '\s+', '', 'g')) = v_normalized
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'كود التفعيل غير صحيح أو غير موجود.');
  end if;

  if v_code_row.status = 'revoked' then
    return jsonb_build_object('ok', false, 'error', 'هذا الكود ملغى ولا يمكن استخدامه.');
  end if;

  if v_code_row.status = 'used' then
    return jsonb_build_object('ok', false, 'error', 'هذا الكود مستخدم مسبقاً ولا يمكن استخدامه مرة أخرى.');
  end if;

  select * into v_course_row from public.courses where id = v_code_row.course_id;
  if not found or v_course_row.is_published = false then
    return jsonb_build_object('ok', false, 'error', 'الدورة المرتبطة بهذا الكود غير متاحة حالياً.');
  end if;

  if exists(
    select 1 from public.student_courses
    where student_id = v_user_id and course_id = v_code_row.course_id
  ) then
    return jsonb_build_object('ok', false, 'error', 'هذه الدورة مفعّلة لديك مسبقاً ولا يمكن استخدام كود آخر لها.');
  end if;

  update public.activation_codes
  set status = 'used',
      used_by = v_user_id,
      used_at = now()
  where id = v_code_row.id and status = 'unused';

  insert into public.student_courses (student_id, course_id, activation_code_id)
  values (v_user_id, v_code_row.course_id, v_code_row.id);

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (
    v_user_id,
    'redeem_activation_code',
    'activation_code',
    v_code_row.id::text,
    jsonb_build_object('code', v_code_row.code, 'course_id', v_code_row.course_id, 'course_title', v_course_row.title)
  );

  return jsonb_build_object(
    'ok', true,
    'course_id', v_course_row.id,
    'course_title', v_course_row.title
  );
end;
$$;

create or replace function public.record_study_heartbeat(
  p_course_id uuid,
  p_lesson_id uuid,
  p_delta_seconds integer,
  p_position_seconds integer default 0,
  p_completed boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_safe_delta integer := greatest(0, least(coalesce(p_delta_seconds, 0), 120));
  v_lesson_exists boolean;
begin
  if v_user_id is null or not public.is_active_user() then
    return;
  end if;

  if not (public.is_student_enrolled(p_course_id) or public.is_teacher_of_course(p_course_id) or public.is_staff()) then
    raise exception 'غير مصرح بتسجيل تقدم هذه الدورة.';
  end if;

  select exists(
    select 1 from public.lessons
    where id = p_lesson_id
      and course_id = p_course_id
      and (status = 'published' or public.is_teacher_of_course(p_course_id) or public.is_staff())
  ) into v_lesson_exists;

  if not v_lesson_exists then
    raise exception 'الدرس غير مرتبط بهذه الدورة أو غير منشور.';
  end if;

  insert into public.study_progress (
    student_id, course_id, lesson_id, study_date, watched_seconds, last_position_seconds, completed
  )
  values (
    v_user_id, p_course_id, p_lesson_id, current_date, v_safe_delta, greatest(0, coalesce(p_position_seconds, 0)), coalesce(p_completed, false)
  )
  on conflict (student_id, lesson_id, study_date)
  do update set
    watched_seconds = public.study_progress.watched_seconds + v_safe_delta,
    last_position_seconds = greatest(0, coalesce(p_position_seconds, 0)),
    completed = public.study_progress.completed or coalesce(p_completed, false),
    updated_at = now();
end;
$$;

-- دالة آمنة تعيد عدد الدروس المنشورة لكل دورة دون كشف روابط أو تفاصيل الدروس لغير المشتركين
create or replace function public.get_course_lesson_counts()
returns table (course_id uuid, published_lessons_count bigint, total_duration bigint)
language sql
stable
security definer
set search_path = public
as $$
  select l.course_id, count(*) as published_lessons_count, coalesce(sum(l.duration), 0) as total_duration
  from public.lessons l
  join public.courses c on c.id = l.course_id
  where public.is_active_user()
    and l.status = 'published'
    and (c.is_published = true or public.is_staff() or public.is_teacher_of_course(c.id))
  group by l.course_id;
$$;

-- تقييد صلاحيات استدعاء الدوال الأمنية والحساسة
revoke all on function public.try_claim_initial_admin(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.try_claim_initial_admin(uuid, text, timestamptz) to service_role;

revoke all on function public.assign_primary_admin_trusted(text) from public, anon, authenticated;
grant execute on function public.assign_primary_admin_trusted(text) to service_role;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_email_confirmed() from public, anon, authenticated;
revoke all on function public.prevent_role_self_escalation() from public, anon, authenticated;

revoke all on function public.redeem_activation_code(text) from public, anon;
grant execute on function public.redeem_activation_code(text) to authenticated;

revoke all on function public.record_study_heartbeat(uuid, uuid, integer, integer, boolean) from public, anon;
grant execute on function public.record_study_heartbeat(uuid, uuid, integer, integer, boolean) to authenticated;

revoke all on function public.get_course_lesson_counts() from public, anon;
grant execute on function public.get_course_lesson_counts() to authenticated;

-- ----------------------------------------------------------------------------
-- 5. تفعيل Row Level Security (RLS) على جميع الجداول
-- ----------------------------------------------------------------------------

grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all routines in schema public to service_role;
grant select, insert, update, delete on public.profiles, public.teachers, public.courses, public.lessons, public.course_files, public.activation_codes, public.student_courses, public.reels, public.reel_likes, public.study_progress, public.support_requests, public.support_notes to authenticated;
grant select on public.audit_logs to authenticated;
revoke all on public.platform_security_settings from public, anon, authenticated;

alter table public.profiles enable row level security;
alter table public.platform_security_settings enable row level security;
alter table public.teachers enable row level security;
alter table public.courses enable row level security;
alter table public.lessons enable row level security;
alter table public.course_files enable row level security;
alter table public.activation_codes enable row level security;
alter table public.student_courses enable row level security;
alter table public.reels enable row level security;
alter table public.reel_likes enable row level security;
alter table public.study_progress enable row level security;
alter table public.support_requests enable row level security;
alter table public.support_notes enable row level security;
alter table public.audit_logs enable row level security;

-- ---- platform_security_settings (لا سياسات للواجهة: ممنوع القراءة/الكتابة لغير service_role) ----

-- ---- profiles ----
drop policy if exists "profiles_select_self_or_staff" on public.profiles;
create policy "profiles_select_self_or_staff" on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.is_admin()
    or (public.is_supervisor() and role = 'student')
    or (public.is_active_user() and role in ('teacher', 'supervisor'))
  );

drop policy if exists "profiles_update_self_or_admin" on public.profiles;
create policy "profiles_update_self_or_admin" on public.profiles
  for update to authenticated
  using (
    (id = auth.uid() and is_active = true)
    or public.is_admin()
    or (public.is_supervisor() and role = 'student')
  )
  with check (
    (id = auth.uid() and is_active = true)
    or public.is_admin()
    or (public.is_supervisor() and role = 'student')
  );

-- ---- teachers ----
drop policy if exists "teachers_select_authenticated" on public.teachers;
create policy "teachers_select_authenticated" on public.teachers
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_active_user() and (is_active = true or user_id = auth.uid()))
  );

drop policy if exists "teachers_admin_insert" on public.teachers;
create policy "teachers_admin_insert" on public.teachers
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists "teachers_admin_update" on public.teachers;
create policy "teachers_admin_update" on public.teachers
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "teachers_admin_delete" on public.teachers;
create policy "teachers_admin_delete" on public.teachers
  for delete to authenticated
  using (public.is_admin());

-- ---- courses ----
drop policy if exists "courses_select_policy" on public.courses;
create policy "courses_select_policy" on public.courses
  for select to authenticated
  using (
    public.is_staff()
    or public.is_teacher_of_course(id)
    or (public.is_active_user() and (is_published = true or public.is_student_enrolled(id)))
  );

drop policy if exists "courses_admin_insert" on public.courses;
create policy "courses_admin_insert" on public.courses
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists "courses_admin_update" on public.courses;
create policy "courses_admin_update" on public.courses
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "courses_admin_delete" on public.courses;
create policy "courses_admin_delete" on public.courses
  for delete to authenticated
  using (public.is_admin());

-- ---- lessons ----
drop policy if exists "lessons_select_authorized" on public.lessons;
create policy "lessons_select_authorized" on public.lessons
  for select to authenticated
  using (
    public.is_staff()
    or public.is_teacher_of_course(course_id)
    or (
      status = 'published'
      and (
        public.is_student_enrolled(course_id)
        or exists (
          select 1 from public.courses c
          where c.id = course_id and c.is_published = true
        )
      )
    )
  );

drop policy if exists "lessons_insert_admin_or_course_teacher" on public.lessons;
create policy "lessons_insert_admin_or_course_teacher" on public.lessons
  for insert to authenticated
  with check (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  );

drop policy if exists "lessons_update_admin_or_course_teacher" on public.lessons;
create policy "lessons_update_admin_or_course_teacher" on public.lessons
  for update to authenticated
  using (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  )
  with check (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  );

drop policy if exists "lessons_delete_admin_or_course_teacher" on public.lessons;
create policy "lessons_delete_admin_or_course_teacher" on public.lessons
  for delete to authenticated
  using (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  );

-- ---- course_files ----
drop policy if exists "course_files_select_authorized" on public.course_files;
create policy "course_files_select_authorized" on public.course_files
  for select to authenticated
  using (
    public.is_staff()
    or public.is_teacher_of_course(course_id)
    or public.is_student_enrolled(course_id)
  );

drop policy if exists "course_files_insert_admin_or_course_teacher" on public.course_files;
create policy "course_files_insert_admin_or_course_teacher" on public.course_files
  for insert to authenticated
  with check (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  );

drop policy if exists "course_files_update_admin_or_course_teacher" on public.course_files;
create policy "course_files_update_admin_or_course_teacher" on public.course_files
  for update to authenticated
  using (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  )
  with check (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  );

drop policy if exists "course_files_delete_admin_or_course_teacher" on public.course_files;
create policy "course_files_delete_admin_or_course_teacher" on public.course_files
  for delete to authenticated
  using (
    public.is_admin()
    or public.is_teacher_of_course(course_id)
  );

-- ---- activation_codes ----
drop policy if exists "codes_select_staff" on public.activation_codes;
create policy "codes_select_staff" on public.activation_codes
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_supervisor() and created_by = auth.uid())
  );

drop policy if exists "codes_insert_admin_or_supervisor" on public.activation_codes;
create policy "codes_insert_admin_or_supervisor" on public.activation_codes
  for insert to authenticated
  with check (
    public.is_admin()
    or (
      public.is_supervisor()
      and created_by = auth.uid()
      and status = 'unused'
      and used_by is null
      and used_at is null
      and exists(
        select 1 from public.courses c
        where c.id = activation_codes.course_id and c.is_published = true
      )
    )
  );

drop policy if exists "codes_update_admin_or_supervisor_revoke" on public.activation_codes;
create policy "codes_update_admin_or_supervisor_revoke" on public.activation_codes
  for update to authenticated
  using (
    public.is_admin()
    or (public.is_supervisor() and created_by = auth.uid() and status = 'unused')
  )
  with check (
    public.is_admin()
    or (
      public.is_supervisor()
      and created_by = auth.uid()
      and status = 'revoked'
      and used_by is null
      and used_at is null
    )
  );

drop policy if exists "codes_delete_admin" on public.activation_codes;
create policy "codes_delete_admin" on public.activation_codes
  for delete to authenticated
  using (public.is_admin());

-- ---- student_courses (الطلاب لا يضيفون أنفسهم مباشرة — التفعيل عبر الدالة الذرية redeem_activation_code فقط) ----
drop policy if exists "student_courses_select" on public.student_courses;
create policy "student_courses_select" on public.student_courses
  for select to authenticated
  using (
    (student_id = auth.uid() and public.is_active_user())
    or public.is_staff()
    or public.is_teacher_of_course(course_id)
  );

drop policy if exists "student_courses_admin_insert" on public.student_courses;
create policy "student_courses_admin_insert" on public.student_courses
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists "student_courses_admin_update" on public.student_courses;
create policy "student_courses_admin_update" on public.student_courses
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "student_courses_admin_delete" on public.student_courses;
create policy "student_courses_admin_delete" on public.student_courses
  for delete to authenticated
  using (public.is_admin());

-- ---- reels ----
drop policy if exists "reels_select_authenticated" on public.reels;
create policy "reels_select_authenticated" on public.reels
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_active_user() and (is_published = true or author_id = auth.uid()))
  );

drop policy if exists "reels_insert_authorized_creators" on public.reels;
create policy "reels_insert_authorized_creators" on public.reels
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and public.get_my_role() in ('admin', 'supervisor', 'teacher')
  );

drop policy if exists "reels_update_owner_or_admin" on public.reels;
create policy "reels_update_owner_or_admin" on public.reels
  for update to authenticated
  using (
    public.is_admin()
    or (author_id = auth.uid() and public.get_my_role() in ('supervisor', 'teacher'))
  )
  with check (
    public.is_admin()
    or (author_id = auth.uid() and public.get_my_role() in ('supervisor', 'teacher'))
  );

drop policy if exists "reels_delete_owner_or_admin" on public.reels;
create policy "reels_delete_owner_or_admin" on public.reels
  for delete to authenticated
  using (
    public.is_admin()
    or (author_id = auth.uid() and public.get_my_role() in ('supervisor', 'teacher'))
  );

-- ---- reel_likes ----
drop policy if exists "reel_likes_select" on public.reel_likes;
create policy "reel_likes_select" on public.reel_likes
  for select to authenticated
  using (public.is_active_user());

drop policy if exists "reel_likes_insert_self" on public.reel_likes;
create policy "reel_likes_insert_self" on public.reel_likes
  for insert to authenticated
  with check (user_id = auth.uid() and public.is_active_user());

drop policy if exists "reel_likes_delete_self" on public.reel_likes;
create policy "reel_likes_delete_self" on public.reel_likes
  for delete to authenticated
  using (user_id = auth.uid() and public.is_active_user());

-- ---- study_progress ----
drop policy if exists "study_progress_select" on public.study_progress;
create policy "study_progress_select" on public.study_progress
  for select to authenticated
  using (
    (student_id = auth.uid() and public.is_active_user())
    or public.is_staff()
    or public.is_teacher_of_course(course_id)
  );

drop policy if exists "study_progress_insert_enrolled" on public.study_progress;
create policy "study_progress_insert_enrolled" on public.study_progress
  for insert to authenticated
  with check (
    public.is_admin()
    or (
      student_id = auth.uid()
      and public.is_student_enrolled(course_id)
      and exists(
        select 1 from public.lessons l
        where l.id = study_progress.lesson_id
          and l.course_id = study_progress.course_id
          and l.status = 'published'
      )
    )
  );

drop policy if exists "study_progress_update_enrolled" on public.study_progress;
create policy "study_progress_update_enrolled" on public.study_progress
  for update to authenticated
  using (
    public.is_admin()
    or (student_id = auth.uid() and public.is_student_enrolled(course_id))
  )
  with check (
    public.is_admin()
    or (
      student_id = auth.uid()
      and public.is_student_enrolled(course_id)
      and exists(
        select 1 from public.lessons l
        where l.id = study_progress.lesson_id
          and l.course_id = study_progress.course_id
          and l.status = 'published'
      )
    )
  );

drop policy if exists "study_progress_delete_admin" on public.study_progress;
create policy "study_progress_delete_admin" on public.study_progress
  for delete to authenticated
  using (public.is_admin());

-- ---- support_requests ----
drop policy if exists "support_requests_select" on public.support_requests;
create policy "support_requests_select" on public.support_requests
  for select to authenticated
  using (
    (student_id = auth.uid() and public.is_active_user())
    or public.is_staff()
  );

drop policy if exists "support_requests_insert_student" on public.support_requests;
create policy "support_requests_insert_student" on public.support_requests
  for insert to authenticated
  with check (
    student_id = auth.uid()
    and public.is_active_user()
    and status = 'new'
    and assigned_to is null
  );

drop policy if exists "support_requests_update_staff" on public.support_requests;
create policy "support_requests_update_staff" on public.support_requests
  for update to authenticated
  using (public.is_staff())
  with check (public.is_staff());

drop policy if exists "support_requests_delete_admin" on public.support_requests;
create policy "support_requests_delete_admin" on public.support_requests
  for delete to authenticated
  using (public.is_admin());

-- ---- support_notes ----
drop policy if exists "support_notes_select" on public.support_notes;
create policy "support_notes_select" on public.support_notes
  for select to authenticated
  using (
    public.is_staff()
    or (
      public.is_active_user()
      and is_internal = false
      and exists(
        select 1 from public.support_requests sr
        where sr.id = support_notes.request_id and sr.student_id = auth.uid()
      )
    )
  );

drop policy if exists "support_notes_insert" on public.support_notes;
create policy "support_notes_insert" on public.support_notes
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and public.is_active_user()
    and (
      public.is_staff()
      or (
        is_internal = false
        and exists(
          select 1 from public.support_requests sr
          where sr.id = support_notes.request_id and sr.student_id = auth.uid()
        )
      )
    )
  );

-- ---- audit_logs (للقراءة للمسؤول فقط — الكتابة عبر الدوال الأمنية أو Edge Function) ----
drop policy if exists "audit_logs_admin_read" on public.audit_logs;
create policy "audit_logs_admin_read" on public.audit_logs
  for select to authenticated
  using (public.is_admin());

-- ----------------------------------------------------------------------------
-- 6. حاويات التخزين وسياساتها الآمنة (Storage Buckets & Storage RLS)
-- ----------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values
  ('course-videos', 'course-videos', false),
  ('course-files', 'course-files', false),
  ('reels', 'reels', false),
  ('course-images', 'course-images', true),
  ('teacher-images', 'teacher-images', true)
on conflict (id) do update set public = excluded.public;

-- course-videos: حاوية خاصة بالدورات (courses/{course_id}/...)
drop policy if exists "storage_course_videos_select" on storage.objects;
create policy "storage_course_videos_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'course-videos'
    and (
      public.is_staff()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and (
          public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
          or public.is_student_enrolled(public.safe_uuid((storage.foldername(name))[2]))
          or exists (
            select 1 from public.lessons l
            where l.course_id = public.safe_uuid((storage.foldername(name))[2])
              and l.video_path = name
              and l.status = 'published'
              and l.is_free = true
          )
        )
      )
    )
  );

drop policy if exists "storage_course_videos_insert" on storage.objects;
create policy "storage_course_videos_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'course-videos'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  );

drop policy if exists "storage_course_videos_update" on storage.objects;
create policy "storage_course_videos_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'course-videos'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  )
  with check (
    bucket_id = 'course-videos'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  );

drop policy if exists "storage_course_videos_delete" on storage.objects;
create policy "storage_course_videos_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'course-videos'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  );

-- course-files: حاوية خاصة بملفات الدورات (courses/{course_id}/...)
drop policy if exists "storage_course_files_select" on storage.objects;
create policy "storage_course_files_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'course-files'
    and (
      public.is_staff()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and (
          public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
          or public.is_student_enrolled(public.safe_uuid((storage.foldername(name))[2]))
        )
      )
    )
  );

drop policy if exists "storage_course_files_insert" on storage.objects;
create policy "storage_course_files_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'course-files'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  );

drop policy if exists "storage_course_files_update" on storage.objects;
create policy "storage_course_files_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'course-files'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  )
  with check (
    bucket_id = 'course-files'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  );

drop policy if exists "storage_course_files_delete" on storage.objects;
create policy "storage_course_files_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'course-files'
    and (
      public.is_admin()
      or (
        array_length(storage.foldername(name), 1) >= 2
        and (storage.foldername(name))[1] = 'courses'
        and public.safe_uuid((storage.foldername(name))[2]) is not null
        and public.is_teacher_of_course(public.safe_uuid((storage.foldername(name))[2]))
      )
    )
  );

-- reels: حاوية خاصة بالريلز ({author_id}/...)
drop policy if exists "storage_reels_select" on storage.objects;
create policy "storage_reels_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'reels' and public.is_active_user());

drop policy if exists "storage_reels_insert" on storage.objects;
create policy "storage_reels_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'reels'
    and public.get_my_role() in ('admin', 'supervisor', 'teacher')
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );

drop policy if exists "storage_reels_update" on storage.objects;
create policy "storage_reels_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'reels'
    and public.get_my_role() in ('admin', 'supervisor', 'teacher')
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  )
  with check (
    bucket_id = 'reels'
    and public.get_my_role() in ('admin', 'supervisor', 'teacher')
    and (
      public.is_admin()
      or (storage.foldername(name))[1] = auth.uid()::text
    )
  );

drop policy if exists "storage_reels_delete" on storage.objects;
create policy "storage_reels_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'reels'
    and (
      public.is_admin()
      or (
        public.get_my_role() in ('supervisor', 'teacher')
        and (storage.foldername(name))[1] = auth.uid()::text
      )
    )
  );

-- course-images & teacher-images: صور أغلفة الدورات والأساتذة
drop policy if exists "storage_public_images_select" on storage.objects;
create policy "storage_public_images_select" on storage.objects
  for select to public
  using (bucket_id in ('course-images', 'teacher-images'));

drop policy if exists "storage_public_images_admin_insert" on storage.objects;
create policy "storage_public_images_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('course-images', 'teacher-images') and public.is_admin());

drop policy if exists "storage_public_images_admin_update" on storage.objects;
create policy "storage_public_images_admin_update" on storage.objects
  for update to authenticated
  using (bucket_id in ('course-images', 'teacher-images') and public.is_admin())
  with check (bucket_id in ('course-images', 'teacher-images') and public.is_admin());

drop policy if exists "storage_public_images_admin_delete" on storage.objects;
create policy "storage_public_images_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id in ('course-images', 'teacher-images') and public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. تهيئة أولية آمنة إذا كان الحساب المؤقت مسجلاً ومؤكداً مسبقاً قبل تشغيل الملف
-- ----------------------------------------------------------------------------
do $$
declare
  v_existing auth.users%rowtype;
begin
  select * into v_existing
  from auth.users
  where lower(email) = 'abood@gmail.com'
    and email_confirmed_at is not null
  limit 1;

  if found then
    insert into public.profiles (id, email, full_name, role, is_active)
    values (
      v_existing.id,
      lower(v_existing.email),
      coalesce(nullif(trim(v_existing.raw_user_meta_data ->> 'full_name'), ''), split_part(v_existing.email, '@', 1)),
      'student',
      true
    )
    on conflict (id) do nothing;

    perform public.try_claim_initial_admin(v_existing.id, v_existing.email, v_existing.email_confirmed_at);
  end if;
end $$;
