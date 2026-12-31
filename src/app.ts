import {
  addSupportNote,
  adminCreateUser,
  adminDeleteUser,
  adminListAuditLogs,
  adminListUsers,
  adminUpdateUser,
  createActivationCodesBatch,
  createSupportRequest,
  deleteCourse,
  deleteCourseFile,
  deleteLesson,
  deleteReel,
  fetchMe,
  getBatchReelSignedUrls,
  getCourseFileSignedUrl,
  getCurrentSession,
  getSignedReadUrl,
  inspectLocalLegacyData,
  issueVideoPlaybackTicket,
  listActivationCodes,
  listCourseFiles,
  listCourses,
  listLessonsForCourse,
  listMyStudyProgress,
  listReels,
  listSupportRequests,
  listTeachers,
  loadRuntimeConfig,
  migrateLocalDataToSupabase,
  recordStudyHeartbeat,
  redeemActivationCode,
  reorderLessons,
  resendConfirmationEmail,
  revokeActivationCode,
  saveCourse,
  saveCourseFile,
  saveLesson,
  saveReel,
  signInWithEmail,
  signOutUser,
  signUpStudent,
  subscribeAuthChanges,
  supervisorCreateStudent,
  supervisorListStudents,
  supervisorUpdateStudent,
  toggleReelLike,
  updateCurrentUserPassword,
  updateSupportStatus,
  upsertTeacher,
  type ActivationCodeRecord,
  type AuditLogRecord,
  type CourseFileRecord,
  type CourseRecord,
  type LessonRecord,
  type LocalDataSummary,
  type ProfileRecord,
  type ReelRecord,
  type StudyProgressRecord,
  type VideoPlaybackTicket,
  type SupportRequestRecord,
  type TeacherRecord,
  type UserRole,
} from './lib/supabaseService.ts';

// =====================================================================
// 1. Constants & Video Utilities
// =====================================================================
const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const REELS_SPEEDS = [1, 1.25, 1.5, 2];
const SUPPORTED_MIMES = ['video/mp4', 'video/webm'];
const SUPPORTED_EXTS = ['.mp4', '.webm'];

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'المسؤول الرئيسي',
  supervisor: 'مشرف',
  teacher: 'أستاذ',
  student: 'طالب',
};

function isSupportedVideoFile(file: File | null | undefined): boolean {
  if (!file) return false;
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  const hasMime = SUPPORTED_MIMES.includes(mime);
  const hasExt = SUPPORTED_EXTS.some((ext) => name.endsWith(ext));
  if (mime && !hasMime && mime !== 'application/octet-stream') {
    return hasExt && mime.startsWith('video/');
  }
  return hasMime || hasExt;
}

function resolveVideoMimeType(file: File): string {
  if (file.type === 'video/mp4' || file.type === 'video/webm') return file.type;
  return (file.name || '').toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4';
}

function stripFileExtension(fileName: string): string {
  return String(fileName || '')
    .replace(/\.(mp4|webm|mov|mkv|avi)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 بايت';
  const units = ['بايت', 'كيلوبايت', 'ميجابايت', 'جيجابايت'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function formatRelativeArabicDate(isoOrTs: string | number): string {
  const ts = typeof isoOrTs === 'number' ? isoOrTs : Date.parse(isoOrTs);
  if (!Number.isFinite(ts)) return '';
  const diffMins = Math.floor((Date.now() - ts) / 60000);
  if (diffMins < 1) return 'الآن';
  if (diffMins < 60) return `منذ ${diffMins} د`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `منذ ${diffHours} س`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `منذ ${diffDays} ي`;
  return new Intl.DateTimeFormat('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(ts));
}

function escapeHtml(text: unknown): string {
  const div = document.createElement('div');
  div.textContent = text == null ? '' : String(text);
  return div.innerHTML;
}

function safeMediaUrl(url: string | null | undefined): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('blob:')) return trimmed;
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

function probeVideoFile(
  file: Blob,
  seekRatio = 0.15,
): Promise<{ duration: number; width: number; height: number; thumbnailBlob: Blob | null }> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    vid.muted = true;
    vid.playsInline = true;
    let settled = false;

    const finish = (res: { duration: number; width: number; height: number; thumbnailBlob: Blob | null }) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      vid.removeAttribute('src');
      vid.load();
      resolve(res);
    };

    const timer = window.setTimeout(() => {
      finish({
        duration: Number.isFinite(vid.duration) ? vid.duration : 0,
        width: vid.videoWidth || 0,
        height: vid.videoHeight || 0,
        thumbnailBlob: null,
      });
    }, 6500);

    vid.onloadedmetadata = () => {
      const duration = Number.isFinite(vid.duration) ? vid.duration : 0;
      const target = duration > 1 ? Math.min(duration * seekRatio, 12) : 0.1;
      try {
        vid.currentTime = target;
      } catch {
        window.clearTimeout(timer);
        finish({ duration, width: vid.videoWidth || 0, height: vid.videoHeight || 0, thumbnailBlob: null });
      }
    };

    vid.onseeked = () => {
      window.clearTimeout(timer);
      const duration = Number.isFinite(vid.duration) ? vid.duration : 0;
      const width = vid.videoWidth || 0;
      const height = vid.videoHeight || 0;
      try {
        const canvas = document.createElement('canvas');
        const safeW = width || 720;
        const safeH = height || 1280;
        const scale = safeW > 960 ? 960 / safeW : 1;
        canvas.width = Math.max(1, Math.round(safeW * scale));
        canvas.height = Math.max(1, Math.round(safeH * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish({ duration, width, height, thumbnailBlob: null });
          return;
        }
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => finish({ duration, width, height, thumbnailBlob: blob }), 'image/jpeg', 0.84);
      } catch {
        finish({ duration, width, height, thumbnailBlob: null });
      }
    };

    vid.onerror = () => {
      window.clearTimeout(timer);
      finish({ duration: 0, width: 0, height: 0, thumbnailBlob: null });
    };

    vid.src = objectUrl;
  });
}

// =====================================================================
// 2. Application State & DOM References
// =====================================================================
type AppView =
  | 'home'
  | 'admin'
  | 'supervisor'
  | 'teacher'
  | 'courses'
  | 'my-courses'
  | 'course-detail'
  | 'codes'
  | 'videos'
  | 'study'
  | 'support'
  | 'settings';

type ThemeMode = 'light' | 'dark';
type VideoQualityTier = '1080p' | '720p' | '480p' | '360p';
type VideoQualityPreference = 'auto' | VideoQualityTier;

const savedThemeMode: ThemeMode = (() => {
  try {
    return localStorage.getItem('ofoq_theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
})();
document.documentElement.dataset.theme = savedThemeMode;

const savedVideoQuality: VideoQualityPreference = (() => {
  try {
    // Migrate legacy stuck lower quality once so users aren't trapped on slow server transcoding
    if (localStorage.getItem('ofoq_video_quality')) {
      localStorage.removeItem('ofoq_video_quality');
    }
    const val = localStorage.getItem('ofoq_video_quality_v2');
    if (val === '1080p' || val === '720p' || val === '480p' || val === '360p' || val === 'auto') {
      return val;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
})();

const VIDEO_TICKET_CACHE_TTL_MS = 20 * 60 * 1000;
const videoTicketCache = new Map<string, { ticket: VideoPlaybackTicket; expiresAt: number }>();

function clearVideoTicketCache() {
  videoTicketCache.clear();
}

async function getCachedVideoTicket(
  bucket: 'course-videos' | 'reels',
  storagePath: string,
  courseId?: string,
  lessonId?: string,
): Promise<VideoPlaybackTicket> {
  const key = `${bucket}:${storagePath}:${courseId || ''}:${lessonId || ''}`;
  const now = Date.now();
  const hit = videoTicketCache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.ticket;
  }
  const ticket = await issueVideoPlaybackTicket(bucket, storagePath, courseId, lessonId);
  videoTicketCache.set(key, { ticket, expiresAt: now + VIDEO_TICKET_CACHE_TTL_MS });
  return ticket;
}

let supabasePreconnectOrigin: string | null = null;
function ensureSupabasePreconnect(rawUrl: string) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    if (supabasePreconnectOrigin === parsed.origin) return;
    supabasePreconnectOrigin = parsed.origin;
    if (!document.querySelector(`link[rel="dns-prefetch"][href="${parsed.origin}"]`)) {
      const dnsLink = document.createElement('link');
      dnsLink.rel = 'dns-prefetch';
      dnsLink.href = parsed.origin;
      document.head.appendChild(dnsLink);
    }
    if (!document.querySelector(`link[rel="preconnect"][href="${parsed.origin}"]`)) {
      const preLink = document.createElement('link');
      preLink.rel = 'preconnect';
      preLink.href = parsed.origin;
      preLink.crossOrigin = 'anonymous';
      document.head.appendChild(preLink);
    }
  } catch {}
}

const savedReelsMuted = (() => {
  try {
    return localStorage.getItem('ofoq_reels_muted') === '1';
  } catch {
    return false;
  }
})();

const savedReelsSpeed = (() => {
  try {
    const val = Number(localStorage.getItem('ofoq_reels_speed'));
    return REELS_SPEEDS.includes(val) ? val : 1;
  } catch {
    return 1;
  }
})();

const state = {
  themeMode: savedThemeMode as ThemeMode,
  profile: null as ProfileRecord | null,
  teacherProfile: null as TeacherRecord | null,
  currentView: 'home' as AppView,
  adminTab: 'users' as 'users' | 'teachers' | 'courses' | 'migration' | 'logs',
  supervisorTab: 'students' as 'students' | 'support' | 'codes',
  // Data
  teachers: [] as TeacherRecord[],
  courses: [] as CourseRecord[],
  lessonsByCourse: new Map<string, LessonRecord[]>(),
  courseFilesByCourse: new Map<string, CourseFileRecord[]>(),
  courseFilesSchemaMissing: false,
  codes: [] as ActivationCodeRecord[],
  reels: [] as ReelRecord[],
  studyProgress: [] as StudyProgressRecord[],
  supportRequests: [] as SupportRequestRecord[],
  adminUsers: [] as ProfileRecord[],
  supervisorStudents: [] as ProfileRecord[],
  auditLogs: [] as AuditLogRecord[],
  localLegacySummary: null as LocalDataSummary | null,
  // Filters & Selections
  isLoading: false,
  loadError: null as string | null,
  selectedCourseId: null as string | null,
  courseSearchQuery: '',
  courseCategoryFilter: 'all',
  courseSortMode: 'newest' as 'newest' | 'title',
  searchQuery: '',
  sortMode: 'newest' as 'newest' | 'oldest' | 'title',
  adminUserSearch: '',
  supervisorStudentSearch: '',
  supportSearch: '',
  preferredCodeCourseId: null as string | null,
  // Active Video / Lesson / Reels
  activeLessonContext: null as { course: CourseRecord; lesson: LessonRecord; lessons: LessonRecord[] } | null,
  activeReelId: null as string | null,
  reelsList: [] as ReelRecord[],
  reelsMuted: savedReelsMuted,
  reelsSpeed: savedReelsSpeed,
  // Delete target
  deleteTarget: null as
    | { kind: 'course'; item: CourseRecord }
    | { kind: 'lesson'; item: LessonRecord }
    | { kind: 'course-file'; item: CourseFileRecord }
    | { kind: 'reel'; item: ReelRecord }
    | { kind: 'code'; item: ActivationCodeRecord }
    | { kind: 'user'; item: ProfileRecord }
    | null,
  // Reel modal state
  formMode: 'create' as 'create' | 'edit',
  editingReel: null as ReelRecord | null,
  formFile: null as File | null,
  formFileUnreadable: false,
  formNotVertical: false,
  formAnalysisSeq: 0,
  formDuration: 0,
  formWidth: 0,
  formHeight: 0,
  formThumbBlob: null as Blob | null,
  formThumbPreviewUrl: null as string | null,
  formRemoveExistingThumb: false,
  formSeekIndex: 0,
  isProbing: false,
  isSubmitting: false,
  // Course modal state
  courseFormMode: 'create' as 'create' | 'edit',
  editingCourse: null as CourseRecord | null,
  courseCoverBlob: null as File | null,
  courseCoverPreviewUrl: null as string | null,
  courseRemoveExistingCover: false,
  isCourseSubmitting: false,
  // Lesson modal state
  lessonFormMode: 'create' as 'create' | 'edit',
  lessonCourseId: null as string | null,
  editingLesson: null as LessonRecord | null,
  lessonFile: null as File | null,
  lessonFileUnreadable: false,
  lessonAnalysisSeq: 0,
  lessonDuration: 0,
  lessonWidth: 0,
  lessonHeight: 0,
  isLessonProbing: false,
  isLessonSubmitting: false,
  // Course file modal state
  courseFileCourseId: null as string | null,
  courseFileSelected: null as File | null,
  isCourseFileSubmitting: false,
  // Unlock modal
  unlockCourseId: null as string | null,
  // User form modal state
  userModalScope: 'admin' as 'admin' | 'supervisor',
  userModalMode: 'create' as 'create' | 'edit',
  editingUser: null as ProfileRecord | null,
  // Teacher form modal state
  editingTeacher: null as TeacherRecord | null,
  teacherAvatarFile: null as File | null,
  teacherAvatarPreviewUrl: null as string | null,
  teacherRemoveExistingAvatar: false,
  // Pending resend verification email
  pendingVerifyEmail: '',
};

const els = {
  authGate: document.getElementById('auth-gate')!,
  supabaseUnconfiguredCard: document.getElementById('supabase-unconfigured-card')!,
  setupStatusPublic: document.getElementById('setup-status-public')!,
  setupStatusBackend: document.getElementById('setup-status-backend')!,
  setupStatusSchema: document.getElementById('setup-status-schema')!,
  setupStatusNote: document.getElementById('setup-status-note')!,
  copySchemaSqlBtn: document.getElementById('copy-schema-sql-btn') as HTMLButtonElement,
  copyEdgeFnBtn: document.getElementById('copy-edge-fn-btn') as HTMLButtonElement,
  copyEdgeHelpersBtn: document.getElementById('copy-edge-helpers-btn') as HTMLButtonElement,
  recheckSupabaseBtn: document.getElementById('recheck-supabase-btn') as HTMLButtonElement,
  authCard: document.getElementById('auth-card')!,
  authCardSubtitle: document.getElementById('auth-card-subtitle')!,
  authTabs: document.getElementById('auth-tabs')!,
  authErrorBanner: document.getElementById('auth-error-banner')!,
  authErrorText: document.getElementById('auth-error-text')!,
  authInfoBanner: document.getElementById('auth-info-banner')!,
  authInfoText: document.getElementById('auth-info-text')!,
  authSigninForm: document.getElementById('auth-signin-form') as HTMLFormElement,
  signinEmail: document.getElementById('signin-email') as HTMLInputElement,
  signinPassword: document.getElementById('signin-password') as HTMLInputElement,
  signinSubmitBtn: document.getElementById('signin-submit-btn') as HTMLButtonElement,
  resendVerifyWrap: document.getElementById('resend-verify-wrap')!,
  resendVerifyBtn: document.getElementById('resend-verify-btn') as HTMLButtonElement,
  authSignupForm: document.getElementById('auth-signup-form') as HTMLFormElement,
  signupName: document.getElementById('signup-name') as HTMLInputElement,
  signupEmail: document.getElementById('signup-email') as HTMLInputElement,
  signupPassword: document.getElementById('signup-password') as HTMLInputElement,
  signupSubmitBtn: document.getElementById('signup-submit-btn') as HTMLButtonElement,
  appShell: document.getElementById('app-shell')!,

  globalPicker: document.getElementById('global-file-picker') as HTMLInputElement,
  brandLink: document.getElementById('brand-link')!,
  headerUserChip: document.getElementById('header-user-chip') as HTMLButtonElement,
  headerUserName: document.getElementById('header-user-name')!,
  headerUserRole: document.getElementById('header-user-role')!,
  headerPrimaryBtn: document.getElementById('header-primary-btn') as HTMLButtonElement,
  headerPrimaryLabel: document.getElementById('header-primary-label')!,
  dragOverlay: document.getElementById('drag-overlay')!,

  // Sections
  sectionHome: document.getElementById('section-home')!,
  homeContainer: document.getElementById('home-container')!,
  sectionAdmin: document.getElementById('section-admin')!,
  adminContainer: document.getElementById('admin-container')!,
  sectionSupervisor: document.getElementById('section-supervisor')!,
  supervisorContainer: document.getElementById('supervisor-container')!,
  sectionTeacher: document.getElementById('section-teacher')!,
  teacherContainer: document.getElementById('teacher-container')!,
  sectionStudy: document.getElementById('section-study')!,
  studyContainer: document.getElementById('study-container')!,
  sectionSupport: document.getElementById('section-support')!,
  supportContainer: document.getElementById('support-container')!,
  sectionSettings: document.getElementById('section-settings')!,
  settingsContainer: document.getElementById('settings-container')!,
  sectionCourses: document.getElementById('section-courses')!,
  sectionCourseDetail: document.getElementById('section-course-detail')!,
  sectionCodes: document.getElementById('section-codes')!,
  sectionVideos: document.getElementById('section-videos')!,

  // Courses
  coursesHeroTitle: document.getElementById('courses-hero-title')!,
  coursesHeroSubtitle: document.getElementById('courses-hero-subtitle')!,
  openUnlockModalBtn: document.getElementById('open-unlock-modal-btn') as HTMLButtonElement,
  mobileAddCourseBtn: document.getElementById('mobile-add-course-btn') as HTMLButtonElement,
  coursesToolbar: document.getElementById('courses-toolbar')!,
  coursesSearchInput: document.getElementById('courses-search-input') as HTMLInputElement,
  coursesCategoryFilter: document.getElementById('courses-category-filter') as HTMLSelectElement,
  coursesContainer: document.getElementById('courses-container')!,
  courseDetailContainer: document.getElementById('course-detail-container')!,

  // Codes
  redeemCodeFeedback: document.getElementById('redeem-code-feedback')!,
  redeemCodeForm: document.getElementById('redeem-code-form') as HTMLFormElement,
  redeemCodeInput: document.getElementById('redeem-code-input') as HTMLInputElement,
  createCodePanel: document.getElementById('create-code-panel')!,
  createCodeForm: document.getElementById('create-code-form') as HTMLFormElement,
  codeCourseSelect: document.getElementById('code-course-select') as HTMLSelectElement,
  codeSelectedCourseHint: document.getElementById('code-selected-course-hint')!,
  codeBatchCount: document.getElementById('code-batch-count') as HTMLInputElement,
  codeCustomInput: document.getElementById('code-custom-input') as HTMLInputElement,
  createCodeSubmitBtn: document.getElementById('create-code-submit-btn') as HTMLButtonElement,
  codesListWrapper: document.getElementById('codes-list-wrapper')!,
  codesListContainer: document.getElementById('codes-list-container')!,

  // Reels
  openReelsFeedBtn: document.getElementById('open-reels-feed-btn') as HTMLButtonElement,
  mobileAddBtn: document.getElementById('mobile-add-video-btn') as HTMLButtonElement,
  toolbar: document.getElementById('library-toolbar')!,
  searchInput: document.getElementById('search-input') as HTMLInputElement,
  libraryContainer: document.getElementById('library-container')!,
  reelsModal: document.getElementById('reels-modal')!,
  reelsCloseBtn: document.getElementById('reels-close-btn') as HTMLButtonElement,
  reelsCounterLabel: document.getElementById('reels-counter-label')!,
  reelsAddBtn: document.getElementById('reels-add-btn') as HTMLButtonElement,
  reelsPrevBtn: document.getElementById('reels-prev-btn') as HTMLButtonElement,
  reelsNextBtn: document.getElementById('reels-next-btn') as HTMLButtonElement,
  reelsSnapTrack: document.getElementById('reels-snap-track')!,

  // Toast
  toastBox: document.getElementById('toast-box')!,
  toastText: document.getElementById('toast-text')!,
  toastCloseBtn: document.getElementById('toast-close-btn') as HTMLButtonElement,

  // Course Modal
  courseFormModal: document.getElementById('course-form-modal')!,
  courseFormModalTitle: document.getElementById('course-form-modal-title')!,
  courseFormCloseBtn: document.getElementById('course-form-close-btn') as HTMLButtonElement,
  courseCoverInput: document.getElementById('course-cover-input') as HTMLInputElement,
  courseFormErrorBanner: document.getElementById('course-form-error-banner')!,
  courseFormErrorText: document.getElementById('course-form-error-text')!,
  courseForm: document.getElementById('course-form') as HTMLFormElement,
  courseTitleInput: document.getElementById('course-title-input') as HTMLInputElement,
  courseTeacherSelect: document.getElementById('course-teacher-select') as HTMLSelectElement,
  courseCategoryInput: document.getElementById('course-category-input') as HTMLInputElement,
  coursePriceInput: document.getElementById('course-price-input') as HTMLInputElement,
  courseOldPriceInput: document.getElementById('course-old-price-input') as HTMLInputElement,
  courseCurrencyInput: document.getElementById('course-currency-input') as HTMLInputElement,
  courseDescInput: document.getElementById('course-desc-input') as HTMLTextAreaElement,
  courseCoverPreviewBox: document.getElementById('course-cover-preview-box')!,
  coursePickCoverBtn: document.getElementById('course-pick-cover-btn') as HTMLButtonElement,
  courseClearCoverBtn: document.getElementById('course-clear-cover-btn') as HTMLButtonElement,
  coursePublishedToggle: document.getElementById('course-published-toggle') as HTMLInputElement,
  courseFormCancelBtn: document.getElementById('course-form-cancel-btn') as HTMLButtonElement,
  courseFormSubmitBtn: document.getElementById('course-form-submit-btn') as HTMLButtonElement,
  courseFormSubmitLabel: document.getElementById('course-form-submit-label')!,

  // Lesson Modal
  lessonFormModal: document.getElementById('lesson-form-modal')!,
  lessonFormModalTitle: document.getElementById('lesson-form-modal-title')!,
  lessonFormCloseBtn: document.getElementById('lesson-form-close-btn') as HTMLButtonElement,
  lessonVideoInput: document.getElementById('lesson-video-input') as HTMLInputElement,
  lessonFormErrorBanner: document.getElementById('lesson-form-error-banner')!,
  lessonFormErrorText: document.getElementById('lesson-form-error-text')!,
  lessonForm: document.getElementById('lesson-form') as HTMLFormElement,
  lessonFileName: document.getElementById('lesson-file-name')!,
  lessonFileMeta: document.getElementById('lesson-file-meta')!,
  lessonPickVideoBtn: document.getElementById('lesson-pick-video-btn') as HTMLButtonElement,
  lessonPickVideoLabel: document.getElementById('lesson-pick-video-label')!,
  lessonTitleInput: document.getElementById('lesson-title-input') as HTMLInputElement,
  lessonOrderInput: document.getElementById('lesson-order-input') as HTMLInputElement,
  lessonStatusSelect: document.getElementById('lesson-status-select') as HTMLSelectElement,
  lessonDescInput: document.getElementById('lesson-desc-input') as HTMLTextAreaElement,
  lessonFormCancelBtn: document.getElementById('lesson-form-cancel-btn') as HTMLButtonElement,
  lessonFormSubmitBtn: document.getElementById('lesson-form-submit-btn') as HTMLButtonElement,
  lessonFormSubmitLabel: document.getElementById('lesson-form-submit-label')!,

  // Course File Modal
  courseFileModal: document.getElementById('course-file-modal')!,
  courseFileCloseBtn: document.getElementById('course-file-close-btn') as HTMLButtonElement,
  courseFileInput: document.getElementById('course-file-input') as HTMLInputElement,
  courseFileErrorBanner: document.getElementById('course-file-error-banner')!,
  courseFileErrorText: document.getElementById('course-file-error-text')!,
  courseFileForm: document.getElementById('course-file-form') as HTMLFormElement,
  courseFilePickedName: document.getElementById('course-file-picked-name')!,
  courseFilePickedMeta: document.getElementById('course-file-picked-meta')!,
  courseFilePickBtn: document.getElementById('course-file-pick-btn') as HTMLButtonElement,
  courseFileTitleInput: document.getElementById('course-file-title-input') as HTMLInputElement,
  courseFileDescInput: document.getElementById('course-file-desc-input') as HTMLTextAreaElement,
  courseFileCancelBtn: document.getElementById('course-file-cancel-btn') as HTMLButtonElement,
  courseFileSubmitBtn: document.getElementById('course-file-submit-btn') as HTMLButtonElement,
  courseFileSubmitLabel: document.getElementById('course-file-submit-label')!,

  // Unlock Modal
  unlockCourseModal: document.getElementById('unlock-course-modal')!,
  unlockCloseBtn: document.getElementById('unlock-close-btn') as HTMLButtonElement,
  unlockModalSubtitle: document.getElementById('unlock-modal-subtitle')!,
  unlockCourseInfo: document.getElementById('unlock-course-info')!,
  unlockCourseTitle: document.getElementById('unlock-course-title')!,
  unlockCourseInstructor: document.getElementById('unlock-course-instructor')!,
  unlockErrorBanner: document.getElementById('unlock-error-banner')!,
  unlockErrorText: document.getElementById('unlock-error-text')!,
  unlockForm: document.getElementById('unlock-form') as HTMLFormElement,
  unlockCodeInput: document.getElementById('unlock-code-input') as HTMLInputElement,
  unlockCancelBtn: document.getElementById('unlock-cancel-btn') as HTMLButtonElement,
  unlockSubmitBtn: document.getElementById('unlock-submit-btn') as HTMLButtonElement,

  // Reel Form Modal
  formModal: document.getElementById('form-modal')!,
  formModalTitle: document.getElementById('form-modal-title')!,
  formCloseBtn: document.getElementById('form-close-btn') as HTMLButtonElement,
  formCancelBtn: document.getElementById('form-cancel-btn') as HTMLButtonElement,
  formErrorBanner: document.getElementById('form-error-banner')!,
  formErrorText: document.getElementById('form-error-text')!,
  modalVideoInput: document.getElementById('modal-video-input') as HTMLInputElement,
  modalThumbInput: document.getElementById('modal-thumb-input') as HTMLInputElement,
  formFileName: document.getElementById('form-file-name')!,
  formFileMeta: document.getElementById('form-file-meta')!,
  formChangeVideoBtn: document.getElementById('form-change-video-btn') as HTMLButtonElement,
  formChangeVideoLabel: document.getElementById('form-change-video-label')!,
  videoForm: document.getElementById('video-form') as HTMLFormElement,
  titleInput: document.getElementById('video-title-input') as HTMLInputElement,
  videoAuthorInput: document.getElementById('video-author-input') as HTMLInputElement,
  descInput: document.getElementById('video-desc-input') as HTMLTextAreaElement,
  thumbPreviewBox: document.getElementById('form-thumb-preview-box')!,
  pickThumbBtn: document.getElementById('form-pick-thumb-btn') as HTMLButtonElement,
  recaptureBtn: document.getElementById('form-recapture-btn') as HTMLButtonElement,
  clearThumbBtn: document.getElementById('form-clear-thumb-btn') as HTMLButtonElement,
  formSubmitBtn: document.getElementById('form-submit-btn') as HTMLButtonElement,
  formSubmitLabel: document.getElementById('form-submit-label')!,

  // Delete Modal
  deleteModal: document.getElementById('delete-modal')!,
  deleteModalTitle: document.getElementById('delete-modal-title')!,
  deleteModalDesc: document.getElementById('delete-modal-desc')!,
  deleteCancelBtn: document.getElementById('delete-cancel-btn') as HTMLButtonElement,
  deleteConfirmBtn: document.getElementById('delete-confirm-btn') as HTMLButtonElement,

  // User Form Modal
  userFormModal: document.getElementById('user-form-modal')!,
  userFormModalTitle: document.getElementById('user-form-modal-title')!,
  userFormModalSubtitle: document.getElementById('user-form-modal-subtitle')!,
  userFormCloseBtn: document.getElementById('user-form-close-btn') as HTMLButtonElement,
  userFormErrorBanner: document.getElementById('user-form-error-banner')!,
  userFormErrorText: document.getElementById('user-form-error-text')!,
  userForm: document.getElementById('user-form') as HTMLFormElement,
  userFullnameInput: document.getElementById('user-fullname-input') as HTMLInputElement,
  userEmailWrap: document.getElementById('user-email-wrap')!,
  userEmailInput: document.getElementById('user-email-input') as HTMLInputElement,
  userPasswordLabel: document.getElementById('user-password-label')!,
  userPasswordInput: document.getElementById('user-password-input') as HTMLInputElement,
  userRoleWrap: document.getElementById('user-role-wrap')!,
  userRoleSelect: document.getElementById('user-role-select') as HTMLSelectElement,
  userTeacherBioWrap: document.getElementById('user-teacher-bio-wrap')!,
  userTeacherBioInput: document.getElementById('user-teacher-bio-input') as HTMLInputElement,
  userActiveWrap: document.getElementById('user-active-wrap')!,
  userActiveCheckbox: document.getElementById('user-active-checkbox') as HTMLInputElement,
  userFormCancelBtn: document.getElementById('user-form-cancel-btn') as HTMLButtonElement,
  userFormSubmitBtn: document.getElementById('user-form-submit-btn') as HTMLButtonElement,

  // Teacher Form Modal
  teacherFormModal: document.getElementById('teacher-form-modal')!,
  teacherFormModalTitle: document.getElementById('teacher-form-modal-title')!,
  teacherFormCloseBtn: document.getElementById('teacher-form-close-btn') as HTMLButtonElement,
  teacherAvatarInput: document.getElementById('teacher-avatar-input') as HTMLInputElement,
  teacherFormErrorBanner: document.getElementById('teacher-form-error-banner')!,
  teacherFormErrorText: document.getElementById('teacher-form-error-text')!,
  teacherForm: document.getElementById('teacher-form') as HTMLFormElement,
  teacherNameInput: document.getElementById('teacher-name-input') as HTMLInputElement,
  teacherUserSelect: document.getElementById('teacher-user-select') as HTMLSelectElement,
  teacherBioInput: document.getElementById('teacher-bio-input') as HTMLTextAreaElement,
  teacherAvatarPreviewBox: document.getElementById('teacher-avatar-preview-box')!,
  teacherPickAvatarBtn: document.getElementById('teacher-pick-avatar-btn') as HTMLButtonElement,
  teacherClearAvatarBtn: document.getElementById('teacher-clear-avatar-btn') as HTMLButtonElement,
  teacherActiveCheckbox: document.getElementById('teacher-active-checkbox') as HTMLInputElement,
  teacherFormCancelBtn: document.getElementById('teacher-form-cancel-btn') as HTMLButtonElement,
  teacherFormSubmitBtn: document.getElementById('teacher-form-submit-btn') as HTMLButtonElement,

  // Theater Player
  theaterModal: document.getElementById('theater-modal')!,
  theaterBackBtn: document.getElementById('theater-back-btn') as HTMLButtonElement,
  theaterBackLabel: document.getElementById('theater-back-label')!,
  theaterEditBtn: document.getElementById('theater-edit-btn') as HTMLButtonElement,
  theaterDeleteBtn: document.getElementById('theater-delete-btn') as HTMLButtonElement,
  theaterLessonContext: document.getElementById('theater-lesson-context')!,
  theaterCourseMeta: document.getElementById('theater-course-meta')!,
  theaterCurrentLessonHeading: document.getElementById('theater-current-lesson-heading')!,
  theaterPrevLessonBtn: document.getElementById('theater-prev-lesson-btn') as HTMLButtonElement,
  theaterNextLessonBtn: document.getElementById('theater-next-lesson-btn') as HTMLButtonElement,
  theaterTitle: document.getElementById('theater-video-title')!,
  theaterMeta: document.getElementById('theater-video-meta')!,
  theaterDesc: document.getElementById('theater-video-desc')!,
  queueTitle: document.getElementById('queue-title')!,
  queueCount: document.getElementById('queue-count')!,
  queueList: document.getElementById('queue-list')!,
  playerShell: document.getElementById('player-shell')!,
  videoEl: document.getElementById('custom-video-el') as HTMLVideoElement,
  playerStageScrim: document.getElementById('player-stage-scrim')!,
  playerTapLayer: document.getElementById('player-tap-layer')!,
  playerWatermark: document.getElementById('player-watermark')!,
  playerOverlayTop: document.getElementById('player-overlay-top')!,
  playerOverlayTitle: document.getElementById('player-overlay-title')!,
  playerShortcutsBtn: document.getElementById('player-shortcuts-btn') as HTMLButtonElement,
  playerQualityToast: document.getElementById('player-quality-toast')!,
  playerBuffering: document.getElementById('player-buffering')!,
  playerBufferingText: document.getElementById('player-buffering-text')!,
  playerErrorOverlay: document.getElementById('player-error-overlay')!,
  playerErrorText: document.getElementById('player-error-text')!,
  playerCenterPlay: document.getElementById('player-center-play') as HTMLButtonElement,
  centerIconPlay: document.getElementById('center-icon-play')!,
  centerIconPause: document.getElementById('center-icon-pause')!,
  playerDoubletapRight: document.getElementById('player-doubletap-right')!,
  playerDoubletapRightLabel: document.getElementById('player-doubletap-right-label')!,
  playerDoubletapLeft: document.getElementById('player-doubletap-left')!,
  playerDoubletapLeftLabel: document.getElementById('player-doubletap-left-label')!,
  playerSkipBadge: document.getElementById('player-skip-badge')!,
  playerSkipLabel: document.getElementById('player-skip-label')!,
  playerShortcutsOverlay: document.getElementById('player-shortcuts-overlay')!,
  playerShortcutsClose: document.getElementById('player-shortcuts-close') as HTMLButtonElement,
  playerControls: document.getElementById('player-controls')!,
  scrubber: document.getElementById('player-scrubber')!,
  scrubberTooltip: document.getElementById('scrubber-tooltip')!,
  scrubberBuffered: document.getElementById('scrubber-buffered')!,
  scrubberPlayed: document.getElementById('scrubber-played')!,
  scrubberThumb: document.getElementById('scrubber-thumb')!,
  ctrlPlayBtn: document.getElementById('ctrl-play-btn') as HTMLButtonElement,
  iconPlay: document.getElementById('icon-play')!,
  iconPause: document.getElementById('icon-pause')!,
  ctrlRewBtn: document.getElementById('ctrl-rew-btn') as HTMLButtonElement,
  ctrlFwdBtn: document.getElementById('ctrl-fwd-btn') as HTMLButtonElement,
  ctrlMuteBtn: document.getElementById('ctrl-mute-btn') as HTMLButtonElement,
  iconVolOn: document.getElementById('icon-vol-on')!,
  iconVolOff: document.getElementById('icon-vol-off')!,
  ctrlVolumeRange: document.getElementById('ctrl-volume-range') as HTMLInputElement,
  ctrlCurrentTime: document.getElementById('ctrl-current-time')!,
  ctrlDuration: document.getElementById('ctrl-duration')!,
  ctrlQualityBtn: document.getElementById('ctrl-quality-btn') as HTMLButtonElement,
  ctrlQualityLabel: document.getElementById('ctrl-quality-label')!,
  qualityPopover: document.getElementById('quality-popover')!,
  ctrlSpeedBtn: document.getElementById('ctrl-speed-btn') as HTMLButtonElement,
  ctrlSpeedLabel: document.getElementById('ctrl-speed-label')!,
  speedPopover: document.getElementById('speed-popover')!,
  ctrlFsBtn: document.getElementById('ctrl-fullscreen-btn') as HTMLButtonElement,
  iconFsEnter: document.getElementById('icon-fs-enter')!,
  iconFsExit: document.getElementById('icon-fs-exit')!,
};

// =====================================================================
// 3. Toast & Role Permission Helpers
// =====================================================================
let toastTimer: number | null = null;
function showToast(type: 'success' | 'error', text: string) {
  if (toastTimer) window.clearTimeout(toastTimer);
  els.toastBox.className = `toast-box ${type}`;
  els.toastText.textContent = text;
  els.toastBox.classList.remove('hidden');
  toastTimer = window.setTimeout(() => els.toastBox.classList.add('hidden'), 4500);
}
els.toastCloseBtn.addEventListener('click', () => els.toastBox.classList.add('hidden'));

function role(): UserRole | null {
  return state.profile?.role || null;
}
function isAdmin(): boolean {
  return role() === 'admin';
}
function isSupervisor(): boolean {
  return role() === 'supervisor';
}
function isTeacher(): boolean {
  return role() === 'teacher';
}
function isStudent(): boolean {
  return role() === 'student';
}
function canManageCodes(): boolean {
  return isAdmin() || isSupervisor();
}
function canPublishReels(): boolean {
  return isAdmin() || isSupervisor() || isTeacher();
}
function canManageCourse(course: CourseRecord): boolean {
  return isAdmin();
}
function canManageLessonsInCourse(course: CourseRecord): boolean {
  if (isAdmin()) return true;
  if (isTeacher() && state.teacherProfile && course.teacher_id === state.teacherProfile.id) {
    return true;
  }
  return false;
}
function canAccessCourseContent(course: CourseRecord): boolean {
  if (isAdmin() || isSupervisor()) return true;
  if (canManageLessonsInCourse(course)) return true;
  return Boolean(course.is_activated);
}
function canWatchLesson(course: CourseRecord, lesson: LessonRecord): boolean {
  if (canAccessCourseContent(course)) return true;
  return lesson.status === 'published' && Boolean(lesson.is_free);
}
function formatCoursePriceNumber(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.?0+$/, '');
}
function getCourseDiscountPercent(course: CourseRecord): number | null {
  const p = course.price !== undefined && course.price !== null ? Number(course.price) : NaN;
  const oldP = course.old_price !== undefined && course.old_price !== null ? Number(course.old_price) : NaN;
  if (!Number.isFinite(p) || !Number.isFinite(oldP) || oldP <= 0 || oldP <= p) return null;
  const pct = Math.round(((oldP - p) / oldP) * 100);
  return pct >= 1 ? pct : null;
}
function renderCoursePriceMarkup(course: CourseRecord): string {
  const hasPrice = course.price !== undefined && course.price !== null && Number.isFinite(Number(course.price));
  const hasOld = course.old_price !== undefined && course.old_price !== null && Number.isFinite(Number(course.old_price));
  if (!hasPrice && !hasOld) return '';
  const currency = escapeHtml((course.currency || 'د.أ').trim() || 'د.أ');
  const priceNum = hasPrice ? Number(course.price) : NaN;
  const oldNum = hasOld ? Number(course.old_price) : NaN;
  const discount = getCourseDiscountPercent(course);

  if (hasPrice && priceNum === 0) {
    return `
      <div class="course-price-row">
        <span class="course-free-badge">مجانية</span>
        ${hasOld && oldNum > 0 ? `<span class="course-price-old font-mono-tabular">${formatCoursePriceNumber(oldNum)} ${currency}</span>` : ''}
      </div>
    `;
  }

  return `
    <div class="course-price-row">
      ${hasPrice ? `<span class="course-price-current font-mono-tabular">${formatCoursePriceNumber(priceNum)} ${currency}</span>` : ''}
      ${hasOld && (!hasPrice || oldNum > priceNum) ? `<span class="course-price-old font-mono-tabular">${formatCoursePriceNumber(oldNum)} ${currency}</span>` : ''}
      ${discount !== null ? `<span class="course-discount-badge">خصم ${discount}%</span>` : ''}
    </div>
  `;
}
function canManageReel(reel: ReelRecord): boolean {
  if (isAdmin()) return true;
  return Boolean(state.profile && reel.author_id === state.profile.id && canPublishReels());
}

// =====================================================================
// 4. Auth Gate Logic
// =====================================================================
let authMode: 'signin' | 'signup' = 'signin';

function setAuthMessages(err: string | null, info: string | null) {
  els.authErrorBanner.classList.toggle('hidden', !err);
  els.authErrorText.textContent = err || '';
  els.authInfoBanner.classList.toggle('hidden', !info);
  els.authInfoText.textContent = info || '';
}

function setAuthMode(mode: 'signin' | 'signup') {
  authMode = mode;
  els.authTabs.classList.remove('hidden');
  document.querySelectorAll('[data-auth-mode]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-auth-mode') === mode);
  });
  els.authSigninForm.classList.toggle('hidden', mode !== 'signin');
  els.authSignupForm.classList.toggle('hidden', mode !== 'signup');
  els.resendVerifyWrap.classList.add('hidden');
  setAuthMessages(null, null);
}

document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const m = btn.getAttribute('data-auth-mode') as 'signin' | 'signup' | null;
    if (m) setAuthMode(m);
  });
});

els.copySchemaSqlBtn.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/setup/schema');
    const sql = await res.text();
    await navigator.clipboard.writeText(sql);
    showToast('success', 'تم نسخ كود SQL الكامل إلى الحافظة. الصقه في Supabase SQL Editor واضغط Run.');
  } catch {
    showToast('error', 'تعذر النسخ التلقائي. يمكنك استخدام أزرار الأجزاء المقسّمة أو فتح supabase/schema.sql.');
  }
});

document.querySelectorAll('[data-schema-part]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const part = btn.getAttribute('data-schema-part');
    if (!part) return;
    try {
      const res = await fetch(`/api/setup/schema?part=${encodeURIComponent(part)}`);
      const sql = await res.text();
      await navigator.clipboard.writeText(sql);
      showToast('success', `تم نسخ الجزء ${part}. الصقه في SQL Editor واضغط Run.`);
    } catch {
      showToast('error', `تعذر نسخ الجزء ${part}.`);
    }
  });
});

els.copyEdgeFnBtn.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/setup/edge-function?file=index');
    const code = await res.text();
    await navigator.clipboard.writeText(code);
    showToast('success', 'تم نسخ ملف index.ts (صغير الحجم). الصقه في index.ts.');
  } catch {
    showToast('error', 'تعذر النسخ التلقائي. يمكنك فتح ملف supabase/functions/admin-api/index.ts ونسخه.');
  }
});

els.copyEdgeHelpersBtn.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/setup/edge-function?file=helpers');
    const code = await res.text();
    await navigator.clipboard.writeText(code);
    showToast('success', 'تم نسخ ملف helpers.ts. اضغط + Add File واكتب helpers.ts ثم الصقه.');
  } catch {
    showToast('error', 'تعذر النسخ التلقائي. يمكنك فتح ملف supabase/functions/admin-api/helpers.ts ونسخه.');
  }
});

els.recheckSupabaseBtn.addEventListener('click', async () => {
  els.recheckSupabaseBtn.disabled = true;
  try {
    await bootApp(true);
  } finally {
    els.recheckSupabaseBtn.disabled = false;
  }
});

els.authSigninForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  setAuthMessages(null, null);
  els.signinSubmitBtn.disabled = true;
  try {
    const email = els.signinEmail.value.trim();
    const pass = els.signinPassword.value;
    await signInWithEmail(email, pass);
    await enterAuthenticatedApp();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'تعذر تسجيل الدخول.';
    setAuthMessages(msg, null);
    if (msg.includes('تأكيد بريدك')) {
      state.pendingVerifyEmail = els.signinEmail.value.trim();
      els.resendVerifyWrap.classList.remove('hidden');
    }
  } finally {
    els.signinSubmitBtn.disabled = false;
  }
});

els.resendVerifyBtn.addEventListener('click', async () => {
  if (!state.pendingVerifyEmail) return;
  try {
    await resendConfirmationEmail(state.pendingVerifyEmail);
    setAuthMessages(null, 'تم إعادة إرسال رسالة التحقق إلى بريدك الإلكتروني.');
  } catch (err) {
    setAuthMessages(err instanceof Error ? err.message : 'تعذر إرسال رابط التحقق.', null);
  }
});

els.authSignupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  setAuthMessages(null, null);
  els.signupSubmitBtn.disabled = true;
  try {
    const res = await signUpStudent(
      els.signupName.value.trim(),
      els.signupEmail.value.trim(),
      els.signupPassword.value,
    );
    if (res.session) {
      await enterAuthenticatedApp();
    } else {
      setAuthMode('signin');
      els.signinEmail.value = els.signupEmail.value.trim();
      setAuthMessages(
        null,
        'تم إنشاء حسابك بنجاح! يرجى فتح بريدك الإلكتروني والضغط على رابط التأكيد ثم العودة لتسجيل الدخول.',
      );
    }
  } catch (err) {
    setAuthMessages(err instanceof Error ? err.message : 'تعذر إنشاء الحساب.', null);
  } finally {
    els.signupSubmitBtn.disabled = false;
  }
});

async function performLogout() {
  closeTheater();
  closeReelsFeed();
  clearVideoTicketCache();
  await signOutUser();
  state.profile = null;
  state.teacherProfile = null;
  els.appShell.classList.add('hidden');
  els.authGate.classList.remove('hidden');
  els.authCard.classList.remove('hidden');
  setAuthMode('signin');
}

els.headerUserChip.addEventListener('click', () => setCurrentView('settings'));

// =====================================================================
// 5. Navigation & Data Loading
// =====================================================================
function getAllowedTabsForRole(): AppView[] {
  const r = role();
  if (r === 'admin') return ['home', 'admin', 'courses', 'my-courses', 'codes', 'videos', 'study', 'support', 'settings'];
  if (r === 'supervisor') return ['supervisor', 'courses', 'my-courses', 'support', 'codes', 'videos', 'settings'];
  if (r === 'teacher') return ['teacher', 'courses', 'my-courses', 'codes', 'videos', 'settings'];
  return ['home', 'courses', 'my-courses', 'codes', 'videos', 'study', 'support', 'settings'];
}

function getDefaultViewForRole(): AppView {
  const r = role();
  if (r === 'admin') return 'admin';
  if (r === 'supervisor') return 'supervisor';
  if (r === 'teacher') return 'teacher';
  return 'home';
}

function setCurrentView(view: AppView, courseId: string | null = null) {
  const allowed = getAllowedTabsForRole();
  if (view === 'course-detail') {
    const targetId = courseId || state.selectedCourseId;
    const course = state.courses.find((c) => c.id === targetId);
    if (!course) {
      state.currentView = getDefaultViewForRole();
      state.selectedCourseId = null;
    } else {
      state.currentView = 'course-detail';
      state.selectedCourseId = course.id;
      loadLessonsAndRender(course.id);
    }
  } else {
    state.currentView = allowed.includes(view) ? view : getDefaultViewForRole();
  }
  renderCurrentView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('[data-view-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.getAttribute('data-view-tab') as AppView | null;
    if (!tab) return;
    setCurrentView(tab);
    if (tab === 'videos' && state.reels.length > 0) {
      openLatestReel();
    }
  });
});

els.brandLink.addEventListener('click', (e) => {
  e.preventDefault();
  setCurrentView(getDefaultViewForRole());
});

async function loadLessonsAndRender(courseId: string) {
  try {
    const [list, filesRes] = await Promise.all([
      listLessonsForCourse(courseId),
      listCourseFiles(courseId),
    ]);
    state.lessonsByCourse.set(courseId, list);
    state.courseFilesByCourse.set(courseId, filesRes.files);
    state.courseFilesSchemaMissing = filesRes.schemaMissing;
  } catch {
    state.lessonsByCourse.set(courseId, []);
    state.courseFilesByCourse.set(courseId, []);
  }
  if (state.currentView === 'course-detail' && state.selectedCourseId === courseId) {
    renderCourseDetail();
  }
}

async function refreshAll() {
  if (!state.profile) return;
  state.isLoading = true;
  state.loadError = null;
  renderCurrentView();
  try {
    const [teachers, courses, reels, codes, supportRequests, studyProgress] = await Promise.all([
      listTeachers(isAdmin()),
      listCourses(),
      listReels(state.profile.id),
      canManageCodes() ? listActivationCodes() : Promise.resolve([]),
      listSupportRequests(),
      listMyStudyProgress(state.profile.id),
    ]);

    state.teachers = teachers;
    state.courses = courses;
    state.reels = reels;
    state.codes = codes;
    state.supportRequests = supportRequests;
    state.studyProgress = studyProgress;

    if (isAdmin()) {
      const [users, logs, localSummary] = await Promise.all([
        adminListUsers(),
        adminListAuditLogs(),
        inspectLocalLegacyData(),
      ]);
      state.adminUsers = users;
      state.auditLogs = logs;
      state.localLegacySummary = localSummary;
    } else if (isSupervisor()) {
      state.supervisorStudents = await supervisorListStudents();
    }

    if (state.selectedCourseId) {
      const [lessons, filesRes] = await Promise.all([
        listLessonsForCourse(state.selectedCourseId).catch(() => []),
        listCourseFiles(state.selectedCourseId).catch(() => ({ files: [], schemaMissing: state.courseFilesSchemaMissing })),
      ]);
      state.lessonsByCourse.set(state.selectedCourseId, lessons);
      state.courseFilesByCourse.set(state.selectedCourseId, filesRes.files);
      state.courseFilesSchemaMissing = filesRes.schemaMissing;
    }

    if (state.activeLessonContext) {
      const updatedCourse = courses.find((c) => c.id === state.activeLessonContext!.course.id);
      const updatedLessons = state.lessonsByCourse.get(state.activeLessonContext.course.id) || [];
      const updatedLesson = updatedLessons.find((l) => l.id === state.activeLessonContext!.lesson.id);
      if (updatedCourse && updatedLesson && canWatchLesson(updatedCourse, updatedLesson)) {
        state.activeLessonContext = { course: updatedCourse, lesson: updatedLesson, lessons: updatedLessons };
        renderLessonTheaterUI();
      } else {
        closeTheater();
      }
    }

    if (state.activeReelId) {
      const list = getFilteredAndSortedReels();
      if (list.some((r) => r.id === state.activeReelId)) {
        openReelsFeed(state.activeReelId);
      } else if (list.length > 0) {
        openReelsFeed(list[0].id);
      } else {
        closeReelsFeed();
      }
    }
  } catch (err) {
    state.loadError = err instanceof Error ? err.message : 'تعذر تحميل بيانات المنصة من Supabase.';
  } finally {
    state.isLoading = false;
    renderCurrentView();
  }
}

function syncNavigationUI() {
  const allowed = getAllowedTabsForRole();
  const activeTab = state.currentView === 'course-detail' ? 'courses' : state.currentView;

  document.querySelectorAll('[data-view-tab]').forEach((btn) => {
    const tab = btn.getAttribute('data-view-tab') as AppView;
    btn.classList.toggle('hidden', !allowed.includes(tab));
    btn.classList.toggle('active', tab === activeTab);
  });

  els.sectionHome.classList.toggle('hidden', state.currentView !== 'home');
  els.sectionAdmin.classList.toggle('hidden', state.currentView !== 'admin');
  els.sectionSupervisor.classList.toggle('hidden', state.currentView !== 'supervisor');
  els.sectionTeacher.classList.toggle('hidden', state.currentView !== 'teacher');
  els.sectionStudy.classList.toggle('hidden', state.currentView !== 'study');
  els.sectionSupport.classList.toggle('hidden', state.currentView !== 'support');
  els.sectionSettings.classList.toggle('hidden', state.currentView !== 'settings');
  els.sectionCourses.classList.toggle(
    'hidden',
    state.currentView !== 'courses' && state.currentView !== 'my-courses',
  );
  els.sectionCourseDetail.classList.toggle('hidden', state.currentView !== 'course-detail');
  els.sectionCodes.classList.toggle('hidden', state.currentView !== 'codes');
  els.sectionVideos.classList.toggle('hidden', state.currentView !== 'videos');

  // Primary header action button strictly by role & active section
  let showPrimary = false;
  let primaryLabel = '';
  if (state.currentView === 'videos' && canPublishReels()) {
    showPrimary = true;
    primaryLabel = 'إضافة ريلز';
  } else if (state.currentView === 'course-detail' && state.selectedCourseId) {
    const c = state.courses.find((x) => x.id === state.selectedCourseId);
    if (c && canManageLessonsInCourse(c)) {
      showPrimary = true;
      primaryLabel = 'إضافة درس';
    }
  } else if (isAdmin() && (state.currentView === 'courses' || state.currentView === 'admin')) {
    showPrimary = true;
    primaryLabel = 'إضافة دورة';
  }
  els.headerPrimaryBtn.classList.toggle('hidden', !showPrimary);
  els.headerPrimaryLabel.textContent = primaryLabel;
  els.mobileAddCourseBtn.classList.toggle('hidden', !isAdmin());
  els.mobileAddBtn.classList.toggle('hidden', !canPublishReels());
  els.openUnlockModalBtn.classList.toggle('hidden', isTeacher() || isSupervisor());
}

function renderCurrentView() {
  if (!state.profile) return;
  syncNavigationUI();
  if (state.currentView === 'home') renderHomeView();
  else if (state.currentView === 'admin') renderAdminView();
  else if (state.currentView === 'supervisor') renderSupervisorView();
  else if (state.currentView === 'teacher') renderTeacherView();
  else if (state.currentView === 'study') renderStudyView();
  else if (state.currentView === 'support') renderSupportView();
  else if (state.currentView === 'settings') renderSettingsView();
  else if (state.currentView === 'courses' || state.currentView === 'my-courses') renderCoursesView();
  else if (state.currentView === 'course-detail') renderCourseDetail();
  else if (state.currentView === 'codes') renderCodesView();
  else if (state.currentView === 'videos') renderLibrary();
}

// =====================================================================
// 6. Home, Study Hours, Support, Admin, Supervisor & Teacher Renderers
// =====================================================================
function computeWeeklyStudyStats() {
  const dayNames = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const today = new Date();
  const days: Array<{ iso: string; label: string; seconds: number }> = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    days.push({ iso, label: dayNames[d.getDay()], seconds: 0 });
  }
  const dayMap = new Map(days.map((d) => [d.iso, d]));
  let totalWeekSeconds = 0;
  let completedLessons = new Set<string>();
  state.studyProgress.forEach((p) => {
    if (p.completed) completedLessons.add(p.lesson_id);
    const entry = dayMap.get(p.study_date);
    if (entry) {
      entry.seconds += Number(p.watched_seconds || 0);
      totalWeekSeconds += Number(p.watched_seconds || 0);
    }
  });
  const todaySeconds = days[days.length - 1]?.seconds || 0;
  return { days, totalWeekSeconds, todaySeconds, completedCount: completedLessons.size };
}

function renderHomeView() {
  const stats = computeWeeklyStudyStats();
  const enrolledCount = state.courses.filter((c) => c.is_activated).length;
  const publishedCourses = state.courses.filter((c) => c.is_published);

  els.homeContainer.innerHTML = `
    <section class="hero-strip">
      <div class="hero-copy">
        <h1 class="hero-title">أهلاً بك، ${escapeHtml(state.profile?.full_name || 'طالبنا العزيز')}</h1>
        <p class="hero-subtitle">منصة أفق التعليمية — تابع دوراتك المفعّلة، واستكشف الأساتذة، وشاهد الريلز التعليمية وساعات دراستك الأسبوعية.</p>
      </div>
      <div class="hero-actions">
        <button type="button" class="btn-primary" id="home-unlock-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"></path></svg>
          <span>تفعيل دورة بكود</span>
        </button>
        <button type="button" class="btn-secondary" id="home-my-courses-btn">دوراتي (${enrolledCount})</button>
      </div>
    </section>

    <div class="stats-grid">
      <div class="stat-box"><p class="stat-label">الدورات المتاحة</p><p class="stat-val font-mono-tabular">${publishedCourses.length}</p></div>
      <div class="stat-box"><p class="stat-label">دوراتي المفعّلة</p><p class="stat-val font-mono-tabular">${enrolledCount}</p></div>
      <div class="stat-box"><p class="stat-label">ساعات الأسبوع</p><p class="stat-val font-mono-tabular">${(stats.totalWeekSeconds / 3600).toFixed(1)} س</p></div>
      <div class="stat-box"><p class="stat-label">الريلز المنشورة</p><p class="stat-val font-mono-tabular">${state.reels.length}</p></div>
    </div>

    <div style="margin-bottom:2rem;">
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0.75rem; margin-bottom:1rem;">
        <h2 style="margin:0; font-size:1.15rem; font-weight:800; color:var(--text-primary);">الأساتذة في المنصة</h2>
        <button type="button" class="btn-secondary" id="home-browse-courses-btn" style="min-height:2.25rem;">عرض جميع الدورات</button>
      </div>
      ${
        state.teachers.length === 0
          ? `<div class="state-panel"><p class="state-text">لم تتم إضافة أساتذة بعد.</p></div>`
          : `<div class="teachers-grid">${state.teachers
              .map((t) => {
                const count = publishedCourses.filter((c) => c.teacher_id === t.id).length;
                return `
                  <article class="teacher-card">
                    <div style="display:flex; align-items:center; gap:0.85rem;">
                      <div class="teacher-avatar">
                        ${safeMediaUrl(t.avatar_url) ? `<img src="${escapeHtml(safeMediaUrl(t.avatar_url))}" alt="${escapeHtml(t.name)}" style="width:100%; height:100%; object-fit:cover;" />` : escapeHtml(t.name.slice(0, 2))}
                      </div>
                      <div style="min-width:0;">
                        <h3 style="margin:0; font-size:0.95rem; font-weight:700; color:var(--text-primary);">${escapeHtml(t.name)}</h3>
                        <p style="margin:0.2rem 0 0; font-size:0.75rem; font-weight:600; color:var(--accent);">${count} دورات متاحة</p>
                      </div>
                    </div>
                    <p style="margin:0; font-size:0.8125rem; color:var(--text-muted); line-height:1.6;">${escapeHtml(t.bio || 'أستاذ معتمد في منصة أفق التعليمية.')}</p>
                  </article>
                `;
              })
              .join('')}</div>`
      }
    </div>
  `;

  document.getElementById('home-unlock-btn')?.addEventListener('click', () => openUnlockCourseModal(null));
  document.getElementById('home-my-courses-btn')?.addEventListener('click', () => setCurrentView('my-courses'));
  document.getElementById('home-browse-courses-btn')?.addEventListener('click', () => setCurrentView('courses'));
}

function renderStudyView() {
  const stats = computeWeeklyStudyStats();
  const maxSeconds = Math.max(60, ...stats.days.map((d) => d.seconds));
  const totalMins = Math.round(stats.totalWeekSeconds / 60);
  const todayMins = Math.round(stats.todaySeconds / 60);

  els.studyContainer.innerHTML = `
    <section class="hero-strip">
      <div class="hero-copy">
        <h1 class="hero-title">ساعات الدراسة الأسبوعية</h1>
        <p class="hero-subtitle">يُحتسب وقت مشاهدتك الفعلي للدروس تلقائياً ويُحفظ في قاعدة البيانات لمتابعة إنجازك.</p>
      </div>
    </section>

    <div class="stats-grid">
      <div class="stat-box"><p class="stat-label">إجمالي الأسبوع</p><p class="stat-val font-mono-tabular">${(stats.totalWeekSeconds / 3600).toFixed(1)} ساعة</p></div>
      <div class="stat-box"><p class="stat-label">دقائق الأسبوع</p><p class="stat-val font-mono-tabular">${totalMins} د</p></div>
      <div class="stat-box"><p class="stat-label">دراسة اليوم</p><p class="stat-val font-mono-tabular">${todayMins} د</p></div>
      <div class="stat-box"><p class="stat-label">دروس مكتملة</p><p class="stat-val font-mono-tabular">${stats.completedCount}</p></div>
    </div>

    <div class="panel-card">
      <h2 style="margin:0 0 1rem; font-size:1rem; font-weight:800; color:var(--text-primary);">توزيع ساعات المشاهدة خلال آخر 7 أيام</h2>
      <div class="study-chart">
        ${stats.days
          .map((d) => {
            const pct = Math.round((d.seconds / maxSeconds) * 100);
            const mins = Math.round(d.seconds / 60);
            return `
              <div class="study-bar-col">
                <span class="font-mono-tabular" style="font-size:0.72rem; font-weight:700; color:var(--accent);">${mins}د</span>
                <div class="study-bar-track">
                  <div class="study-bar-fill" style="height:${Math.max(4, pct)}%;"></div>
                </div>
                <span style="font-size:0.72rem; color:var(--text-muted);">${d.label}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function renderSettingsView() {
  const p = state.profile;
  if (!p) return;
  const allowed = getAllowedTabsForRole();

  const quickNavItems: Array<{ view: AppView; title: string; subtitle: string; icon: string }> = [];
  if (allowed.includes('admin')) {
    quickNavItems.push({
      view: 'admin',
      title: 'لوحة المسؤول الرئيسي',
      subtitle: 'إدارة الحسابات والأساتذة والدورات وسجل العمليات',
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"></path></svg>',
    });
  }
  if (allowed.includes('supervisor')) {
    quickNavItems.push({
      view: 'supervisor',
      title: 'لوحة تحكم المشرف',
      subtitle: 'متابعة الطلاب والأكواد واستفسارات الدعم',
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>',
    });
  }
  if (allowed.includes('teacher')) {
    quickNavItems.push({
      view: 'teacher',
      title: 'لوحة الأستاذ',
      subtitle: 'إدارة الحصص والملفات في دوراتك المسندة',
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="14" x="3" y="4" rx="2"></rect><path d="M8 21h8"></path><path d="M12 18v3"></path></svg>',
    });
  }
  if (allowed.includes('home')) {
    quickNavItems.push({
      view: 'home',
      title: 'الرئيسية والأساتذة',
      subtitle: 'ملخص نشاطك وقائمة الأساتذة في المنصة',
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>',
    });
  }
  if (allowed.includes('study')) {
    quickNavItems.push({
      view: 'study',
      title: 'ساعات الدراسة',
      subtitle: 'إحصائيات المشاهدة والدروس المكتملة أسبوعياً',
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>',
    });
  }
  if (allowed.includes('support')) {
    quickNavItems.push({
      view: 'support',
      title: 'خدمة الطلاب',
      subtitle: 'إرسال استفسار أو متابعة الردود مع المشرف',
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>',
    });
  }

  els.settingsContainer.innerHTML = `
    <section class="hero-strip">
      <div class="hero-copy">
        <h1 class="hero-title">الإعدادات والحساب</h1>
        <p class="hero-subtitle">إدارة بيانات حسابك، وتفضيلات مشاهدة الريلز، والأمان، والوصول السريع إلى جميع أقسام المنصة.</p>
      </div>
      <div class="hero-actions">
        <button type="button" class="btn-ghost-danger" id="settings-logout-btn">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
            <polyline points="16 17 21 12 16 7"></polyline>
            <line x1="21" y1="12" x2="9" y2="12"></line>
          </svg>
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </section>

    <div class="settings-grid">
      <!-- Account Profile Card -->
      <div class="panel-card">
        <div class="section-heading-row" style="margin-bottom:1rem;">
          <span class="section-heading-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path>
              <circle cx="12" cy="7" r="4"></circle>
            </svg>
          </span>
          <h2 style="margin:0; font-size:1.05rem; font-weight:800; color:var(--text-primary);">بيانات الحساب الشخصي</h2>
        </div>

        <div class="storage-summary" style="margin-bottom:0;">
          <div class="storage-row">
            <span style="color:var(--text-muted);">الاسم الكامل</span>
            <strong style="color:var(--text-primary);">${escapeHtml(p.full_name || 'مستخدم أفق')}</strong>
          </div>
          <div class="storage-row">
            <span style="color:var(--text-muted);">البريد الإلكتروني</span>
            <span dir="ltr" class="font-mono-tabular" style="font-size:0.8rem; color:var(--text-secondary);">${escapeHtml(p.email)}</span>
          </div>
          <div class="storage-row">
            <span style="color:var(--text-muted);">نوع الحساب</span>
            <span class="role-tag ${p.role}">${ROLE_LABELS[p.role]}</span>
          </div>
          <div class="storage-row">
            <span style="color:var(--text-muted);">حالة الحساب</span>
            <span class="status-tag ${p.is_active ? 'success' : 'danger'}">${p.is_active ? 'مفعّل' : 'معطّل'}</span>
          </div>
        </div>
      </div>

      <!-- Quick Platform Access -->
      <div class="panel-card">
        <div class="section-heading-row" style="margin-bottom:1rem;">
          <span class="section-heading-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect width="7" height="7" x="3" y="3" rx="1"></rect>
              <rect width="7" height="7" x="14" y="3" rx="1"></rect>
              <rect width="7" height="7" x="14" y="14" rx="1"></rect>
              <rect width="7" height="7" x="3" y="14" rx="1"></rect>
            </svg>
          </span>
          <h2 style="margin:0; font-size:1.05rem; font-weight:800; color:var(--text-primary);">أقسام المنصة ولوحة التحكم</h2>
        </div>

        <div class="settings-nav-grid">
          ${quickNavItems
            .map(
              (item) => `
            <button type="button" class="settings-link-card" data-settings-nav="${item.view}">
              <span class="settings-link-icon" aria-hidden="true">${item.icon}</span>
              <span style="min-width:0; display:flex; flex-direction:column; gap:0.15rem;">
                <strong style="font-size:0.84rem; font-weight:700; color:var(--text-primary);">${escapeHtml(item.title)}</strong>
                <span style="font-size:0.71rem; color:var(--text-muted); line-height:1.4;">${escapeHtml(item.subtitle)}</span>
              </span>
            </button>
          `,
            )
            .join('')}
        </div>
      </div>

      <!-- Theme & Playback Preferences -->
      <div class="panel-card">
        <div class="section-heading-row" style="margin-bottom:1rem;">
          <span class="section-heading-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="4"></circle>
              <path d="M12 2v2"></path>
              <path d="M12 20v2"></path>
              <path d="m4.93 4.93 1.41 1.41"></path>
              <path d="m17.66 17.66 1.41 1.41"></path>
              <path d="M2 12h2"></path>
              <path d="M20 12h2"></path>
              <path d="m6.34 17.66-1.41 1.41"></path>
              <path d="m19.07 4.93-1.41 1.41"></path>
            </svg>
          </span>
          <h2 style="margin:0; font-size:1.05rem; font-weight:800; color:var(--text-primary);">المظهر وتفضيلات التشغيل</h2>
        </div>

        <div class="form-stack">
          <div>
            <span class="field-label">مظهر المنصة</span>
            <div class="theme-mode-grid">
              <button type="button" class="theme-mode-btn ${state.themeMode === 'light' ? 'active' : ''}" data-theme-choice="light">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="4"></circle>
                  <path d="M12 2v2"></path><path d="M12 20v2"></path>
                  <path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path>
                  <path d="M2 12h2"></path><path d="M20 12h2"></path>
                </svg>
                <span>الوضع الفاتح</span>
              </button>
              <button type="button" class="theme-mode-btn ${state.themeMode === 'dark' ? 'active' : ''}" data-theme-choice="dark">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>
                </svg>
                <span>الوضع الداكن</span>
              </button>
            </div>
          </div>

          <label class="checkbox-label">
            <input id="settings-reels-muted-cb" type="checkbox" class="checkbox-input" ${state.reelsMuted ? 'checked' : ''} />
            <span>فتح الريلز بصوت مكتوم افتراضياً</span>
          </label>

          <div>
            <label for="settings-reels-speed-select" class="field-label">سرعة تشغيل الريلز الافتراضية</label>
            <select id="settings-reels-speed-select" class="select-input">
              ${REELS_SPEEDS.map((spd) => `<option value="${spd}" ${state.reelsSpeed === spd ? 'selected' : ''}>${spd}x</option>`).join('')}
            </select>
          </div>
        </div>
      </div>

      <!-- Password Change Card -->
      <div class="panel-card">
        <div class="section-heading-row" style="margin-bottom:1rem;">
          <span class="section-heading-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
            </svg>
          </span>
          <h2 style="margin:0; font-size:1.05rem; font-weight:800; color:var(--text-primary);">تغيير كلمة المرور</h2>
        </div>

        <form id="settings-password-form" class="form-stack">
          <div class="form-grid-2">
            <div>
              <label for="settings-new-pass" class="field-label">كلمة المرور الجديدة</label>
              <input id="settings-new-pass" type="password" required minlength="6" dir="ltr" class="text-input" placeholder="6 أحرف على الأقل" />
            </div>
            <div>
              <label for="settings-confirm-pass" class="field-label">تأكيد كلمة المرور</label>
              <input id="settings-confirm-pass" type="password" required minlength="6" dir="ltr" class="text-input" placeholder="أعد كتابتها" />
            </div>
          </div>
          <button type="submit" id="settings-pass-submit-btn" class="btn-primary" style="align-self:flex-start;">تحديث كلمة المرور</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('settings-logout-btn')?.addEventListener('click', performLogout);
  document.querySelectorAll('[data-settings-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.getAttribute('data-settings-nav') as AppView | null;
      if (v) setCurrentView(v);
    });
  });

  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-theme-choice') === 'dark' ? 'dark' : 'light';
      state.themeMode = mode;
      document.documentElement.dataset.theme = mode;
      try {
        localStorage.setItem('ofoq_theme', mode);
      } catch {}
      document.querySelectorAll('[data-theme-choice]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-theme-choice') === mode);
      });
      showToast('success', mode === 'dark' ? 'تم تفعيل الوضع الداكن.' : 'تم تفعيل الوضع الفاتح.');
    });
  });

  document.getElementById('settings-reels-muted-cb')?.addEventListener('change', (e) => {
    const checked = (e.currentTarget as HTMLInputElement).checked;
    state.reelsMuted = checked;
    try {
      localStorage.setItem('ofoq_reels_muted', checked ? '1' : '0');
    } catch {}
    showToast('success', checked ? 'سيتم فتح الريلز بصوت مكتوم.' : 'سيتم تشغيل الريلز بالصوت مباشرة.');
  });

  document.getElementById('settings-reels-speed-select')?.addEventListener('change', (e) => {
    const val = Number((e.currentTarget as HTMLSelectElement).value);
    if (REELS_SPEEDS.includes(val)) {
      state.reelsSpeed = val;
      try {
        localStorage.setItem('ofoq_reels_speed', String(val));
      } catch {}
      showToast('success', `تم ضبط سرعة الريلز الافتراضية على ${val}x.`);
    }
  });

  document.getElementById('settings-password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const passInput = document.getElementById('settings-new-pass') as HTMLInputElement;
    const confirmInput = document.getElementById('settings-confirm-pass') as HTMLInputElement;
    const submitBtn = document.getElementById('settings-pass-submit-btn') as HTMLButtonElement;
    if (passInput.value !== confirmInput.value) {
      showToast('error', 'كلمتا المرور غير متطابقتين.');
      return;
    }
    submitBtn.disabled = true;
    try {
      await updateCurrentUserPassword(passInput.value);
      passInput.value = '';
      confirmInput.value = '';
      showToast('success', 'تم تحديث كلمة المرور بنجاح.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'تعذر تحديث كلمة المرور.');
    } finally {
      submitBtn.disabled = false;
    }
  });
}

function renderSupportView() {
  const staffMode = isAdmin() || isSupervisor();
  const statusLabels: Record<string, string> = {
    new: 'جديد',
    in_progress: 'قيد المعالجة',
    resolved: 'تم الحل',
  };
  const statusClass: Record<string, string> = {
    new: 'info',
    in_progress: 'warn',
    resolved: 'success',
  };

  const q = state.supportSearch.trim().toLowerCase();
  const filteredTickets = state.supportRequests.filter((t) => {
    if (!q) return true;
    return (
      t.subject.toLowerCase().includes(q) ||
      t.message.toLowerCase().includes(q) ||
      (t.student?.full_name || '').toLowerCase().includes(q) ||
      (t.student?.email || '').toLowerCase().includes(q)
    );
  });

  els.supportContainer.innerHTML = `
    <section class="hero-strip">
      <div class="hero-copy">
        <h1 class="hero-title">خدمة الطلاب والدعم الفني</h1>
        <p class="hero-subtitle">
          ${
            staffMode
              ? 'استقبل استفسارات الطلاب، وراجع حالات التفعيل، وسجّل الملاحظات والردود مع تحديث حالة كل طلب.'
              : 'تواصل مباشرة مع المشرف لطرح استفساراتك حول الدورات أو أكواد التفعيل أو تسجيل الدخول.'
          }
        </p>
      </div>
    </section>

    ${
      !staffMode
        ? `
      <div class="panel-card" style="margin-bottom:1.75rem;">
        <h2 style="margin:0 0 0.85rem; font-size:1rem; font-weight:800; color:var(--text-primary);">إرسال استفسار جديد للمشرف</h2>
        <form id="support-create-form" class="form-stack">
          <div>
            <label for="support-subject-input" class="field-label">عنوان الاستفسار <span style="color:var(--danger);">*</span></label>
            <input id="support-subject-input" type="text" required maxlength="120" class="text-input" placeholder="مثال: مساعدة في تفعيل كود دورة الرياضيات" />
          </div>
          <div>
            <label for="support-message-input" class="field-label">تفاصيل الرسالة <span style="color:var(--danger);">*</span></label>
            <textarea id="support-message-input" rows="3" required maxlength="1500" class="textarea-input" placeholder="اكتب تفاصيل المشكلة أو الاستفسار هنا..."></textarea>
          </div>
          <button type="submit" id="support-submit-btn" class="btn-primary" style="align-self:flex-start;">إرسال الطلب</button>
        </form>
      </div>
      `
        : `
      <div class="toolbar" style="margin-bottom:1.25rem;">
        <div class="search-wrap">
          <input id="support-search-input" type="search" class="search-input" value="${escapeHtml(state.supportSearch)}" placeholder="ابحث باسم الطالب أو بريده أو موضوع الطلب..." />
        </div>
      </div>
      `
    }

    <div style="display:flex; flex-direction:column; gap:1rem;" id="support-tickets-list">
      ${
        filteredTickets.length === 0
          ? `<div class="state-panel"><p class="state-text">لا توجد طلبات دعم حالياً.</p></div>`
          : filteredTickets
              .map(
                (ticket) => `
          <article class="ticket-card" data-ticket-id="${escapeHtml(ticket.id)}">
            <div style="display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:space-between; gap:0.75rem;">
              <div>
                <h3 style="margin:0; font-size:1rem; font-weight:700; color:var(--text-primary);">${escapeHtml(ticket.subject)}</h3>
                <p style="margin:0.25rem 0 0; font-size:0.75rem; color:var(--text-muted);">
                  ${staffMode ? `${escapeHtml(ticket.student?.full_name || 'طالب')} (${escapeHtml(ticket.student?.email || '')}) · ` : ''}${formatRelativeArabicDate(ticket.created_at)}
                </p>
              </div>
              <div style="display:flex; align-items:center; gap:0.5rem;">
                <span class="status-tag ${statusClass[ticket.status] || 'info'}">${statusLabels[ticket.status] || ticket.status}</span>
                ${
                  staffMode
                    ? `<select class="select-input support-status-select" style="width:auto; height:2.2rem; font-size:0.75rem;" data-ticket-id="${escapeHtml(ticket.id)}">
                        <option value="new" ${ticket.status === 'new' ? 'selected' : ''}>جديد</option>
                        <option value="in_progress" ${ticket.status === 'in_progress' ? 'selected' : ''}>قيد المعالجة</option>
                        <option value="resolved" ${ticket.status === 'resolved' ? 'selected' : ''}>تم الحل</option>
                      </select>`
                    : ''
                }
              </div>
            </div>
            <p style="margin:0; font-size:0.875rem; color:var(--text-secondary); line-height:1.65; white-space:pre-line;">${escapeHtml(ticket.message)}</p>
            <div class="ticket-notes">
              ${(ticket.notes || [])
                .map(
                  (n) => `
                <div class="ticket-note-item">
                  <div style="display:flex; justify-content:space-between; margin-bottom:0.25rem; font-size:0.72rem; color:var(--text-muted);">
                    <span>${escapeHtml(n.author?.full_name || 'الدعم')} ${n.is_internal ? '(ملاحظة داخلية)' : ''}</span>
                    <span>${formatRelativeArabicDate(n.created_at)}</span>
                  </div>
                  <p style="margin:0; color:var(--text-primary);">${escapeHtml(n.note)}</p>
                </div>
              `,
                )
                .join('')}
              <form class="support-note-form" data-ticket-id="${escapeHtml(ticket.id)}" style="display:flex; flex-wrap:wrap; gap:0.5rem; margin-top:0.35rem;">
                <input type="text" required class="text-input" style="flex:1; min-width:12rem;" placeholder="${staffMode ? 'أضف رداً أو ملاحظة للطالب...' : 'أضف متابعة على طلبك...'}" />
                ${
                  staffMode
                    ? `<label class="checkbox-label" style="font-size:0.75rem;"><input type="checkbox" class="checkbox-input note-internal-cb" /><span>ملاحظة داخلية</span></label>`
                    : ''
                }
                <button type="submit" class="btn-secondary">إرسال</button>
              </form>
            </div>
          </article>
        `,
              )
              .join('')
      }
    </div>
  `;

  document.getElementById('support-search-input')?.addEventListener('input', (e) => {
    state.supportSearch = (e.target as HTMLInputElement).value;
    renderSupportView();
  });

  document.getElementById('support-create-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.profile) return;
    const subj = (document.getElementById('support-subject-input') as HTMLInputElement).value.trim();
    const msg = (document.getElementById('support-message-input') as HTMLTextAreaElement).value.trim();
    if (!subj || !msg) return;
    try {
      await createSupportRequest(state.profile.id, subj, msg);
      showToast('success', 'تم إرسال استفسارك بنجاح إلى المشرف.');
      await refreshAll();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'تعذر إرسال الطلب.');
    }
  });

  document.querySelectorAll('.support-status-select').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      const el = e.currentTarget as HTMLSelectElement;
      const tid = el.getAttribute('data-ticket-id');
      if (!tid) return;
      try {
        await updateSupportStatus(tid, el.value as 'new' | 'in_progress' | 'resolved');
        showToast('success', 'تم تحديث حالة الطلب.');
        await refreshAll();
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'تعذر تحديث الحالة.');
      }
    });
  });

  document.querySelectorAll('.support-note-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.profile) return;
      const f = e.currentTarget as HTMLFormElement;
      const tid = f.getAttribute('data-ticket-id');
      const input = f.querySelector('input[type="text"]') as HTMLInputElement;
      const internalCb = f.querySelector('.note-internal-cb') as HTMLInputElement | null;
      if (!tid || !input.value.trim()) return;
      try {
        await addSupportNote(tid, state.profile.id, input.value.trim(), Boolean(internalCb?.checked));
        showToast('success', 'تمت إضافة الرد.');
        await refreshAll();
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'تعذر إضافة الملاحظة.');
      }
    });
  });
}

function renderAdminView() {
  if (!isAdmin()) return;
  const usersCount = state.adminUsers.length;
  const coursesCount = state.courses.length;
  const teachersCount = state.teachers.length;
  const unusedCodesCount = state.codes.filter((c) => c.status === 'unused').length;

  let bodyHtml = '';
  if (state.adminTab === 'users') {
    const q = state.adminUserSearch.trim().toLowerCase();
    const list = state.adminUsers.filter(
      (u) => !q || u.full_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
    );
    bodyHtml = `
      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:0.75rem; margin-bottom:1rem;">
        <input id="admin-user-search" type="search" class="search-input" style="max-width:22rem;" value="${escapeHtml(state.adminUserSearch)}" placeholder="ابحث بالاسم أو البريد الإلكتروني..." />
        <button type="button" class="btn-primary" id="admin-new-user-btn">+ إنشاء حساب جديد</button>
      </div>
      <div class="lessons-list-card">
        ${list
          .map(
            (u) => `
          <div class="lesson-row">
            <div style="min-width:0; flex:1 1 14rem;">
              <div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem;">
                <strong style="color:var(--text-primary); font-size:0.9rem;">${escapeHtml(u.full_name)}</strong>
                <span class="role-tag ${u.role}">${ROLE_LABELS[u.role]}</span>
                <span class="status-tag ${u.is_active ? 'success' : 'danger'}">${u.is_active ? 'مفعّل' : 'معطّل'}</span>
              </div>
              <p style="margin:0.25rem 0 0; font-size:0.75rem; color:var(--text-muted);" dir="ltr">${escapeHtml(u.email)}</p>
            </div>
            <div class="lesson-row-actions">
              <button type="button" class="btn-secondary" style="min-height:2.15rem; font-size:0.75rem;" data-user-action="edit" data-user-id="${escapeHtml(u.id)}">تعديل</button>
              ${
                u.id !== state.profile?.id
                  ? `<button type="button" class="btn-ghost-danger" style="min-height:2.15rem; font-size:0.75rem;" data-user-action="delete" data-user-id="${escapeHtml(u.id)}">حذف</button>`
                  : ''
              }
            </div>
          </div>
        `,
          )
          .join('')}
      </div>
    `;
  } else if (state.adminTab === 'teachers') {
    bodyHtml = `
      <div style="display:flex; justify-content:flex-end; margin-bottom:1rem;">
        <button type="button" class="btn-primary" id="admin-new-teacher-btn">+ إضافة أستاذ جديد</button>
      </div>
      <div class="teachers-grid">
        ${state.teachers
          .map((t) => {
            const tCourses = state.courses.filter((c) => c.teacher_id === t.id);
            const linkedUser = state.adminUsers.find((u) => u.id === t.user_id);
            return `
              <article class="teacher-card">
                <div style="display:flex; align-items:center; gap:0.85rem;">
                  <div class="teacher-avatar">
                    ${safeMediaUrl(t.avatar_url) ? `<img src="${escapeHtml(safeMediaUrl(t.avatar_url))}" alt="${escapeHtml(t.name)}" style="width:100%; height:100%; object-fit:cover;" />` : escapeHtml(t.name.slice(0, 2))}
                  </div>
                  <div style="min-width:0; flex:1;">
                    <h3 style="margin:0; font-size:0.95rem; font-weight:700; color:var(--text-primary);">${escapeHtml(t.name)}</h3>
                    <p style="margin:0.2rem 0 0; font-size:0.72rem; color:var(--text-muted);">${linkedUser ? escapeHtml(linkedUser.email) : 'غير مربوط بحساب دخول'}</p>
                  </div>
                  <span class="status-tag ${t.is_active ? 'success' : 'danger'}">${t.is_active ? 'نشط' : 'معطّل'}</span>
                </div>
                <p style="margin:0; font-size:0.8125rem; color:var(--text-secondary); line-height:1.6;">${escapeHtml(t.bio || 'لا توجد نبذة.')}</p>
                <div style="display:flex; align-items:center; justify-content:space-between; margin-top:auto; padding-top:0.55rem; border-top:1px solid var(--border-subtle);">
                  <span style="font-size:0.75rem; font-weight:600; color:var(--accent);">${tCourses.length} دورات مسندة</span>
                  <button type="button" class="btn-secondary" style="min-height:2.15rem; font-size:0.75rem;" data-edit-teacher="${escapeHtml(t.id)}">تعديل</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;
  } else if (state.adminTab === 'courses') {
    bodyHtml = `
      <div style="display:flex; justify-content:flex-end; margin-bottom:1rem;">
        <button type="button" class="btn-primary" id="admin-new-course-btn">+ إضافة دورة جديدة</button>
      </div>
      <div class="lessons-list-card">
        ${
          state.courses.length === 0
            ? `<div style="padding:1.5rem; text-align:center; color:var(--text-muted);">لا توجد دورات بعد.</div>`
            : state.courses
                .map(
                  (c) => `
            <div class="lesson-row">
              <div style="min-width:0; flex:1 1 14rem;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem;">
                  <strong style="color:var(--text-primary);">${escapeHtml(c.title)}</strong>
                  <span class="status-tag ${c.is_published ? 'success' : 'warn'}">${c.is_published ? 'منشورة' : 'مخفية'}</span>
                </div>
                <p style="margin:0.25rem 0 0; font-size:0.75rem; color:var(--text-muted);">
                  الأستاذ: ${escapeHtml(c.teacher?.name || 'غير محدد')} · ${c.published_lessons_count || 0} دروس منشورة
                </p>
              </div>
              <div class="lesson-row-actions">
                <button type="button" class="btn-secondary" style="min-height:2.15rem; font-size:0.75rem;" data-course-admin-open="${escapeHtml(c.id)}">إدارة الدروس</button>
                <button type="button" class="btn-secondary" style="min-height:2.15rem; font-size:0.75rem;" data-course-admin-edit="${escapeHtml(c.id)}">تعديل</button>
                <button type="button" class="btn-ghost-danger" style="min-height:2.15rem; font-size:0.75rem;" data-course-admin-delete="${escapeHtml(c.id)}">حذف</button>
              </div>
            </div>
          `,
                )
                .join('')
        }
      </div>
    `;
  } else if (state.adminTab === 'migration') {
    const leg = state.localLegacySummary;
    bodyHtml = `
      <div class="panel-card">
        <h2 style="margin:0 0 0.5rem; font-size:1.05rem; font-weight:800; color:var(--text-primary);">ترحيل البيانات المحلية (IndexedDB) إلى Supabase</h2>
        <p style="margin:0 0 1rem; font-size:0.85rem; color:var(--text-muted); line-height:1.7;">
          يقوم هذا المساعد بفحص المتصفح بحثاً عن الدورات والدروس والفيديوهات والريلز المحفوظة محلياً سابقاً، ورفعها تلقائياً إلى قاعدة بيانات وتخزين Supabase.
        </p>
        <div class="storage-summary" style="margin-bottom:1rem;">
          <div class="storage-row"><span>الدورات المحلية المكتشفة</span><strong class="font-mono-tabular">${leg?.coursesCount || 0}</strong></div>
          <div class="storage-row"><span>الدروس المحلية المكتشفة</span><strong class="font-mono-tabular">${leg?.lessonsCount || 0}</strong></div>
          <div class="storage-row"><span>الريلز المحلية المكتشفة</span><strong class="font-mono-tabular">${leg?.reelsCount || 0}</strong></div>
        </div>
        <p id="migration-progress-text" style="margin:0 0 0.85rem; font-size:0.8125rem; font-weight:600; color:var(--accent);"></p>
        <button type="button" id="run-local-migration-btn" class="btn-primary" ${!leg?.hasAny ? 'disabled' : ''}>
          ${leg?.hasAny ? 'بدء ترحيل البيانات المحلية إلى Supabase' : 'لا توجد بيانات محلية للترحيل على هذا المتصفح'}
        </button>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="lessons-list-card">
        ${
          state.auditLogs.length === 0
            ? `<div style="padding:1.5rem; text-align:center; color:var(--text-muted);">سجل العمليات فارغ حالياً.</div>`
            : state.auditLogs
                .map(
                  (log) => `
            <div class="lesson-row">
              <div style="min-width:0; flex:1 1 14rem;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem;">
                  <strong style="color:var(--accent); font-size:0.85rem;" dir="ltr">${escapeHtml(log.action)}</strong>
                  <span style="font-size:0.75rem; color:var(--text-secondary);">${escapeHtml(log.actor?.full_name || log.actor?.email || 'النظام')}</span>
                </div>
                <p style="margin:0.2rem 0 0; font-size:0.72rem; color:var(--text-muted);" dir="ltr">${escapeHtml(log.target_type)} ${escapeHtml(JSON.stringify(log.details || {}))}</p>
              </div>
              <span style="font-size:0.72rem; color:var(--text-dim);">${formatRelativeArabicDate(log.created_at)}</span>
            </div>
          `,
                )
                .join('')
        }
      </div>
    `;
  }

  els.adminContainer.innerHTML = `
    <section class="hero-strip">
      <div class="hero-copy">
        <h1 class="hero-title">لوحة تحكم المسؤول الرئيسي</h1>
        <p class="hero-subtitle">إدارة شاملة للحسابات، الأستاذة، الدورات، الدروس، أكواد التفعيل، الريلز، وسجل العمليات.</p>
      </div>
    </section>

    <div class="stats-grid">
      <div class="stat-box"><p class="stat-label">إجمالي الحسابات</p><p class="stat-val font-mono-tabular">${usersCount}</p></div>
      <div class="stat-box"><p class="stat-label">الأساتذة</p><p class="stat-val font-mono-tabular">${teachersCount}</p></div>
      <div class="stat-box"><p class="stat-label">الدورات</p><p class="stat-val font-mono-tabular">${coursesCount}</p></div>
      <div class="stat-box"><p class="stat-label">أكواد غير مستخدمة</p><p class="stat-val font-mono-tabular">${unusedCodesCount}</p></div>
    </div>

    <div class="dash-subtabs">
      <button type="button" class="dash-subtab-btn ${state.adminTab === 'users' ? 'active' : ''}" data-admin-tab="users">إدارة الحسابات</button>
      <button type="button" class="dash-subtab-btn ${state.adminTab === 'teachers' ? 'active' : ''}" data-admin-tab="teachers">إدارة الأستاذة</button>
      <button type="button" class="dash-subtab-btn ${state.adminTab === 'courses' ? 'active' : ''}" data-admin-tab="courses">إدارة الدورات</button>
      <button type="button" class="dash-subtab-btn ${state.adminTab === 'migration' ? 'active' : ''}" data-admin-tab="migration">ترحيل البيانات المحلية</button>
      <button type="button" class="dash-subtab-btn ${state.adminTab === 'logs' ? 'active' : ''}" data-admin-tab="logs">سجل العمليات</button>
    </div>

    ${bodyHtml}
  `;

  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.adminTab = btn.getAttribute('data-admin-tab') as typeof state.adminTab;
      renderAdminView();
    });
  });

  document.getElementById('admin-user-search')?.addEventListener('input', (e) => {
    state.adminUserSearch = (e.target as HTMLInputElement).value;
    renderAdminView();
  });
  document.getElementById('admin-new-user-btn')?.addEventListener('click', () => openUserModal('admin', 'create', null));
  document.getElementById('admin-new-teacher-btn')?.addEventListener('click', () => openTeacherModal(null));
  document.getElementById('admin-new-course-btn')?.addEventListener('click', () => openCourseCreateModal());

  document.querySelectorAll('[data-user-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.getAttribute('data-user-id');
      const act = btn.getAttribute('data-user-action');
      const target = state.adminUsers.find((u) => u.id === uid);
      if (!target) return;
      if (act === 'edit') {
        openUserModal('admin', 'edit', target);
      } else if (act === 'delete') {
        openDeleteModal('user', target);
      }
    });
  });

  document.querySelectorAll('[data-edit-teacher]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tid = btn.getAttribute('data-edit-teacher');
      const t = state.teachers.find((x) => x.id === tid);
      if (t) openTeacherModal(t);
    });
  });

  document.querySelectorAll('[data-course-admin-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.getAttribute('data-course-admin-open');
      if (cid) setCurrentView('course-detail', cid);
    });
  });
  document.querySelectorAll('[data-course-admin-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.getAttribute('data-course-admin-edit');
      const c = state.courses.find((x) => x.id === cid);
      if (c) openCourseEditModal(c);
    });
  });
  document.querySelectorAll('[data-course-admin-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.getAttribute('data-course-admin-delete');
      const c = state.courses.find((x) => x.id === cid);
      if (c) openDeleteModal('course', c);
    });
  });

  document.getElementById('run-local-migration-btn')?.addEventListener('click', async (e) => {
    if (!state.profile) return;
    const btn = e.currentTarget as HTMLButtonElement;
    const statusEl = document.getElementById('migration-progress-text');
    btn.disabled = true;
    try {
      const res = await migrateLocalDataToSupabase(state.profile.id, (msg) => {
        if (statusEl) statusEl.textContent = msg;
      });
      showToast('success', `تم ترحيل ${res.courses} دورة و${res.lessons} درس و${res.reels} ريلز إلى Supabase.`);
      await refreshAll();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'تعذر إكمال الترحيل.');
    } finally {
      btn.disabled = false;
    }
  });
}

function renderSupervisorView() {
  if (!isSupervisor() && !isAdmin()) return;
  const q = state.supervisorStudentSearch.trim().toLowerCase();
  const students = state.supervisorStudents.filter(
    (s) => !q || s.full_name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q),
  );
  const myCodes = state.codes.filter((c) => c.created_by === state.profile?.id);
  const openTickets = state.supportRequests.filter((t) => t.status !== 'resolved').length;

  els.supervisorContainer.innerHTML = `
    <section class="hero-strip">
      <div class="hero-copy">
        <h1 class="hero-title">لوحة تحكم المشرف</h1>
        <p class="hero-subtitle">إدارة حسابات الطلاب وتغيير كلمات المرور، استعراض جميع الدورات والحصص المفعّلة لك تلقائياً، خدمة الطلاب، وأكواد التفعيل والريلز.</p>
      </div>
      <div class="hero-actions">
        <button type="button" class="btn-secondary" id="sup-go-courses-btn">الدورات والحصص (${state.courses.length})</button>
        <button type="button" class="btn-secondary" id="sup-go-support-btn">خدمة الطلاب (${openTickets})</button>
        <button type="button" class="btn-secondary" id="sup-go-codes-btn">أكواد التفعيل (${myCodes.length})</button>
        <button type="button" class="btn-primary" id="sup-new-student-btn">+ إضافة طالب</button>
      </div>
    </section>

    <div class="stats-grid">
      <div class="stat-box"><p class="stat-label">حسابات الطلاب</p><p class="stat-val font-mono-tabular">${state.supervisorStudents.length}</p></div>
      <div class="stat-box"><p class="stat-label">الدورات المفعّلة لك</p><p class="stat-val font-mono-tabular">${state.courses.length}</p></div>
      <div class="stat-box"><p class="stat-label">طلبات دعم مفتوحة</p><p class="stat-val font-mono-tabular">${openTickets}</p></div>
      <div class="stat-box"><p class="stat-label">أكواد أنشأتها</p><p class="stat-val font-mono-tabular">${myCodes.length}</p></div>
    </div>

    <div class="toolbar" style="margin-bottom:1rem;">
      <div class="search-wrap">
        <input id="sup-student-search" type="search" class="search-input" value="${escapeHtml(state.supervisorStudentSearch)}" placeholder="ابحث عن طالب بالاسم أو البريد الإلكتروني..." />
      </div>
    </div>

    <div class="lessons-list-card">
      ${
        students.length === 0
          ? `<div style="padding:1.5rem; text-align:center; color:var(--text-muted);">لا توجد حسابات طلاب مطابقة.</div>`
          : students
              .map(
                (st) => `
          <div class="lesson-row">
            <div style="min-width:0; flex:1 1 14rem;">
              <div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem;">
                <strong style="color:var(--text-primary);">${escapeHtml(st.full_name)}</strong>
                <span class="status-tag ${st.is_active ? 'success' : 'danger'}">${st.is_active ? 'مفعّل' : 'معطّل'}</span>
              </div>
              <p style="margin:0.25rem 0 0; font-size:0.75rem; color:var(--text-muted);" dir="ltr">${escapeHtml(st.email)}</p>
              <p style="margin:0.25rem 0 0; font-size:0.75rem; font-weight:600; color:var(--accent);">
                الدورات المفعّلة: ${(st.enrolledCourses || []).length > 0 ? st.enrolledCourses!.map((c) => escapeHtml(c.title)).join('، ') : 'لا توجد دورات مفعّلة بعد'}
              </p>
            </div>
            <div class="lesson-row-actions">
              <button type="button" class="btn-secondary" style="min-height:2.15rem; font-size:0.75rem;" data-sup-action="edit" data-student-id="${escapeHtml(st.id)}">تعديل / كلمة المرور</button>
            </div>
          </div>
        `,
              )
              .join('')
      }
    </div>
  `;

  document.getElementById('sup-go-courses-btn')?.addEventListener('click', () => setCurrentView('courses'));
  document.getElementById('sup-go-support-btn')?.addEventListener('click', () => setCurrentView('support'));
  document.getElementById('sup-go-codes-btn')?.addEventListener('click', () => setCurrentView('codes'));
  document.getElementById('sup-new-student-btn')?.addEventListener('click', () => openUserModal('supervisor', 'create', null));
  document.getElementById('sup-student-search')?.addEventListener('input', (e) => {
    state.supervisorStudentSearch = (e.target as HTMLInputElement).value;
    renderSupervisorView();
  });

  document.querySelectorAll('[data-sup-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.getAttribute('data-student-id');
      const act = btn.getAttribute('data-sup-action');
      const st = state.supervisorStudents.find((x) => x.id === sid);
      if (!st) return;
      if (act === 'edit') {
        openUserModal('supervisor', 'edit', st);
      }
    });
  });
}

function renderTeacherView() {
  if (!isTeacher() && !isAdmin()) return;
  const t = state.teacherProfile;
  const myCourses = t ? state.courses.filter((c) => c.teacher_id === t.id) : [];
  const totalLessons = myCourses.reduce((sum, c) => sum + (c.published_lessons_count || 0), 0);
  const myReels = state.reels.filter((r) => r.author_id === state.profile?.id);

  els.teacherContainer.innerHTML = `
    <section class="hero-strip">
      <div style="display:flex; align-items:center; gap:1rem;">
        <div class="teacher-avatar" style="width:4rem; height:4rem; font-size:1.25rem;">
          ${safeMediaUrl(t?.avatar_url) ? `<img src="${escapeHtml(safeMediaUrl(t?.avatar_url))}" alt="${escapeHtml(t?.name || '')}" style="width:100%; height:100%; object-fit:cover;" />` : escapeHtml((state.profile?.full_name || 'أ').slice(0, 2))}
        </div>
        <div>
          <h1 class="hero-title" style="font-size:1.5rem;">${escapeHtml(t?.name || state.profile?.full_name || 'لوحة الأستاذ')}</h1>
          <p class="hero-subtitle" style="margin-top:0.25rem;">${escapeHtml(t?.bio || 'إدارة الحصص والدروس في الدورات المسندة إليك ونشر الريلز التعليمية.')}</p>
        </div>
      </div>
      <div class="hero-actions">
        <button type="button" class="btn-primary" id="teacher-add-reel-btn">+ نشر ريلز جديد</button>
      </div>
    </section>

    <div class="stats-grid">
      <div class="stat-box"><p class="stat-label">الدورات المسندة لك</p><p class="stat-val font-mono-tabular">${myCourses.length}</p></div>
      <div class="stat-box"><p class="stat-label">الدروس المنشورة</p><p class="stat-val font-mono-tabular">${totalLessons}</p></div>
      <div class="stat-box"><p class="stat-label">الريلز الخاصة بك</p><p class="stat-val font-mono-tabular">${myReels.length}</p></div>
      <div class="stat-box"><p class="stat-label">حالة الحساب</p><p class="stat-val" style="font-size:1rem; color:var(--success-text);">أستاذ معتمد</p></div>
    </div>

    <h2 style="margin:0 0 1rem; font-size:1.15rem; font-weight:800; color:var(--text-primary);">دوراتي المسندة وإدارة الحصص</h2>
    ${
      myCourses.length === 0
        ? `<div class="state-panel dashed"><h3 class="state-title">لا توجد دورات مسندة لحسابك بعد</h3><p class="state-text">يقوم المسؤول الرئيسي بإسناد الدورات إلى حسابك لتتمكن من رفع الدروس والفيديوهات بداخلها.</p></div>`
        : `<div class="courses-grid">${myCourses
            .map(
              (c) => `
          <article class="course-card">
            <div class="card-body">
              <h3 class="card-title">${escapeHtml(c.title)}</h3>
              <p style="margin:0.35rem 0 0; font-size:0.8rem; color:var(--text-muted);">${escapeHtml(c.category || 'عام')} · ${c.published_lessons_count || 0} دروس</p>
              ${c.description ? `<p class="card-desc">${escapeHtml(c.description)}</p>` : ''}
              <div class="card-footer">
                <span class="status-tag ${c.is_published ? 'success' : 'warn'}">${c.is_published ? 'منشورة' : 'مخفية'}</span>
                <button type="button" class="btn-primary" style="min-height:2.25rem; font-size:0.78rem;" data-teacher-open-course="${escapeHtml(c.id)}">إدارة الدروس</button>
              </div>
            </div>
          </article>
        `,
            )
            .join('')}</div>`
    }
  `;

  document.getElementById('teacher-add-reel-btn')?.addEventListener('click', openDevicePicker);
  document.querySelectorAll('[data-teacher-open-course]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.getAttribute('data-teacher-open-course');
      if (cid) setCurrentView('course-detail', cid);
    });
  });
}

// =====================================================================
// 7. Courses, Course Detail (Text-Only Lessons), Codes & Reels Grid
// =====================================================================
function renderCoursesView() {
  const isMyCourses = state.currentView === 'my-courses';
  els.coursesHeroTitle.textContent = isMyCourses ? 'دوراتي المفعّلة' : 'الدورات التعليمية';
  els.coursesHeroSubtitle.textContent = isSupervisor()
    ? 'جميع الدورات والحصص مفعّلة لحسابك تلقائياً بصفتك مشرفاً للمنصة.'
    : isMyCourses
      ? 'الدورات التي قمت بتفعيلها؛ اضغط على أي دورة لفتح قائمة الدروس ومشاهدتها.'
      : isTeacher()
        ? 'الدورات المسندة إليك لإدارة دروسها وفيديوهاتها.'
        : 'استعرض الدورات التعليمية المتاحة وفعّلها عبر كود التفعيل للوصول إلى الدروس.';

  let baseCourses = state.courses;
  if (isMyCourses) {
    baseCourses = state.courses.filter((c) => canAccessCourseContent(c));
  } else if (isTeacher() && state.teacherProfile) {
    baseCourses = state.courses.filter((c) => c.teacher_id === state.teacherProfile!.id);
  } else if (!isAdmin() && !isSupervisor()) {
    baseCourses = state.courses.filter((c) => c.is_published || c.is_activated);
  }

  const categories = Array.from(new Set(baseCourses.map((c) => c.category || 'عام'))).sort((a, b) =>
    a.localeCompare(b, 'ar'),
  );
  const prevCat = state.courseCategoryFilter;
  els.coursesCategoryFilter.innerHTML = '<option value="all">كل التصنيفات</option>';
  categories.forEach((cat) => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    els.coursesCategoryFilter.appendChild(opt);
  });
  els.coursesCategoryFilter.value = categories.includes(prevCat) ? prevCat : 'all';
  state.courseCategoryFilter = els.coursesCategoryFilter.value;

  document.querySelectorAll('[data-course-sort]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-course-sort') === state.courseSortMode);
  });
  els.coursesToolbar.classList.toggle('hidden', baseCourses.length === 0);

  if (state.isLoading) {
    els.coursesContainer.innerHTML = `<div class="state-panel"><p class="state-text">جاري تحميل الدورات من Supabase...</p></div>`;
    return;
  }

  if (baseCourses.length === 0) {
    els.coursesContainer.innerHTML = isMyCourses
      ? `<div class="state-panel dashed"><h2 class="state-title">لا توجد دورات مفعّلة في «دوراتي» بعد</h2><p class="state-text">أدخل كود التفعيل لإحدى الدورات لتظهر هنا فوراً.</p><button type="button" class="btn-primary" id="empty-unlock-btn">تفعيل دورة بكود</button></div>`
      : `<div class="state-panel dashed"><h2 class="state-title">لا توجد دورات متاحة حالياً</h2><p class="state-text">${isAdmin() ? 'أضف أول دورة من لوحة المسؤول أو زر إضافة دورة.' : 'سيتم عرض الدورات فور نشرها من الإدارة.'}</p></div>`;
    document.getElementById('empty-unlock-btn')?.addEventListener('click', () => openUnlockCourseModal(null));
    return;
  }

  const q = state.courseSearchQuery.trim().toLowerCase();
  const filtered = baseCourses.filter((c) => {
    const matchCat = state.courseCategoryFilter === 'all' || (c.category || 'عام') === state.courseCategoryFilter;
    const tName = (c.teacher?.name || '').toLowerCase();
    const matchQ =
      !q ||
      c.title.toLowerCase().includes(q) ||
      tName.includes(q) ||
      (c.category || '').toLowerCase().includes(q) ||
      (c.description || '').toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  if (state.courseSortMode === 'title') {
    filtered.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
  } else {
    filtered.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  const grid = document.createElement('div');
  grid.className = 'courses-grid';

  filtered.forEach((course) => {
    const unlocked = canAccessCourseContent(course);
    const lCount = course.published_lessons_count || 0;
    const teacherName = course.teacher?.name || 'أستاذ المنصة';
    const discountPct = getCourseDiscountPercent(course);
    const priceHtml = renderCoursePriceMarkup(course);
    const card = document.createElement('article');
    card.className = 'course-card';
    card.innerHTML = `
      <button type="button" class="course-cover-btn" data-action="open">
        ${
          safeMediaUrl(course.cover_url)
            ? `<img src="${escapeHtml(safeMediaUrl(course.cover_url))}" alt="${escapeHtml(course.title)}" class="course-cover-img" />`
            : `<div class="course-cover-fallback"><span class="card-thumb-fallback-title">${escapeHtml(course.title)}</span></div>`
        }
        <div class="card-scrim"></div>
        ${
          unlocked
            ? `<span class="course-unlocked-ribbon">${canManageLessonsInCourse(course) ? 'إدارة' : isSupervisor() ? 'مشرف' : 'مفعّلة'}</span>`
            : `<span class="course-lock-ribbon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg><span>تحتاج تفعيل</span></span>`
        }
        ${discountPct !== null ? `<span class="course-discount-cover-badge font-mono-tabular">-${discountPct}%</span>` : ''}
        <span class="card-duration" style="right:0.625rem; left:auto; bottom:0.625rem;">${escapeHtml(course.category || 'عام')}</span>
        <span dir="ltr" class="card-duration font-mono-tabular">${lCount} درس</span>
      </button>
      <div class="card-body">
        <div>
          <h3 class="card-title"><button type="button" class="card-title-btn" data-action="open">${escapeHtml(course.title)}</button></h3>
          <p style="margin:0.35rem 0 0; font-size:0.8125rem; color:var(--accent); font-weight:600;">${escapeHtml(teacherName)}</p>
          ${priceHtml}
          ${course.description ? `<p class="card-desc">${escapeHtml(course.description)}</p>` : ''}
        </div>
        <div class="card-footer">
          <div class="card-meta">
            <span class="course-status-line ${unlocked ? 'unlocked' : 'locked'}">
              <span>${unlocked ? (canManageLessonsInCourse(course) ? 'إدارة مفتوحة' : isSupervisor() ? 'مفعّلة تلقائياً (مشرف)' : 'مفعّلة') : 'بدها تفعيل · اضغط للتفاصيل'}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>${lCount} دروس</span>
          </div>
          ${
            canManageCourse(course)
              ? `<div class="card-actions">
                  <button type="button" class="icon-action-btn" data-action="edit" title="تعديل الدورة"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path></svg></button>
                  <button type="button" class="icon-action-btn delete" data-action="delete" title="حذف الدورة"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path></svg></button>
                </div>`
              : ''
          }
        </div>
      </div>
    `;

    card.querySelectorAll('[data-action="open"]').forEach((el) => {
      el.addEventListener('click', () => {
        setCurrentView('course-detail', course.id);
      });
    });
    card.querySelector('[data-action="edit"]')?.addEventListener('click', () => openCourseEditModal(course));
    card.querySelector('[data-action="delete"]')?.addEventListener('click', () => openDeleteModal('course', course));
    grid.appendChild(card);
  });

  els.coursesContainer.innerHTML = '';
  els.coursesContainer.appendChild(grid);
}

function renderCourseDetail() {
  const course = state.courses.find((c) => c.id === state.selectedCourseId);
  if (!course) {
    setCurrentView('courses');
    return;
  }
  const unlocked = canAccessCourseContent(course);

  const canEditLessons = canManageLessonsInCourse(course);
  const allLessons = state.lessonsByCourse.get(course.id) || [];
  const lessons = canEditLessons ? allLessons : allLessons.filter((l) => l.status === 'published');
  const totalDuration = lessons.reduce((sum, l) => sum + (l.duration || 0), 0);
  const teacherName = course.teacher?.name || 'أستاذ المنصة';

  els.courseDetailContainer.innerHTML = `
    <div class="course-detail-nav">
      <button type="button" class="back-btn" id="course-back-btn">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path></svg>
        <span>العودة إلى الدورات</span>
      </button>
      ${
        canManageCourse(course)
          ? `<div style="display:flex; flex-wrap:wrap; gap:0.5rem;">
              <button type="button" class="btn-secondary" id="detail-edit-course-btn">تعديل الدورة</button>
              <button type="button" class="btn-ghost-danger" id="detail-delete-course-btn">حذف الدورة</button>
            </div>`
          : ''
      }
    </div>

    <div class="course-detail-hero">
      <div class="course-detail-cover">
        ${
          safeMediaUrl(course.cover_url)
            ? `<img src="${escapeHtml(safeMediaUrl(course.cover_url))}" alt="${escapeHtml(course.title)}" style="width:100%; height:100%; object-fit:cover; display:block;" />`
            : `<div class="course-cover-fallback"><span class="card-thumb-fallback-title">${escapeHtml(course.title)}</span></div>`
        }
      </div>
      <div style="min-width:0; display:flex; flex-direction:column; gap:0.65rem;">
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem; font-size:0.8125rem; color:var(--text-muted);">
          <span style="color:var(--accent); font-weight:700;">${escapeHtml(course.category || 'عام')}</span>
          <span>·</span>
          <span>${escapeHtml(teacherName)}</span>
          <span>·</span>
          <span>${lessons.length} دروس</span>
          ${totalDuration > 0 ? `<span>·</span><span class="font-mono-tabular">${formatDuration(totalDuration)}</span>` : ''}
        </div>
        <h1 style="margin:0; font-size:1.55rem; font-weight:800; color:var(--text-primary);">${escapeHtml(course.title)}</h1>
        ${renderCoursePriceMarkup(course)}
        <p style="margin:0; font-size:0.875rem; line-height:1.7; color:var(--text-secondary); white-space:pre-line;">${escapeHtml(course.description || '')}</p>
      </div>
    </div>

    ${
      !unlocked
        ? `<div class="course-activation-banner">
            <div class="course-activation-banner-copy">
              <span class="course-activation-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
              </span>
              <div>
                <h3 style="margin:0; font-size:0.95rem; font-weight:800; color:var(--text-primary);">هذه الدورة تحتاج تفعيل</h3>
                <p style="margin:0.25rem 0 0; font-size:0.8125rem; color:var(--text-secondary); line-height:1.55;">يمكنك مشاهدة الدروس المحددة بوسم «درس مجاني» الآن، أو إدخال كود التفعيل لفتح جميع الدروس والملفات.</p>
              </div>
            </div>
            <button type="button" class="btn-primary" id="detail-unlock-course-btn">تفعيل الدورة بكود</button>
          </div>`
        : ''
    }

    <div class="lessons-section-header">
      <div>
        <div class="section-heading-row">
          <span class="section-heading-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg>
          </span>
          <h2 style="margin:0; font-size:1.12rem; font-weight:800; color:var(--text-primary);">محتوى الدورة</h2>
        </div>
        <p style="margin:0.35rem 0 0; font-size:0.8125rem; color:var(--text-muted);">${unlocked ? 'اضغط على اسم أي درس لتشغيل الفيديو الخاص به داخل مشغّل المنصة.' : 'تصفح قائمة الدروس — الدروس المجانية تعمل مباشرة وباقي الدروس تفتح بعد التفعيل.'}</p>
      </div>
      ${
        canEditLessons
          ? `<button type="button" class="btn-primary" id="detail-add-lesson-btn">+ إضافة درس</button>`
          : ''
      }
    </div>

    <div id="course-lessons-container"></div>

    <div class="course-files-section" id="course-files-section">
      <div class="lessons-section-header">
        <div>
          <div class="section-heading-row">
            <span class="section-heading-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
            </span>
            <h2 style="margin:0; font-size:1.12rem; font-weight:800; color:var(--text-primary);">الملفات والمذكرات</h2>
          </div>
          <p style="margin:0.35rem 0 0; font-size:0.8125rem; color:var(--text-muted);">المذكرات وأوراق العمل والملفات المرفقة بهذه الدورة.</p>
        </div>
        ${
          canEditLessons && !state.courseFilesSchemaMissing
            ? `<button type="button" class="btn-primary" id="detail-add-file-btn">+ إضافة ملف</button>`
            : ''
        }
      </div>
      <div id="course-files-container"></div>
    </div>
  `;

  document.getElementById('course-back-btn')?.addEventListener('click', () => setCurrentView('courses'));
  document.getElementById('detail-unlock-course-btn')?.addEventListener('click', () => openUnlockCourseModal(course.id));
  document.getElementById('detail-edit-course-btn')?.addEventListener('click', () => openCourseEditModal(course));
  document.getElementById('detail-delete-course-btn')?.addEventListener('click', () => openDeleteModal('course', course));
  document.getElementById('detail-add-lesson-btn')?.addEventListener('click', () => openLessonCreateModal(course.id));
  document.getElementById('detail-add-file-btn')?.addEventListener('click', () => openCourseFileModal(course.id));

  const container = document.getElementById('course-lessons-container')!;
  if (lessons.length === 0) {
    container.innerHTML = `<div class="state-panel dashed"><h3 class="state-title">لا توجد دروس متاحة في هذه الدورة بعد</h3></div>`;
  } else {
    // Vertical Text-Only Lessons List (NO Thumbnails)
    const listCard = document.createElement('div');
    listCard.className = 'lessons-list-card';

    lessons.forEach((lesson, idx) => {
      const canWatch = canWatchLesson(course, lesson);
      const isFreePreview = lesson.status === 'published' && Boolean(lesson.is_free);
      const row = document.createElement('div');
      row.className = `lesson-row${canWatch ? '' : ' lesson-locked-row'}`;
      row.innerHTML = `
        <button type="button" class="lesson-play-trigger" data-action="watch">
          <span class="lesson-play-icon ${!canWatch ? 'locked' : isFreePreview ? 'free' : ''}" aria-hidden="true">
            ${
              !canWatch
                ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`
                : `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" style="transform:translateX(1px);"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>`
            }
          </span>
          <div class="lesson-text-col">
            <div class="lesson-title-line">
              <span class="font-mono-tabular" style="color:${canWatch ? 'var(--accent)' : 'var(--text-muted)'};">${lesson.lesson_order}.</span>
              <span>${escapeHtml(lesson.title)}</span>
              ${isFreePreview ? `<span class="status-tag success" style="font-size:0.65rem;">درس مجاني</span>` : ''}
              ${!canWatch ? `<span class="status-tag warn" style="font-size:0.65rem;">مغلق</span>` : ''}
              ${canEditLessons && !isFreePreview ? `<span class="status-tag ${lesson.status === 'published' ? 'success' : 'warn'}" style="font-size:0.65rem;">${lesson.status === 'published' ? 'منشور' : 'مسودة'}</span>` : ''}
            </div>
            ${
              lesson.description || lesson.duration > 0
                ? `<p class="lesson-desc-line">${lesson.duration > 0 ? `<span class="font-mono-tabular">${formatDuration(lesson.duration)}</span>` : ''}${lesson.duration > 0 && lesson.description ? ' · ' : ''}${escapeHtml(lesson.description || '')}</p>`
                : ''
            }
          </div>
        </button>
        ${
          canEditLessons
            ? `<div class="lesson-row-actions">
                <button type="button" class="icon-action-btn" data-action="up" ${idx === 0 ? 'disabled' : ''} title="تحريك لأعلى"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m18 15-6-6-6 6"></path></svg></button>
                <button type="button" class="icon-action-btn" data-action="down" ${idx === lessons.length - 1 ? 'disabled' : ''} title="تحريك لأسفل"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"></path></svg></button>
                <button type="button" class="icon-action-btn" data-action="edit" title="تعديل الدرس"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path></svg></button>
                <button type="button" class="icon-action-btn delete" data-action="delete" title="حذف الدرس"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path></svg></button>
              </div>`
            : ''
        }
      `;

      row.querySelector('[data-action="watch"]')?.addEventListener('click', () => {
        if (canWatch) openLessonTheater(course, lesson);
        else openUnlockCourseModal(course.id);
      });
      if (canEditLessons) {
        row.querySelector('[data-action="up"]')?.addEventListener('click', async () => {
          if (idx === 0) return;
          const ids = lessons.map((l) => l.id);
          [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
          await reorderLessons(course.id, ids);
          await refreshAll();
        });
        row.querySelector('[data-action="down"]')?.addEventListener('click', async () => {
          if (idx >= lessons.length - 1) return;
          const ids = lessons.map((l) => l.id);
          [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
          await reorderLessons(course.id, ids);
          await refreshAll();
        });
        row.querySelector('[data-action="edit"]')?.addEventListener('click', () => openLessonEditModal(course.id, lesson));
        row.querySelector('[data-action="delete"]')?.addEventListener('click', () => openDeleteModal('lesson', lesson));
      }
      listCard.appendChild(row);
    });

    container.innerHTML = '';
    container.appendChild(listCard);
  }

  renderCourseFilesSection(course, canEditLessons);
}

function getFileExtBadge(fileName: string): string {
  const m = (fileName || '').trim().toUpperCase().match(/\.([A-Z0-9]{1,5})$/);
  return m ? m[1] : 'FILE';
}

function renderCourseFilesSection(course: CourseRecord, canManageFiles: boolean) {
  const filesContainer = document.getElementById('course-files-container');
  if (!filesContainer) return;

  if (!canAccessCourseContent(course)) {
    filesContainer.innerHTML = `
      <div class="state-panel dashed" style="text-align:center;">
        <h3 class="state-title">الملفات والمذكرات مقفلة</h3>
        <p class="state-text">فعّل الدورة باستخدام كود التفعيل للوصول إلى جميع المذكرات وأوراق العمل المرفقة.</p>
        <div style="margin-top:0.85rem;">
          <button type="button" class="btn-primary" id="files-unlock-course-btn">تفعيل الدورة بكود</button>
        </div>
      </div>
    `;
    document.getElementById('files-unlock-course-btn')?.addEventListener('click', () => openUnlockCourseModal(course.id));
    return;
  }

  if (state.courseFilesSchemaMissing) {
    filesContainer.innerHTML = `
      <div class="state-panel dashed" style="text-align:center;">
        <h3 class="state-title">قسم الملفات بانتظار التفعيل</h3>
        <p class="state-text">
          ${
            isAdmin()
              ? 'لتفعيل رفع وتحميل الملفات في الدورات، انسخ كود التفعيل الصغير وشغّله مرة واحدة داخل محرر قاعدة البيانات.'
              : 'سيتم تفعيل قسم الملفات في هذه الدورة من قبل مسؤول المنصة قريباً.'
          }
        </p>
        ${
          isAdmin()
            ? `<div style="display:flex; justify-content:center; flex-wrap:wrap; gap:0.5rem; margin-top:0.85rem;">
                <button type="button" class="btn-primary" id="copy-course-files-sql-btn">نسخ كود تفعيل الملفات</button>
                <button type="button" class="btn-secondary" id="retry-course-files-btn">تحديث الحالة</button>
              </div>`
            : ''
        }
      </div>
    `;
    document.getElementById('copy-course-files-sql-btn')?.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/setup/course-files-sql');
        if (!res.ok) throw new Error('تعذر جلب الكود.');
        const sql = await res.text();
        await navigator.clipboard?.writeText(sql);
        showToast('success', 'تم نسخ كود تفعيل الملفات؛ الصقه وشغّله مرة واحدة في محرر SQL.');
      } catch {
        showToast('error', 'تعذر نسخ الكود تلقائياً.');
      }
    });
    document.getElementById('retry-course-files-btn')?.addEventListener('click', () => {
      loadLessonsAndRender(course.id);
    });
    return;
  }

  const files = state.courseFilesByCourse.get(course.id) || [];
  if (files.length === 0) {
    filesContainer.innerHTML = `<div class="state-panel dashed"><h3 class="state-title">لا توجد ملفات مرفقة بهذه الدورة بعد</h3></div>`;
    return;
  }

  const listCard = document.createElement('div');
  listCard.className = 'lessons-list-card';

  files.forEach((file) => {
    const row = document.createElement('div');
    row.className = 'lesson-row';
    const metaParts = [
      formatFileSize(file.file_size),
      formatRelativeArabicDate(file.created_at),
      file.description || '',
    ].filter(Boolean);

    row.innerHTML = `
      <div class="lesson-play-trigger" style="cursor:default;">
        <span class="course-file-icon-box" dir="ltr">${escapeHtml(getFileExtBadge(file.file_name))}</span>
        <div class="lesson-text-col">
          <div class="lesson-title-line">
            <span>${escapeHtml(file.title)}</span>
          </div>
          <p class="lesson-desc-line">${escapeHtml(metaParts.join(' · '))}</p>
        </div>
      </div>
      <div class="lesson-row-actions">
        <button type="button" class="btn-secondary" style="height:2.1rem; font-size:0.78rem; padding:0 0.75rem;" data-action="download">تحميل</button>
        ${
          canManageFiles
            ? `<button type="button" class="icon-action-btn delete" data-action="delete" title="حذف الملف"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path></svg></button>`
            : ''
        }
      </div>
    `;

    const dlBtn = row.querySelector('[data-action="download"]') as HTMLButtonElement | null;
    dlBtn?.addEventListener('click', async () => {
      dlBtn.disabled = true;
      const orig = dlBtn.textContent;
      dlBtn.textContent = 'جاري التجهيز...';
      try {
        const url = await getCourseFileSignedUrl(file, true);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.file_name || file.title;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'تعذر تحميل الملف.');
      } finally {
        dlBtn.disabled = false;
        dlBtn.textContent = orig;
      }
    });

    if (canManageFiles) {
      row.querySelector('[data-action="delete"]')?.addEventListener('click', () => openDeleteModal('course-file', file));
    }

    listCard.appendChild(row);
  });

  filesContainer.innerHTML = '';
  filesContainer.appendChild(listCard);
}

function openCourseFileModal(courseId: string) {
  state.courseFileCourseId = courseId;
  state.courseFileSelected = null;
  els.courseFileInput.value = '';
  els.courseFileTitleInput.value = '';
  els.courseFileDescInput.value = '';
  els.courseFilePickedName.textContent = 'لم يتم اختيار ملف بعد';
  els.courseFilePickedMeta.textContent = 'PDF، Word، PowerPoint، صور، أو ملف مضغوط';
  els.courseFileErrorBanner.classList.add('hidden');
  els.courseFileSubmitBtn.disabled = false;
  els.courseFileSubmitLabel.textContent = 'رفع وحفظ الملف';
  els.courseFileModal.classList.remove('hidden');
}

function closeCourseFileModal() {
  if (state.isCourseFileSubmitting) return;
  els.courseFileModal.classList.add('hidden');
}

els.courseFileCloseBtn.addEventListener('click', closeCourseFileModal);
els.courseFileCancelBtn.addEventListener('click', closeCourseFileModal);
els.courseFilePickBtn.addEventListener('click', () => {
  els.courseFileInput.value = '';
  els.courseFileInput.click();
});
els.courseFileInput.addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0] || null;
  state.courseFileSelected = f;
  els.courseFileErrorBanner.classList.add('hidden');
  if (!f) {
    els.courseFilePickedName.textContent = 'لم يتم اختيار ملف بعد';
    els.courseFilePickedMeta.textContent = 'PDF، Word، PowerPoint، صور، أو ملف مضغوط';
    return;
  }
  els.courseFilePickedName.textContent = f.name;
  els.courseFilePickedMeta.textContent = formatFileSize(f.size);
  if (!els.courseFileTitleInput.value.trim()) {
    els.courseFileTitleInput.value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  }
});

els.courseFileForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.profile || !state.courseFileCourseId) return;
  els.courseFileErrorBanner.classList.add('hidden');

  if (!state.courseFileSelected) {
    els.courseFileErrorText.textContent = 'يرجى اختيار الملف من جهازك أولاً.';
    els.courseFileErrorBanner.classList.remove('hidden');
    return;
  }
  const title = els.courseFileTitleInput.value.trim();
  if (!title) {
    els.courseFileErrorText.textContent = 'يرجى إدخال اسم للملف.';
    els.courseFileErrorBanner.classList.remove('hidden');
    return;
  }
  if (state.courseFileSelected.size > 50 * 1024 * 1024) {
    els.courseFileErrorText.textContent = 'حجم الملف يتجاوز الحد المسموح (50 ميجابايت).';
    els.courseFileErrorBanner.classList.remove('hidden');
    return;
  }

  state.isCourseFileSubmitting = true;
  els.courseFileSubmitBtn.disabled = true;
  els.courseFileSubmitLabel.textContent = 'جاري الرفع...';
  try {
    await saveCourseFile({
      course_id: state.courseFileCourseId,
      title,
      description: els.courseFileDescInput.value.trim(),
      file: state.courseFileSelected,
      createdBy: state.profile.id,
    });
    const cid = state.courseFileCourseId;
    state.isCourseFileSubmitting = false;
    els.courseFileModal.classList.add('hidden');
    showToast('success', 'تم رفع الملف وإضافته إلى الدورة بنجاح.');
    await loadLessonsAndRender(cid);
  } catch (err) {
    els.courseFileErrorText.textContent = err instanceof Error ? err.message : 'تعذر رفع الملف.';
    els.courseFileErrorBanner.classList.remove('hidden');
  } finally {
    state.isCourseFileSubmitting = false;
    els.courseFileSubmitBtn.disabled = false;
    els.courseFileSubmitLabel.textContent = 'رفع وحفظ الملف';
  }
});

function renderCodesView() {
  const canCreate = canManageCodes();
  els.createCodePanel.classList.toggle('hidden', !canCreate);
  els.codesListWrapper.classList.toggle('hidden', !canCreate);

  if (!canCreate) return;

  const publishedCourses = state.courses.filter((c) => c.is_published);
  els.codeCourseSelect.innerHTML = '';
  if (publishedCourses.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'لا توجد دورات منشورة — يجب نشر الدورة أولاً';
    els.codeCourseSelect.appendChild(opt);
    els.createCodeSubmitBtn.disabled = true;
    els.codeSelectedCourseHint.textContent = '';
  } else {
    publishedCourses.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = `${c.title} (${c.teacher?.name || ''})`;
      els.codeCourseSelect.appendChild(opt);
    });
    if (state.preferredCodeCourseId && publishedCourses.some((c) => c.id === state.preferredCodeCourseId)) {
      els.codeCourseSelect.value = state.preferredCodeCourseId;
    } else {
      state.preferredCodeCourseId = els.codeCourseSelect.value;
    }
    els.createCodeSubmitBtn.disabled = false;
    const chosen = publishedCourses.find((c) => c.id === els.codeCourseSelect.value);
    els.codeSelectedCourseHint.textContent = chosen ? `سيتم ربط الكود بدورة: «${chosen.title}»` : '';
  }

  const visibleCodes = isAdmin() ? state.codes : state.codes.filter((c) => c.created_by === state.profile?.id);
  if (visibleCodes.length === 0) {
    els.codesListContainer.innerHTML = `<div style="padding:1.5rem; text-align:center; color:var(--text-muted);">لم يتم إنشاء أكواد بعد.</div>`;
    return;
  }

  const statusText: Record<string, string> = {
    unused: 'غير مستخدم',
    used: 'مستخدم',
    revoked: 'ملغى',
  };
  const statusCls: Record<string, string> = {
    unused: 'success',
    used: 'info',
    revoked: 'danger',
  };

  els.codesListContainer.innerHTML = visibleCodes
    .map(
      (c) => `
    <div class="lesson-row">
      <div style="min-width:0; flex:1 1 14rem;">
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem;">
          <span class="font-mono-tabular" dir="ltr" style="font-weight:700; color:var(--text-primary); letter-spacing:0.06em;">${escapeHtml(c.code)}</span>
          <span class="status-tag ${statusCls[c.status] || 'info'}">${statusText[c.status] || c.status}</span>
        </div>
        <p style="margin:0.25rem 0 0; font-size:0.75rem; color:var(--text-muted);">
          الدورة: ${escapeHtml(c.course?.title || 'غير معروفة')}
          ${c.student ? ` · استخدمه الطالب: ${escapeHtml(c.student.full_name)} (${escapeHtml(c.student.email)})` : ''}
        </p>
      </div>
      <div class="lesson-row-actions">
        <button type="button" class="btn-secondary" style="min-height:2.15rem; font-size:0.75rem;" data-copy-code="${escapeHtml(c.code)}">نسخ</button>
        ${
          c.status === 'unused'
            ? `<button type="button" class="btn-ghost-danger" style="min-height:2.15rem; font-size:0.75rem;" data-revoke-code="${escapeHtml(c.id)}">إلغاء</button>`
            : ''
        }
      </div>
    </div>
  `,
    )
    .join('');

  els.codesListContainer.querySelectorAll('[data-copy-code]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.getAttribute('data-copy-code') || '';
      await navigator.clipboard?.writeText(code).catch(() => {});
      showToast('success', `تم نسخ الكود: ${code}`);
    });
  });

  els.codesListContainer.querySelectorAll('[data-revoke-code]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-revoke-code');
      if (!id) return;
      try {
        await revokeActivationCode(id);
        showToast('success', 'تم إلغاء كود التفعيل بنجاح.');
        await refreshAll();
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'تعذر إلغاء الكود.');
      }
    });
  });
}

els.codeCourseSelect.addEventListener('change', () => {
  state.preferredCodeCourseId = els.codeCourseSelect.value;
  const c = state.courses.find((x) => x.id === state.preferredCodeCourseId);
  els.codeSelectedCourseHint.textContent = c ? `سيتم ربط الكود بدورة: «${c.title}»` : '';
});

els.createCodeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.profile || !els.codeCourseSelect.value) return;
  els.createCodeSubmitBtn.disabled = true;
  try {
    const count = Number(els.codeBatchCount.value) || 1;
    const custom = els.codeCustomInput.value.trim();
    const created = await createActivationCodesBatch(els.codeCourseSelect.value, count, state.profile.id, custom || undefined);
    els.codeCustomInput.value = '';
    showToast('success', `تم إنشاء ${created.length} كود تفعيل بنجاح.`);
    await refreshAll();
  } catch (err) {
    showToast('error', err instanceof Error ? err.message : 'تعذر إنشاء الأكواد.');
  } finally {
    els.createCodeSubmitBtn.disabled = false;
  }
});

els.redeemCodeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.redeemCodeFeedback.classList.add('hidden');
  try {
    const res = await redeemActivationCode(els.redeemCodeInput.value);
    if (!res.ok) {
      els.redeemCodeFeedback.textContent = res.error || 'كود التفعيل غير صالح.';
      els.redeemCodeFeedback.classList.remove('hidden');
      return;
    }
    els.redeemCodeInput.value = '';
    showToast('success', `تم تفعيل دورة «${res.course_title}» وإضافتها إلى «دوراتي».`);
    await refreshAll();
    if (res.course_id) setCurrentView('course-detail', res.course_id);
  } catch (err) {
    els.redeemCodeFeedback.textContent = err instanceof Error ? err.message : 'تعذر التحقق من الكود.';
    els.redeemCodeFeedback.classList.remove('hidden');
  }
});

// =====================================================================
// 8. Reels Library Grid & Fullscreen TikTok Snap-Scroll Player
// =====================================================================
function getFilteredAndSortedReels(): ReelRecord[] {
  const q = state.searchQuery.trim().toLowerCase();
  const list = state.reels.filter((v) => {
    if (!q) return true;
    return (
      v.title.toLowerCase().includes(q) ||
      (v.author_name || '').toLowerCase().includes(q) ||
      (v.description || '').toLowerCase().includes(q)
    );
  });
  if (state.sortMode === 'oldest') list.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  else if (state.sortMode === 'title') list.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
  else list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return list;
}

function renderLibrary() {
  els.openReelsFeedBtn.classList.toggle('hidden', state.reels.length === 0);
  els.toolbar.classList.toggle('hidden', state.reels.length === 0);
  document.querySelectorAll('[data-sort]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-sort') === state.sortMode);
  });

  const list = getFilteredAndSortedReels();
  if (list.length === 0) {
    els.libraryContainer.innerHTML = `<div class="state-panel dashed"><h2 class="state-title">لا توجد مقاطع ريلز منشورة بعد</h2><p class="state-text">${canPublishReels() ? 'اضغط على «إضافة ريلز» لرفع فيديو طولي (9:16).' : 'سيتم عرض الريلز التعليمية فور نشرها من الأساتذة والمشرفين.'}</p></div>`;
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'reels-grid';
  list.forEach((video) => {
    const canEdit = canManageReel(video);
    const authorHandle = video.author_name ? `@${video.author_name}` : '@أفق التعليمية';
    const card = document.createElement('article');
    card.className = 'reel-card';
    card.innerHTML = `
      ${
        canEdit
          ? `<div class="reel-card-actions">
              <button type="button" class="reel-card-icon-btn" data-action="edit" title="تعديل"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path></svg></button>
              <button type="button" class="reel-card-icon-btn delete" data-action="delete" title="حذف"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path></svg></button>
            </div>`
          : ''
      }
      <button type="button" class="reel-card-trigger" data-action="play">
        ${
          safeMediaUrl(video.thumbnail_url)
            ? `<img src="${escapeHtml(safeMediaUrl(video.thumbnail_url))}" alt="${escapeHtml(video.title)}" class="reel-card-poster" />`
            : `<div class="reel-card-fallback"><span style="font-size:0.85rem; font-weight:700; color:#e2e8f0;">${escapeHtml(video.title)}</span></div>`
        }
        <div class="reel-card-scrim"></div>
        <div class="reel-card-play-badge"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" style="transform:translateX(1px);"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg></div>
        <div class="reel-card-overlay">
          <span class="reel-card-author">${escapeHtml(authorHandle)}</span>
          <h3 class="reel-card-title">${escapeHtml(video.title)}</h3>
          <div class="reel-card-meta">
            <span dir="ltr" class="font-mono-tabular">${formatDuration(video.duration)}</span>
            <span>·</span>
            <span>${video.likes_count || 0} إعجاب</span>
          </div>
        </div>
      </button>
    `;
    card.querySelector('[data-action="play"]')?.addEventListener('click', () => openReelsFeed(video.id));
    card.querySelector('[data-action="edit"]')?.addEventListener('click', () => openEditModal(video));
    card.querySelector('[data-action="delete"]')?.addEventListener('click', () => openDeleteModal('reel', video));
    grid.appendChild(card);
  });

  els.libraryContainer.innerHTML = '';
  els.libraryContainer.appendChild(grid);
}

const reelSlideUrls = new Map<string, string>();
const reelLoadingIds = new Set<string>();
let reelsObserver: IntersectionObserver | null = null;
let reelActivationSeq = 0;
let isReelsOpening = false;

function pauseAllReelsExcept(activeId: string | null, unloadFar = false, activeIdx = -1) {
  els.reelsSnapTrack.querySelectorAll('.reel-slide').forEach((slide) => {
    const sid = slide.getAttribute('data-reel-id');
    const vid = slide.querySelector('.reel-video') as HTMLVideoElement | null;
    const playOverlay = slide.querySelector('.reel-center-play');
    if (!vid || !sid) return;

    if (sid !== activeId) {
      if (!vid.paused) vid.pause();
      playOverlay?.classList.remove('hidden');
      if (unloadFar && activeIdx >= 0) {
        const sIdx = state.reelsList.findIndex((v) => v.id === sid);
        if (sIdx < 0 || Math.abs(sIdx - activeIdx) > 1) {
          if (vid.hasAttribute('src') || vid.src) {
            vid.preload = 'none';
            vid.removeAttribute('src');
            vid.load();
          }
        }
      }
    }
  });
}

async function resolveReelMediaUrl(reel: ReelRecord): Promise<string> {
  const cached = reelSlideUrls.get(reel.id);
  if (cached) return cached;
  if (reelLoadingIds.has(reel.id)) {
    const signedUrl = await getSignedReadUrl('reels', reel.video_path);
    reelSlideUrls.set(reel.id, signedUrl);
    return signedUrl;
  }
  reelLoadingIds.add(reel.id);
  try {
    const signedUrl = await getSignedReadUrl('reels', reel.video_path);
    reelSlideUrls.set(reel.id, signedUrl);
    return signedUrl;
  } finally {
    reelLoadingIds.delete(reel.id);
  }
}

function syncReelsNavButtons() {
  const idx = state.reelsList.findIndex((v) => v.id === state.activeReelId);
  const total = state.reelsList.length;
  els.reelsCounterLabel.textContent = total > 0 && idx >= 0 ? `${idx + 1} / ${total}` : '0 / 0';
  els.reelsPrevBtn.disabled = idx <= 0;
  els.reelsNextBtn.disabled = idx < 0 || idx >= total - 1;
}

function syncSlideMuteAndSpeedUI() {
  els.reelsSnapTrack.querySelectorAll('.reel-slide').forEach((slide) => {
    const vid = slide.querySelector('.reel-video') as HTMLVideoElement | null;
    if (vid) {
      vid.muted = state.reelsMuted;
      vid.playbackRate = state.reelsSpeed;
    }
    const on = slide.querySelector('[data-icon="vol-on"]');
    const off = slide.querySelector('[data-icon="vol-off"]');
    const lbl = slide.querySelector('[data-label="mute"]');
    on?.classList.toggle('hidden', state.reelsMuted);
    off?.classList.toggle('hidden', !state.reelsMuted);
    if (lbl) lbl.textContent = state.reelsMuted ? 'صامت' : 'الصوت';
    const spd = slide.querySelector('[data-label="speed"]');
    if (spd) spd.textContent = `${state.reelsSpeed}x`;
  });
}

async function activateReelSlide(reelId: string) {
  const seq = ++reelActivationSeq;
  state.activeReelId = reelId;
  syncReelsNavButtons();

  const idx = state.reelsList.findIndex((v) => v.id === reelId);
  pauseAllReelsExcept(reelId, true, idx);

  const slide = els.reelsSnapTrack.querySelector(`.reel-slide[data-reel-id="${CSS.escape(reelId)}"]`);
  const vid = slide?.querySelector('.reel-video') as HTMLVideoElement | null;
  const playOverlay = slide?.querySelector('.reel-center-play');
  const obj = state.reelsList[idx];
  if (!slide || !vid || !obj) return;

  try {
    // Prefer already-prefetched signed URL for instant zero-round-trip swipe playback
    let targetSrc: string | null = reelSlideUrls.get(reelId) || null;
    if (!targetSrc) {
      try {
        const ticket = await getCachedVideoTicket('reels', obj.video_path);
        targetSrc = ticket.signedUrl || ticket.streamUrl || ticket.fallbackStreamUrl;
        if (targetSrc) reelSlideUrls.set(reelId, targetSrc);
      } catch {
        targetSrc = await resolveReelMediaUrl(obj);
      }
    }

    if (seq !== reelActivationSeq || state.activeReelId !== reelId || !slide.isConnected) return;

    if (targetSrc && vid.getAttribute('src') !== targetSrc) {
      vid.preload = 'auto';
      vid.src = targetSrc;
    }
    vid.muted = state.reelsMuted;
    vid.playbackRate = state.reelsSpeed;

    // Quietly warm metadata for the very next reel without decoding multiple videos at once
    const nextReel = state.reelsList[idx + 1];
    if (nextReel) {
      const nextUrl = reelSlideUrls.get(nextReel.id);
      const nextSlide = els.reelsSnapTrack.querySelector(`.reel-slide[data-reel-id="${CSS.escape(nextReel.id)}"]`);
      const nextVid = nextSlide?.querySelector('.reel-video') as HTMLVideoElement | null;
      if (nextUrl && nextVid && !nextVid.getAttribute('src')) {
        nextVid.preload = 'metadata';
        nextVid.src = nextUrl;
      }
    }

    pauseAllReelsExcept(reelId, false, idx);
    try {
      await vid.play();
      if (seq !== reelActivationSeq || state.activeReelId !== reelId) {
        vid.pause();
        return;
      }
      playOverlay?.classList.add('hidden');
    } catch {
      if (seq !== reelActivationSeq || state.activeReelId !== reelId) return;
      vid.muted = true;
      state.reelsMuted = true;
      syncSlideMuteAndSpeedUI();
      try {
        await vid.play();
        if (seq !== reelActivationSeq || state.activeReelId !== reelId) {
          vid.pause();
          return;
        }
        playOverlay?.classList.add('hidden');
      } catch {
        playOverlay?.classList.remove('hidden');
      }
    }
  } catch {
    if (seq === reelActivationSeq) {
      slide.querySelector('.reel-error-note')?.classList.remove('hidden');
    }
  }
}

function scrollToReelIndex(index: number) {
  if (index < 0 || index >= state.reelsList.length) return;
  const targetId = state.reelsList[index].id;
  const slide = els.reelsSnapTrack.querySelector(`[data-reel-id="${CSS.escape(targetId)}"]`);
  slide?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function getLatestSortedReels(): ReelRecord[] {
  return [...state.reels].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function openLatestReel() {
  const newestList = getLatestSortedReels();
  if (newestList.length === 0) {
    showToast('error', 'لا توجد مقاطع ريلز للعرض.');
    return;
  }
  openReelsFeed(null);
}

async function openReelsFeed(startId: string | null = null) {
  const list = startId ? getFilteredAndSortedReels() : getLatestSortedReels();
  if (list.length === 0) {
    showToast('error', 'لا توجد مقاطع ريلز للعرض.');
    return;
  }

  if (!els.videoEl.paused) {
    els.videoEl.pause();
  }

  reelActivationSeq += 1;
  isReelsOpening = true;
  reelsObserver?.disconnect();
  reelsObserver = null;
  reelSlideUrls.clear();
  reelLoadingIds.clear();

  state.reelsList = list;
  const target = (startId && list.find((v) => v.id === startId)) || list[0];
  state.activeReelId = target.id;
  els.reelsAddBtn.classList.toggle('hidden', !canPublishReels());
  els.reelsSnapTrack.innerHTML = '';

  list.forEach((video) => {
    const canEdit = canManageReel(video);
    const isLiked = Boolean(video.liked_by_me);
    const authorHandle = video.author_name ? `@${video.author_name}` : '@أفق التعليمية';
    const dimsLabel = video.width && video.height ? `${video.width}×${video.height}` : '9:16';
    const slide = document.createElement('section');
    slide.className = 'reel-slide';
    slide.setAttribute('data-reel-id', video.id);
    slide.innerHTML = `
      <div class="reel-stage-shell">
        <video class="reel-video" playsinline webkit-playsinline loop preload="none" controlsList="nodownload" disablePictureInPicture disableRemotePlayback ${safeMediaUrl(video.thumbnail_url) ? `poster="${escapeHtml(safeMediaUrl(video.thumbnail_url))}"` : ''}></video>
        <div class="reel-stage-scrim"></div>
        <div class="reel-error-note hidden" style="position:absolute; inset:0; z-index:8; display:flex; align-items:center; justify-content:center; padding:1.5rem; text-align:center; background:rgba(0,0,0,0.75); color:#fecdd3; font-size:0.875rem;">تعذر تحميل ملف الريلز.</div>
        <div class="reel-center-play"><button type="button" class="reel-center-play-btn" aria-label="تشغيل أو إيقاف"><svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" style="transform:translateX(2px);"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg></button></div>
        <div class="reel-side-rail">
          <button type="button" class="reel-rail-btn${isLiked ? ' liked' : ''}" data-action="like">
            <span class="reel-rail-circle"><svg width="20" height="20" viewBox="0 0 24 24" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"></path></svg></span>
            <span class="reel-rail-label" data-label="like">${video.likes_count || 0}</span>
          </button>
          <button type="button" class="reel-rail-btn" data-action="mute">
            <span class="reel-rail-circle">
              <svg data-icon="vol-on" class="${state.reelsMuted ? 'hidden' : ''}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>
              <svg data-icon="vol-off" class="${state.reelsMuted ? '' : 'hidden'}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="22" y1="9" x2="16" y2="15"></line><line x1="16" y1="9" x2="22" y2="15"></line></svg>
            </span>
            <span class="reel-rail-label" data-label="mute">${state.reelsMuted ? 'صامت' : 'الصوت'}</span>
          </button>
          <button type="button" class="reel-rail-btn" data-action="speed">
            <span class="reel-rail-circle"><span class="font-mono-tabular" dir="ltr" style="font-size:0.75rem; font-weight:700;" data-label="speed">${state.reelsSpeed}x</span></span>
            <span class="reel-rail-label">السرعة</span>
          </button>
          ${
            canEdit
              ? `<button type="button" class="reel-rail-btn" data-action="edit"><span class="reel-rail-circle"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path></svg></span><span class="reel-rail-label">تعديل</span></button>
                 <button type="button" class="reel-rail-btn" data-action="delete"><span class="reel-rail-circle"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path></svg></span><span class="reel-rail-label">حذف</span></button>`
              : ''
          }
        </div>
        <div class="reel-bottom-info">
          <span class="reel-author-handle">${escapeHtml(authorHandle)}</span>
          <h2 class="reel-slide-title">${escapeHtml(video.title)}</h2>
          ${video.description ? `<p class="reel-slide-desc">${escapeHtml(video.description)}</p>` : ''}
          <div class="reel-slide-meta">
            <span dir="ltr" class="font-mono-tabular">${formatDuration(video.duration)}</span>
            <span>·</span>
            <span dir="ltr" class="font-mono-tabular">${escapeHtml(dimsLabel)}</span>
            <span>·</span>
            <span>${formatRelativeArabicDate(video.created_at)}</span>
          </div>
        </div>
        <div class="reel-progress-bar"><div class="reel-progress-track"><div class="reel-progress-fill"></div></div></div>
      </div>
    `;

    const vid = slide.querySelector('.reel-video') as HTMLVideoElement;
    const centerPlay = slide.querySelector('.reel-center-play')!;
    const centerBtn = slide.querySelector('.reel-center-play-btn')!;
    const progBar = slide.querySelector('.reel-progress-bar')!;
    const progFill = slide.querySelector('.reel-progress-fill') as HTMLElement;

    const toggleSlidePlay = async () => {
      if (!vid.src) {
        await activateReelSlide(video.id);
        return;
      }
      if (vid.paused || vid.ended) {
        state.activeReelId = video.id;
        pauseAllReelsExcept(video.id, false, -1);
        await vid.play().catch(() => {});
        centerPlay.classList.add('hidden');
      } else {
        vid.pause();
        centerPlay.classList.remove('hidden');
      }
    };
    vid.addEventListener('click', toggleSlidePlay);
    vid.addEventListener('contextmenu', (e) => e.preventDefault());
    centerBtn.addEventListener('click', toggleSlidePlay);
    vid.addEventListener('play', () => {
      if (state.activeReelId !== video.id || state.reelsList.length === 0) {
        vid.pause();
        return;
      }
      pauseAllReelsExcept(video.id, false, -1);
      centerPlay.classList.add('hidden');
    });
    vid.addEventListener('pause', () => centerPlay.classList.remove('hidden'));
    vid.addEventListener('timeupdate', () => {
      const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
      if (dur > 0) progFill.style.width = `${Math.min(100, (vid.currentTime / dur) * 100)}%`;
    });
    progBar.addEventListener('click', (e: Event) => {
      const me = e as MouseEvent;
      const rect = progBar.getBoundingClientRect();
      const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
      if (rect.width > 0 && dur > 0) {
        const ratio = Math.max(0, Math.min(1, (me.clientX - rect.left) / rect.width));
        vid.currentTime = ratio * dur;
      }
    });

    slide.querySelector('[data-action="like"]')?.addEventListener('click', async (e) => {
      if (!state.profile) return;
      const btn = e.currentTarget as HTMLElement;
      const currentlyLiked = Boolean(video.liked_by_me);
      try {
        const nowLiked = await toggleReelLike(video.id, state.profile.id, currentlyLiked);
        video.liked_by_me = nowLiked;
        video.likes_count = Math.max(0, (video.likes_count || 0) + (nowLiked ? 1 : -1));
        btn.classList.toggle('liked', nowLiked);
        btn.querySelector('svg')?.setAttribute('fill', nowLiked ? 'currentColor' : 'none');
        const lbl = btn.querySelector('[data-label="like"]');
        if (lbl) lbl.textContent = String(video.likes_count);
      } catch {}
    });
    slide.querySelector('[data-action="mute"]')?.addEventListener('click', () => {
      state.reelsMuted = !state.reelsMuted;
      syncSlideMuteAndSpeedUI();
    });
    slide.querySelector('[data-action="speed"]')?.addEventListener('click', () => {
      state.reelsSpeed = REELS_SPEEDS[(REELS_SPEEDS.indexOf(state.reelsSpeed) + 1) % REELS_SPEEDS.length];
      syncSlideMuteAndSpeedUI();
    });
    slide.querySelector('[data-action="edit"]')?.addEventListener('click', () => openEditModal(video));
    slide.querySelector('[data-action="delete"]')?.addEventListener('click', () => openDeleteModal('reel', video));

    els.reelsSnapTrack.appendChild(slide);
  });

  els.reelsModal.classList.remove('hidden');
  const targetSlide = els.reelsSnapTrack.querySelector(`[data-reel-id="${CSS.escape(target.id)}"]`) as HTMLElement | null;
  if (targetSlide) {
    els.reelsSnapTrack.scrollTop = targetSlide.offsetTop;
  }

  // Batch prefetch signed URLs once (in JS memory only, not bound to video elements)
  const batchUrls = await getBatchReelSignedUrls(list.map((v) => v.video_path));
  list.forEach((v) => {
    const u = batchUrls[v.video_path];
    if (u) reelSlideUrls.set(v.id, u);
  });

  if (!state.activeReelId || els.reelsModal.classList.contains('hidden')) {
    isReelsOpening = false;
    return;
  }

  reelsObserver = new IntersectionObserver(
    (entries) => {
      if (isReelsOpening) return;
      let bestId: string | null = null;
      let bestRatio = 0;
      entries.forEach((entry) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.7 && entry.intersectionRatio > bestRatio) {
          bestRatio = entry.intersectionRatio;
          bestId = entry.target.getAttribute('data-reel-id');
        }
      });
      if (bestId && bestId !== state.activeReelId) {
        activateReelSlide(bestId);
      }
    },
    { root: els.reelsSnapTrack, threshold: [0.7] },
  );
  els.reelsSnapTrack.querySelectorAll('.reel-slide').forEach((s) => reelsObserver!.observe(s));

  requestAnimationFrame(() => {
    isReelsOpening = false;
    if (!els.reelsModal.classList.contains('hidden') && state.activeReelId) {
      activateReelSlide(target.id);
    }
  });
}

function closeReelsFeed() {
  reelActivationSeq += 1;
  isReelsOpening = false;
  reelsObserver?.disconnect();
  reelsObserver = null;
  els.reelsSnapTrack.querySelectorAll('.reel-video').forEach((el) => {
    const v = el as HTMLVideoElement;
    v.pause();
    v.removeAttribute('src');
    v.load();
  });
  reelSlideUrls.clear();
  reelLoadingIds.clear();
  state.activeReelId = null;
  state.reelsList = [];
  els.reelsSnapTrack.innerHTML = '';
  els.reelsModal.classList.add('hidden');
}

els.reelsSnapTrack.addEventListener('contextmenu', (e) => e.preventDefault());
els.openReelsFeedBtn.addEventListener('click', () => openLatestReel());
els.reelsCloseBtn.addEventListener('click', closeReelsFeed);
els.reelsAddBtn.addEventListener('click', openDevicePicker);
els.reelsPrevBtn.addEventListener('click', () => {
  const idx = state.reelsList.findIndex((v) => v.id === state.activeReelId);
  if (idx > 0) scrollToReelIndex(idx - 1);
});
els.reelsNextBtn.addEventListener('click', () => {
  const idx = state.reelsList.findIndex((v) => v.id === state.activeReelId);
  if (idx >= 0 && idx < state.reelsList.length - 1) scrollToReelIndex(idx + 1);
});

// =====================================================================
// 9. Modals: User, Teacher, Course, Lesson, Reel (Vertical 9:16), Unlock, Delete
// =====================================================================
function openUserModal(scope: 'admin' | 'supervisor', mode: 'create' | 'edit', user: ProfileRecord | null) {
  state.userModalScope = scope;
  state.userModalMode = mode;
  state.editingUser = user;
  els.userFormErrorBanner.classList.add('hidden');

  if (mode === 'create') {
    els.userFormModalTitle.textContent = scope === 'supervisor' ? 'إضافة حساب طالب جديد' : 'إنشاء حساب مستخدم جديد';
    els.userFormModalSubtitle.textContent =
      scope === 'supervisor' ? 'يُنشأ الحساب بصلاحية طالب فقط.' : 'حدد نوع الحساب والصلاحيات في قاعدة البيانات.';
    els.userFullnameInput.value = '';
    els.userEmailInput.value = '';
    els.userEmailInput.disabled = false;
    els.userEmailWrap.classList.remove('hidden');
    els.userPasswordLabel.textContent = 'كلمة المرور *';
    els.userPasswordInput.required = true;
    els.userPasswordInput.value = '';
    els.userRoleSelect.value = 'student';
    els.userRoleWrap.classList.toggle('hidden', scope === 'supervisor');
    els.userActiveWrap.classList.add('hidden');
  } else if (user) {
    els.userFormModalTitle.textContent = 'تعديل بيانات الحساب';
    els.userFormModalSubtitle.textContent = user.email;
    els.userFullnameInput.value = user.full_name;
    els.userEmailInput.value = user.email;
    els.userEmailInput.disabled = true;
    els.userEmailWrap.classList.remove('hidden');
    els.userPasswordLabel.textContent = 'كلمة مرور جديدة (اختياري)';
    els.userPasswordInput.required = false;
    els.userPasswordInput.value = '';
    els.userRoleSelect.value = user.role;
    els.userRoleWrap.classList.toggle('hidden', scope === 'supervisor');
    els.userActiveWrap.classList.remove('hidden');
    els.userActiveCheckbox.checked = user.is_active;
  }
  els.userTeacherBioWrap.classList.toggle('hidden', !(scope === 'admin' && mode === 'create' && els.userRoleSelect.value === 'teacher'));
  els.userFormModal.classList.remove('hidden');
}

els.userRoleSelect.addEventListener('change', () => {
  els.userTeacherBioWrap.classList.toggle(
    'hidden',
    !(state.userModalScope === 'admin' && state.userModalMode === 'create' && els.userRoleSelect.value === 'teacher'),
  );
});
els.userFormCloseBtn.addEventListener('click', () => els.userFormModal.classList.add('hidden'));
els.userFormCancelBtn.addEventListener('click', () => els.userFormModal.classList.add('hidden'));

els.userForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.userFormErrorBanner.classList.add('hidden');
  els.userFormSubmitBtn.disabled = true;
  try {
    const fullName = els.userFullnameInput.value.trim();
    const email = els.userEmailInput.value.trim();
    const password = els.userPasswordInput.value;
    if (state.userModalScope === 'supervisor') {
      if (state.userModalMode === 'create') {
        await supervisorCreateStudent({ email, password, fullName });
        showToast('success', 'تم إنشاء حساب الطالب بنجاح.');
      } else if (state.editingUser) {
        if (password.length > 0 && password.length < 6) {
          throw new Error('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
        }
        await supervisorUpdateStudent(state.editingUser.id, {
          fullName,
          isActive: els.userActiveCheckbox.checked,
          password: password || undefined,
        });
        showToast('success', password ? 'تم تحديث بيانات الطالب وكلمة المرور بنجاح.' : 'تم تحديث بيانات الطالب بنجاح.');
      }
    } else {
      const selectedRole = els.userRoleSelect.value as UserRole;
      if (state.userModalMode === 'create') {
        await adminCreateUser({
          email,
          password,
          fullName,
          role: selectedRole,
          teacherBio: els.userTeacherBioInput.value.trim(),
        });
        showToast('success', 'تم إنشاء الحساب بنجاح.');
      } else if (state.editingUser) {
        await adminUpdateUser(state.editingUser.id, {
          fullName,
          role: selectedRole,
          isActive: els.userActiveCheckbox.checked,
          password: password || undefined,
        });
        showToast('success', 'تم تحديث الحساب بنجاح.');
      }
    }
    els.userFormModal.classList.add('hidden');
    await refreshAll();
  } catch (err) {
    els.userFormErrorText.textContent = err instanceof Error ? err.message : 'تعذر حفظ الحساب.';
    els.userFormErrorBanner.classList.remove('hidden');
  } finally {
    els.userFormSubmitBtn.disabled = false;
  }
});

// Teacher Form Modal
function renderTeacherAvatarPreview() {
  const safeUrl = safeMediaUrl(state.teacherAvatarPreviewUrl);
  if (safeUrl) {
    els.teacherAvatarPreviewBox.innerHTML = `<img src="${escapeHtml(safeUrl)}" alt="صورة الأستاذ" class="thumb-preview-img" />`;
  } else {
    els.teacherAvatarPreviewBox.innerHTML = `<span style="font-size:0.75rem; color:var(--text-muted);">بدون صورة</span>`;
  }
  els.teacherClearAvatarBtn.classList.toggle('hidden', !safeUrl);
}

function openTeacherModal(teacher: TeacherRecord | null) {
  state.editingTeacher = teacher;
  state.teacherAvatarFile = null;
  if (state.teacherAvatarPreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(state.teacherAvatarPreviewUrl);
  state.teacherAvatarPreviewUrl = teacher?.avatar_url || null;
  state.teacherRemoveExistingAvatar = false;
  els.teacherFormErrorBanner.classList.add('hidden');
  els.teacherFormModalTitle.textContent = teacher ? 'تعديل بيانات الأستاذ' : 'إضافة أستاذ جديد';

  els.teacherUserSelect.innerHTML = '<option value="">-- بدون ربط بحساب دخول --</option>';
  state.adminUsers
    .filter((u) => u.role === 'teacher' || u.role === 'admin')
    .forEach((u) => {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `${u.full_name} (${u.email})`;
      els.teacherUserSelect.appendChild(opt);
    });

  els.teacherNameInput.value = teacher?.name || '';
  els.teacherBioInput.value = teacher?.bio || '';
  els.teacherUserSelect.value = teacher?.user_id || '';
  els.teacherActiveCheckbox.checked = teacher ? teacher.is_active : true;
  renderTeacherAvatarPreview();
  els.teacherFormModal.classList.remove('hidden');
}

els.teacherFormCloseBtn.addEventListener('click', () => els.teacherFormModal.classList.add('hidden'));
els.teacherFormCancelBtn.addEventListener('click', () => els.teacherFormModal.classList.add('hidden'));
els.teacherPickAvatarBtn.addEventListener('click', () => {
  els.teacherAvatarInput.value = '';
  els.teacherAvatarInput.click();
});
els.teacherAvatarInput.addEventListener('change', (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  state.teacherAvatarFile = file;
  state.teacherRemoveExistingAvatar = false;
  state.teacherAvatarPreviewUrl = URL.createObjectURL(file);
  renderTeacherAvatarPreview();
});
els.teacherClearAvatarBtn.addEventListener('click', () => {
  state.teacherAvatarFile = null;
  state.teacherAvatarPreviewUrl = null;
  state.teacherRemoveExistingAvatar = true;
  renderTeacherAvatarPreview();
});
els.teacherForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.teacherFormSubmitBtn.disabled = true;
  els.teacherFormErrorBanner.classList.add('hidden');
  try {
    await upsertTeacher({
      id: state.editingTeacher?.id,
      user_id: els.teacherUserSelect.value || null,
      name: els.teacherNameInput.value.trim(),
      bio: els.teacherBioInput.value.trim(),
      is_active: els.teacherActiveCheckbox.checked,
      avatarFile: state.teacherAvatarFile,
      removeAvatar: state.teacherRemoveExistingAvatar,
      existingAvatarPath: state.editingTeacher?.avatar_path || null,
    });
    els.teacherFormModal.classList.add('hidden');
    showToast('success', 'تم حفظ بيانات الأستاذ بنجاح.');
    await refreshAll();
  } catch (err) {
    els.teacherFormErrorText.textContent = err instanceof Error ? err.message : 'تعذر حفظ بيانات الأستاذ.';
    els.teacherFormErrorBanner.classList.remove('hidden');
  } finally {
    els.teacherFormSubmitBtn.disabled = false;
  }
});

// Course Form Modal (Strictly uses Teacher Dropdown)
function renderCourseCoverPreview() {
  const safeUrl = safeMediaUrl(state.courseCoverPreviewUrl);
  if (safeUrl) {
    els.courseCoverPreviewBox.innerHTML = `<img src="${escapeHtml(safeUrl)}" alt="غلاف الدورة" class="thumb-preview-img" />`;
  } else {
    els.courseCoverPreviewBox.innerHTML = `<span style="font-size:0.75rem; color:var(--text-muted);">بدون صورة</span>`;
  }
  els.courseClearCoverBtn.classList.toggle('hidden', !safeUrl);
}

function populateCourseTeacherDropdown(selectedId = '') {
  els.courseTeacherSelect.innerHTML = '';
  const activeTeachers = state.teachers.filter((t) => t.is_active || t.id === selectedId);
  if (activeTeachers.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'يرجى إضافة أستاذ أولاً من قسم إدارة الأستاذة';
    els.courseTeacherSelect.appendChild(opt);
    return;
  }
  activeTeachers.forEach((t) => {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.name;
    els.courseTeacherSelect.appendChild(opt);
  });
  if (selectedId && activeTeachers.some((t) => t.id === selectedId)) {
    els.courseTeacherSelect.value = selectedId;
  }
}

function openCourseCreateModal() {
  if (!isAdmin()) return;
  state.courseFormMode = 'create';
  state.editingCourse = null;
  state.courseCoverBlob = null;
  state.courseCoverPreviewUrl = null;
  state.courseRemoveExistingCover = false;
  els.courseFormErrorBanner.classList.add('hidden');
  els.courseFormModalTitle.textContent = 'إضافة دورة تعليمية جديدة';
  els.courseFormSubmitLabel.textContent = 'حفظ الدورة';
  els.courseTitleInput.value = '';
  els.courseCategoryInput.value = '';
  els.coursePriceInput.value = '';
  els.courseOldPriceInput.value = '';
  els.courseCurrencyInput.value = 'د.أ';
  els.courseDescInput.value = '';
  els.coursePublishedToggle.checked = true;
  populateCourseTeacherDropdown();
  renderCourseCoverPreview();
  els.courseFormModal.classList.remove('hidden');
}

function openCourseEditModal(course: CourseRecord) {
  if (!isAdmin()) return;
  state.courseFormMode = 'edit';
  state.editingCourse = course;
  state.courseCoverBlob = null;
  state.courseCoverPreviewUrl = course.cover_url || null;
  state.courseRemoveExistingCover = false;
  els.courseFormErrorBanner.classList.add('hidden');
  els.courseFormModalTitle.textContent = 'تعديل بيانات الدورة';
  els.courseFormSubmitLabel.textContent = 'حفظ التعديلات';
  els.courseTitleInput.value = course.title;
  els.courseCategoryInput.value = course.category || '';
  els.coursePriceInput.value = course.price !== undefined && course.price !== null ? String(course.price) : '';
  els.courseOldPriceInput.value = course.old_price !== undefined && course.old_price !== null ? String(course.old_price) : '';
  els.courseCurrencyInput.value = (course.currency || 'د.أ').trim() || 'د.أ';
  els.courseDescInput.value = course.description || '';
  els.coursePublishedToggle.checked = course.is_published;
  populateCourseTeacherDropdown(course.teacher_id || '');
  renderCourseCoverPreview();
  els.courseFormModal.classList.remove('hidden');
}

els.courseFormCloseBtn.addEventListener('click', () => els.courseFormModal.classList.add('hidden'));
els.courseFormCancelBtn.addEventListener('click', () => els.courseFormModal.classList.add('hidden'));
els.coursePickCoverBtn.addEventListener('click', () => {
  els.courseCoverInput.value = '';
  els.courseCoverInput.click();
});
els.courseCoverInput.addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  state.courseCoverBlob = f;
  state.courseRemoveExistingCover = false;
  state.courseCoverPreviewUrl = URL.createObjectURL(f);
  renderCourseCoverPreview();
});
els.courseClearCoverBtn.addEventListener('click', () => {
  state.courseCoverBlob = null;
  state.courseCoverPreviewUrl = null;
  state.courseRemoveExistingCover = true;
  renderCourseCoverPreview();
});
els.courseForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.profile || !isAdmin()) return;
  els.courseFormErrorBanner.classList.add('hidden');
  if (!els.courseTeacherSelect.value) {
    els.courseFormErrorText.textContent = 'يرجى اختيار الأستاذ المسؤول عن الدورة من القائمة.';
    els.courseFormErrorBanner.classList.remove('hidden');
    return;
  }
  els.courseFormSubmitBtn.disabled = true;
  try {
    const rawPrice = els.coursePriceInput.value.trim();
    const rawOldPrice = els.courseOldPriceInput.value.trim();
    const parsedPrice = rawPrice === '' ? null : Number(rawPrice);
    const parsedOldPrice = rawOldPrice === '' ? null : Number(rawOldPrice);
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      throw new Error('يرجى إدخال سعر حالي صحيح.');
    }
    if (parsedOldPrice !== null && (!Number.isFinite(parsedOldPrice) || parsedOldPrice < 0)) {
      throw new Error('يرجى إدخال سعر قديم صحيح.');
    }
    const saved = await saveCourse({
      id: state.editingCourse?.id,
      title: els.courseTitleInput.value.trim(),
      description: els.courseDescInput.value.trim(),
      category: els.courseCategoryInput.value.trim() || 'عام',
      teacher_id: els.courseTeacherSelect.value,
      is_published: els.coursePublishedToggle.checked,
      price: parsedPrice,
      old_price: parsedOldPrice,
      currency: els.courseCurrencyInput.value.trim() || 'د.أ',
      coverFile: state.courseCoverBlob,
      removeCover: state.courseRemoveExistingCover,
      existingCoverPath: state.editingCourse?.cover_path || null,
      createdBy: state.profile.id,
    });
    els.courseFormModal.classList.add('hidden');
    if (saved.needsPricingPatch) {
      showToast('success', 'تم حفظ الدورة، ولحفظ الأسعار شغّل تحديث الأسعار والدروس المجانية مرة واحدة.');
    } else {
      showToast('success', 'تم حفظ الدورة بنجاح.');
    }
    await refreshAll();
  } catch (err) {
    els.courseFormErrorText.textContent = err instanceof Error ? err.message : 'تعذر حفظ الدورة.';
    els.courseFormErrorBanner.classList.remove('hidden');
  } finally {
    els.courseFormSubmitBtn.disabled = false;
  }
});

// Lesson Form Modal
async function analyzeSelectedLessonFile(file: File) {
  const seq = ++state.lessonAnalysisSeq;
  state.isLessonProbing = true;
  state.lessonFileUnreadable = false;
  els.lessonFormSubmitBtn.disabled = true;
  els.lessonFileName.textContent = file.name;
  els.lessonFileMeta.textContent = `${formatFileSize(file.size)} · جاري الفحص...`;
  try {
    const probe = await probeVideoFile(file, 0.15);
    if (seq !== state.lessonAnalysisSeq) return;
    state.lessonDuration = probe.duration;
    state.lessonWidth = probe.width;
    state.lessonHeight = probe.height;
    els.lessonFileMeta.textContent = `${formatFileSize(file.size)} · ${formatDuration(probe.duration)}`;
  } catch {
    state.lessonFileUnreadable = true;
    els.lessonFormErrorText.textContent = 'تعذر قراءة ملف الفيديو المختار.';
    els.lessonFormErrorBanner.classList.remove('hidden');
  } finally {
    if (seq === state.lessonAnalysisSeq) {
      state.isLessonProbing = false;
      els.lessonFormSubmitBtn.disabled = false;
    }
  }
}

function openLessonCreateModal(courseId: string, preselectedFile: File | null = null) {
  const existing = state.lessonsByCourse.get(courseId) || [];
  state.lessonFormMode = 'create';
  state.lessonCourseId = courseId;
  state.editingLesson = null;
  state.lessonFile = preselectedFile;
  state.lessonFileUnreadable = false;
  els.lessonFormErrorBanner.classList.add('hidden');
  els.lessonFormModalTitle.textContent = 'إضافة درس جديد للدورة';
  els.lessonFormSubmitLabel.textContent = 'حفظ الدرس';
  els.lessonTitleInput.value = preselectedFile ? stripFileExtension(preselectedFile.name) : '';
  els.lessonOrderInput.value = String(existing.length + 1);
  els.lessonStatusSelect.value = 'published';
  els.lessonDescInput.value = '';
  els.lessonFileName.textContent = preselectedFile ? preselectedFile.name : 'لم يتم اختيار ملف فيديو بعد';
  els.lessonFileMeta.textContent = 'يدعم صيغ MP4 و WebM';
  els.lessonFormModal.classList.remove('hidden');
  if (preselectedFile) analyzeSelectedLessonFile(preselectedFile);
}

function openLessonEditModal(courseId: string, lesson: LessonRecord) {
  state.lessonFormMode = 'edit';
  state.lessonCourseId = courseId;
  state.editingLesson = lesson;
  state.lessonFile = null;
  state.lessonFileUnreadable = false;
  state.lessonDuration = lesson.duration;
  state.lessonWidth = lesson.width;
  state.lessonHeight = lesson.height;
  els.lessonFormErrorBanner.classList.add('hidden');
  els.lessonFormModalTitle.textContent = 'تعديل الدرس';
  els.lessonFormSubmitLabel.textContent = 'حفظ التعديلات';
  els.lessonTitleInput.value = lesson.title;
  els.lessonOrderInput.value = String(lesson.lesson_order);
  els.lessonStatusSelect.value = lesson.status === 'draft' ? 'draft' : lesson.is_free ? 'free' : 'published';
  els.lessonDescInput.value = lesson.description || '';
  els.lessonFileName.textContent = lesson.file_name || 'فيديو الدرس الحالي محفوظ سحابياً';
  els.lessonFileMeta.textContent = `${formatFileSize(lesson.file_size)} · ${formatDuration(lesson.duration)}`;
  els.lessonFormModal.classList.remove('hidden');
}

els.lessonFormCloseBtn.addEventListener('click', () => els.lessonFormModal.classList.add('hidden'));
els.lessonFormCancelBtn.addEventListener('click', () => els.lessonFormModal.classList.add('hidden'));
els.lessonPickVideoBtn.addEventListener('click', () => {
  els.lessonVideoInput.value = '';
  els.lessonVideoInput.click();
});
els.lessonVideoInput.addEventListener('change', (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  if (!isSupportedVideoFile(file)) {
    els.lessonFormErrorText.textContent = 'يرجى اختيار ملف فيديو MP4 أو WebM.';
    els.lessonFormErrorBanner.classList.remove('hidden');
    return;
  }
  els.lessonFormErrorBanner.classList.add('hidden');
  state.lessonFile = file;
  if (!els.lessonTitleInput.value.trim()) els.lessonTitleInput.value = stripFileExtension(file.name);
  analyzeSelectedLessonFile(file);
});

els.lessonForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.profile || !state.lessonCourseId) return;
  els.lessonFormErrorBanner.classList.add('hidden');
  if (state.lessonFormMode === 'create' && !state.lessonFile) {
    els.lessonFormErrorText.textContent = 'يرجى رفع ملف فيديو للدرس أولاً.';
    els.lessonFormErrorBanner.classList.remove('hidden');
    return;
  }
  els.lessonFormSubmitBtn.disabled = true;
  els.lessonFormSubmitLabel.textContent = 'جاري الرفع إلى Supabase...';
  try {
    const selectedMode = els.lessonStatusSelect.value;
    const statusVal: 'draft' | 'published' = selectedMode === 'draft' ? 'draft' : 'published';
    const isFreeVal = selectedMode === 'free';
    const saved = await saveLesson({
      id: state.editingLesson?.id,
      course_id: state.lessonCourseId,
      title: els.lessonTitleInput.value.trim(),
      description: els.lessonDescInput.value.trim(),
      lesson_order: Number(els.lessonOrderInput.value) || 1,
      status: statusVal,
      is_free: isFreeVal,
      videoFile: state.lessonFile,
      fileName: state.lessonFile?.name,
      mimeType: state.lessonFile ? resolveVideoMimeType(state.lessonFile) : undefined,
      fileSize: state.lessonFile?.size,
      duration: state.lessonDuration,
      width: state.lessonWidth,
      height: state.lessonHeight,
      existingVideoPath: state.editingLesson?.video_path || null,
      createdBy: state.profile.id,
    });
    els.lessonFormModal.classList.add('hidden');
    if (saved.needsFreeLessonPatch) {
      showToast('success', 'تم حفظ الدرس، ولتفعيل خيار الدرس المجاني شغّل تحديث قاعدة البيانات مرة واحدة.');
    } else {
      showToast('success', 'تم حفظ الدرس ورفع الفيديو بنجاح.');
    }
    await refreshAll();
  } catch (err) {
    els.lessonFormErrorText.textContent = err instanceof Error ? err.message : 'تعذر حفظ الدرس.';
    els.lessonFormErrorBanner.classList.remove('hidden');
  } finally {
    els.lessonFormSubmitBtn.disabled = false;
    els.lessonFormSubmitLabel.textContent = state.lessonFormMode === 'create' ? 'حفظ الدرس' : 'حفظ التعديلات';
  }
});

// Reels Form Modal (Enforces Vertical 9:16 video!)
function openDevicePicker() {
  if (!canPublishReels()) {
    showToast('error', 'نشر الريلز متاح للمسؤول والمشرف والأستاذ فقط.');
    return;
  }
  els.globalPicker.value = '';
  els.globalPicker.click();
}

function renderFormThumbPreview() {
  const safeUrl = safeMediaUrl(state.formThumbPreviewUrl);
  if (state.isProbing) {
    els.thumbPreviewBox.innerHTML = `<span style="font-size:0.75rem; color:var(--text-muted);">جاري الفحص...</span>`;
  } else if (safeUrl) {
    els.thumbPreviewBox.innerHTML = `<img src="${escapeHtml(safeUrl)}" alt="غلاف الريلز" class="thumb-preview-img" />`;
  } else {
    els.thumbPreviewBox.innerHTML = `<span style="font-size:0.72rem; color:var(--text-muted);">غلاف 9:16</span>`;
  }
  els.recaptureBtn.classList.toggle('hidden', !state.formFile || state.formNotVertical);
  els.clearThumbBtn.classList.toggle('hidden', !safeUrl);
}

function syncReelFormState() {
  els.formSubmitBtn.disabled =
    state.isSubmitting ||
    state.isProbing ||
    state.formFileUnreadable ||
    state.formNotVertical ||
    (state.formMode === 'create' && !state.formFile);
}

async function analyzeSelectedReelFile(file: File, seekRatio = 0.15) {
  const seq = ++state.formAnalysisSeq;
  state.isProbing = true;
  state.formNotVertical = false;
  state.formFileUnreadable = false;
  els.formErrorBanner.classList.add('hidden');
  els.formFileName.textContent = file.name;
  els.formFileMeta.textContent = `${formatFileSize(file.size)} · جاري فحص الأبعاد...`;
  syncReelFormState();
  renderFormThumbPreview();
  try {
    const probe = await probeVideoFile(file, seekRatio);
    if (seq !== state.formAnalysisSeq) return;
    state.formDuration = probe.duration;
    state.formWidth = probe.width;
    state.formHeight = probe.height;

    if (probe.width > 0 && probe.height > 0 && probe.height <= probe.width) {
      state.formNotVertical = true;
      state.formThumbBlob = null;
      state.formThumbPreviewUrl = null;
      els.formErrorText.textContent = `يجب أن يكون فيديو الريلز طولياً (الارتفاع أكبر من العرض، مثل 9:16). أبعاد هذا الفيديو (${probe.width}×${probe.height}) غير صالحة للريلز.`;
      els.formErrorBanner.classList.remove('hidden');
      els.formFileMeta.textContent = `عرضي (${probe.width}×${probe.height}) — مرفوض`;
      return;
    }

    if (probe.thumbnailBlob) {
      state.formThumbBlob = probe.thumbnailBlob;
      state.formRemoveExistingThumb = false;
      state.formThumbPreviewUrl = URL.createObjectURL(probe.thumbnailBlob);
    }
    els.formFileMeta.textContent = `${formatFileSize(file.size)} · ${formatDuration(probe.duration)} · طولي ${probe.width}×${probe.height}`;
  } catch {
    state.formFileUnreadable = true;
    els.formErrorText.textContent = 'تعذر قراءة ملف الفيديو من الجهاز.';
    els.formErrorBanner.classList.remove('hidden');
  } finally {
    if (seq === state.formAnalysisSeq) {
      state.isProbing = false;
      syncReelFormState();
      renderFormThumbPreview();
    }
  }
}

function openCreateModal(file: File) {
  if (!isSupportedVideoFile(file)) {
    showToast('error', 'صيغة الملف غير مدعومة. اختر MP4 أو WebM.');
    return;
  }
  state.formMode = 'create';
  state.editingReel = null;
  state.formFile = file;
  state.formNotVertical = false;
  state.formFileUnreadable = false;
  state.formThumbBlob = null;
  state.formThumbPreviewUrl = null;
  state.formRemoveExistingThumb = false;
  els.formModalTitle.textContent = 'إضافة ونشر ريلز جديد';
  els.formSubmitLabel.textContent = 'نشر الريلز';
  els.titleInput.value = stripFileExtension(file.name);
  els.videoAuthorInput.value = state.profile?.full_name || '';
  els.descInput.value = '';
  els.formErrorBanner.classList.add('hidden');
  els.formModal.classList.remove('hidden');
  analyzeSelectedReelFile(file, 0.15);
}

function openEditModal(reel: ReelRecord) {
  state.formMode = 'edit';
  state.editingReel = reel;
  state.formFile = null;
  state.formNotVertical = false;
  state.formFileUnreadable = false;
  state.formThumbBlob = null;
  state.formThumbPreviewUrl = reel.thumbnail_url || null;
  state.formRemoveExistingThumb = false;
  els.formModalTitle.textContent = 'تعديل بيانات الريلز';
  els.formSubmitLabel.textContent = 'حفظ التعديلات';
  els.titleInput.value = reel.title;
  els.videoAuthorInput.value = reel.author_name || '';
  els.descInput.value = reel.description || '';
  els.formFileName.textContent = reel.file_name || 'فيديو الريلز الحالي';
  els.formFileMeta.textContent = `${formatFileSize(reel.file_size)} · ${formatDuration(reel.duration)}`;
  els.formErrorBanner.classList.add('hidden');
  syncReelFormState();
  renderFormThumbPreview();
  els.formModal.classList.remove('hidden');
}

els.globalPicker.addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) openCreateModal(f);
});
els.formCloseBtn.addEventListener('click', () => els.formModal.classList.add('hidden'));
els.formCancelBtn.addEventListener('click', () => els.formModal.classList.add('hidden'));
els.formChangeVideoBtn.addEventListener('click', () => {
  els.modalVideoInput.value = '';
  els.modalVideoInput.click();
});
els.modalVideoInput.addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (!isSupportedVideoFile(f)) return;
  state.formFile = f;
  analyzeSelectedReelFile(f, 0.15);
});
els.pickThumbBtn.addEventListener('click', () => {
  els.modalThumbInput.value = '';
  els.modalThumbInput.click();
});
els.modalThumbInput.addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  state.formThumbBlob = f;
  state.formThumbPreviewUrl = URL.createObjectURL(f);
  state.formRemoveExistingThumb = false;
  renderFormThumbPreview();
});
els.recaptureBtn.addEventListener('click', () => {
  if (!state.formFile || state.formNotVertical) return;
  const ratios = [0.15, 0.35, 0.55, 0.75];
  state.formSeekIndex = (state.formSeekIndex + 1) % ratios.length;
  analyzeSelectedReelFile(state.formFile, ratios[state.formSeekIndex]);
});
els.clearThumbBtn.addEventListener('click', () => {
  state.formThumbBlob = null;
  state.formThumbPreviewUrl = null;
  state.formRemoveExistingThumb = true;
  renderFormThumbPreview();
});

els.videoForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.profile || state.formNotVertical) return;
  state.isSubmitting = true;
  syncReelFormState();
  els.formSubmitLabel.textContent = 'جاري النشر على Supabase...';
  try {
    const saved = await saveReel({
      id: state.editingReel?.id,
      title: els.titleInput.value.trim(),
      description: els.descInput.value.trim(),
      authorId: state.profile.id,
      authorName: els.videoAuthorInput.value.trim() || state.profile.full_name,
      videoFile: state.formFile,
      thumbBlob: state.formThumbBlob,
      fileName: state.formFile?.name,
      mimeType: state.formFile ? resolveVideoMimeType(state.formFile) : undefined,
      fileSize: state.formFile?.size,
      duration: state.formDuration,
      width: state.formWidth,
      height: state.formHeight,
      existingVideoPath: state.editingReel?.video_path,
      existingThumbPath: state.editingReel?.thumbnail_path || null,
      removeThumb: state.formRemoveExistingThumb,
    });
    if (state.activeReelId) state.activeReelId = saved.id;
    els.formModal.classList.add('hidden');
    showToast('success', 'تم حفظ الريلز في Supabase بنجاح.');
    await refreshAll();
  } catch (err) {
    els.formErrorText.textContent = err instanceof Error ? err.message : 'تعذر نشر الريلز.';
    els.formErrorBanner.classList.remove('hidden');
  } finally {
    state.isSubmitting = false;
    syncReelFormState();
    els.formSubmitLabel.textContent = state.formMode === 'create' ? 'نشر الريلز' : 'حفظ التعديلات';
  }
});

// Unlock Modal
function openUnlockCourseModal(courseId: string | null = null) {
  state.unlockCourseId = courseId;
  els.unlockErrorBanner.classList.add('hidden');
  els.unlockCodeInput.value = '';
  const c = courseId ? state.courses.find((x) => x.id === courseId) : null;
  if (c) {
    els.unlockCourseInfo.classList.remove('hidden');
    els.unlockCourseTitle.textContent = c.title;
    els.unlockCourseInstructor.textContent = c.teacher?.name || '';
  } else {
    els.unlockCourseInfo.classList.add('hidden');
  }
  els.unlockCourseModal.classList.remove('hidden');
}

els.openUnlockModalBtn.addEventListener('click', () => openUnlockCourseModal(null));
els.unlockCloseBtn.addEventListener('click', () => els.unlockCourseModal.classList.add('hidden'));
els.unlockCancelBtn.addEventListener('click', () => els.unlockCourseModal.classList.add('hidden'));
els.unlockForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.unlockErrorBanner.classList.add('hidden');
  els.unlockSubmitBtn.disabled = true;
  try {
    const res = await redeemActivationCode(els.unlockCodeInput.value);
    if (!res.ok) {
      els.unlockErrorText.textContent = res.error || 'كود التفعيل غير صالح.';
      els.unlockErrorBanner.classList.remove('hidden');
      return;
    }
    els.unlockCourseModal.classList.add('hidden');
    showToast('success', `تم تفعيل دورة «${res.course_title}» بنجاح.`);
    await refreshAll();
    if (res.course_id) setCurrentView('course-detail', res.course_id);
  } catch (err) {
    els.unlockErrorText.textContent = err instanceof Error ? err.message : 'تعذر تفعيل الدورة.';
    els.unlockErrorBanner.classList.remove('hidden');
  } finally {
    els.unlockSubmitBtn.disabled = false;
  }
});

// Delete Confirmation Modal
function openDeleteModal(
  kind: 'course' | 'lesson' | 'course-file' | 'reel' | 'code' | 'user',
  item: CourseRecord | LessonRecord | CourseFileRecord | ReelRecord | ActivationCodeRecord | ProfileRecord,
) {
  state.deleteTarget = { kind, item } as typeof state.deleteTarget;
  if (kind === 'course') {
    els.deleteModalTitle.textContent = 'حذف الدورة نهائياً؟';
    els.deleteModalDesc.textContent = `سيتم حذف دورة «${(item as CourseRecord).title}» وجميع دروسها وفيديوهاتها وملفاتها من Supabase.`;
  } else if (kind === 'lesson') {
    els.deleteModalTitle.textContent = 'حذف الدرس نهائياً؟';
    els.deleteModalDesc.textContent = `سيتم حذف الدرس «${(item as LessonRecord).title}» وملف الفيديو الخاص به.`;
  } else if (kind === 'course-file') {
    els.deleteModalTitle.textContent = 'حذف الملف نهائياً؟';
    els.deleteModalDesc.textContent = `سيتم حذف الملف «${(item as CourseFileRecord).title}» من الدورة نهائياً.`;
  } else if (kind === 'user') {
    els.deleteModalTitle.textContent = 'حذف الحساب نهائياً؟';
    els.deleteModalDesc.textContent = `سيتم حذف حساب «${(item as ProfileRecord).full_name}» (${(item as ProfileRecord).email}).`;
  } else {
    els.deleteModalTitle.textContent = 'حذف الريلز نهائياً؟';
    els.deleteModalDesc.textContent = `سيتم حذف الريلز «${(item as ReelRecord).title}».`;
  }
  els.deleteModal.classList.remove('hidden');
}

els.deleteCancelBtn.addEventListener('click', () => els.deleteModal.classList.add('hidden'));
els.deleteConfirmBtn.addEventListener('click', async () => {
  if (!state.deleteTarget) return;
  els.deleteConfirmBtn.disabled = true;
  try {
    const target = state.deleteTarget;
    if (target.kind === 'course') {
      await deleteCourse(target.item);
      if (state.selectedCourseId === target.item.id) state.selectedCourseId = null;
      showToast('success', 'تم حذف الدورة.');
    } else if (target.kind === 'lesson') {
      await deleteLesson(target.item);
      if (state.activeLessonContext?.lesson.id === target.item.id) closeTheater();
      showToast('success', 'تم حذف الدرس.');
    } else if (target.kind === 'course-file') {
      await deleteCourseFile(target.item);
      showToast('success', 'تم حذف الملف.');
    } else if (target.kind === 'reel') {
      await deleteReel(target.item);
      showToast('success', 'تم حذف الريلز.');
    } else if (target.kind === 'user') {
      await adminDeleteUser(target.item.id);
      showToast('success', 'تم حذف الحساب.');
    }
    els.deleteModal.classList.add('hidden');
    await refreshAll();
  } catch (err) {
    showToast('error', err instanceof Error ? err.message : 'تعذر تنفيذ الحذف.');
  } finally {
    els.deleteConfirmBtn.disabled = false;
  }
});

// =====================================================================
// 10. Existing Custom Video Player (#theater-modal) + Study Progress Heartbeat
// =====================================================================
const QUALITY_TIERS: VideoQualityTier[] = ['1080p', '720p', '480p', '360p'];
const QUALITY_LABELS: Record<VideoQualityTier, string> = {
  '1080p': 'مباشرة أصلية (الأسرع)',
  '720p': 'توفير بيانات · عبر الخادم',
  '480p': 'توفير متوسط · عبر الخادم',
  '360p': 'توفير عالٍ · عبر الخادم',
};

const playerState = {
  mediaUrl: null as string | null,
  playbackSpeed: 1,
  prevVolume: 1,
  isScrubbing: false,
  pendingScrubRatio: null as number | null,
  overlayVisible: true,
  hideTimer: null as number | null,
  skipTimer: null as number | null,
  doubleTapTimer: null as number | null,
  doubleTapAccum: 0,
  doubleTapSide: null as 'left' | 'right' | null,
  lastTapAt: 0,
  lastTapZone: null as 'left' | 'right' | null,
  singleTapDelayTimer: null as number | null,
  speedOpen: false,
  qualityOpen: false,
  shortcutsOpen: false,
  lastHeartbeatAt: 0,
  accumulatedSeconds: 0,
  qualityMode: savedVideoQuality as VideoQualityPreference,
  activeQuality: '1080p' as VideoQualityTier,
  stallCount: 0,
  lastStallAt: 0,
  bufferingCheckTimer: null as number | null,
  qualityToastTimer: null as number | null,
  lastQualitySwitchAt: 0,
  ticketInfo: null as VideoPlaybackTicket | null,
  fallbackStreamUrl: null as string | null,
  streamOffset: 0,
  knownDuration: 0,
  isLiveTranscode: false,
  liveFallbackTriggered: false,
  liveStartupTimer: null as number | null,
  streamSwitchSeq: 0,
  lastRenderedCurSec: -1,
  lastRenderedDurSec: -1,
  lastPlayedPct: -1,
  lastBufPct: -1,
};

function getActualCurrentTime(): number {
  const local = Number.isFinite(els.videoEl.currentTime) ? els.videoEl.currentTime : 0;
  return Math.max(0, playerState.streamOffset + local);
}

function getActualDuration(): number {
  if (playerState.isLiveTranscode && playerState.knownDuration > 0) {
    return playerState.knownDuration;
  }
  const nativeDur = Number.isFinite(els.videoEl.duration) ? els.videoEl.duration : 0;
  const combined = playerState.streamOffset + nativeDur;
  return Math.max(playerState.knownDuration || 0, combined || 0);
}

function getBufferedAheadSeconds(): number {
  const local = Number.isFinite(els.videoEl.currentTime) ? els.videoEl.currentTime : 0;
  for (let i = 0; i < els.videoEl.buffered.length; i += 1) {
    const start = els.videoEl.buffered.start(i);
    const end = els.videoEl.buffered.end(i);
    if (local >= start - 0.5 && local <= end) {
      return Math.max(0, Math.round(end - local));
    }
  }
  return 0;
}

function buildLessonStreamTarget(tier: VideoQualityTier, startSec: number): { url: string; isLive: boolean } {
  const ticket = playerState.ticketInfo;
  if (ticket) {
    // Direct Supabase Storage CDN is ALWAYS used for Auto, 1080p, or fallback:
    // zero 2-core server CPU bottleneck, hardware decode, fast chunk buffering, smooth 1x-2x playback.
    const useDirectCdn =
      playerState.qualityMode === 'auto' ||
      tier === '1080p' ||
      playerState.liveFallbackTriggered ||
      !ticket.liveUrlBase;
    if (useDirectCdn) {
      if (playerState.liveFallbackTriggered) {
        return { url: ticket.signedUrl || ticket.streamUrl || ticket.fallbackStreamUrl, isLive: false };
      }
      return { url: ticket.signedUrl || ticket.streamUrl || ticket.fallbackStreamUrl, isLive: false };
    }
    const safeStart = Math.max(0, Math.floor(startSec));
    const sep = ticket.liveUrlBase.includes('?') ? '&' : '?';
    return {
      url: `${ticket.liveUrlBase}${sep}q=${encodeURIComponent(tier)}&t=${safeStart}`,
      isLive: true,
    };
  }
  return { url: playerState.fallbackStreamUrl || '', isLive: false };
}

function loadLessonStreamAt(startSec: number, autoPlay: boolean) {
  const target = buildLessonStreamTarget(playerState.activeQuality, startSec);
  if (!target.url) return;

  const lessonId = state.activeLessonContext?.lesson.id;
  const seq = ++playerState.streamSwitchSeq;
  const safeStart = Math.max(0, Math.floor(startSec));

  playerState.isLiveTranscode = target.isLive;
  playerState.streamOffset = target.isLive ? safeStart : 0;
  playerState.mediaUrl = target.url;
  playerState.lastRenderedCurSec = -1;
  playerState.lastRenderedDurSec = -1;
  playerState.lastPlayedPct = -1;
  playerState.lastBufPct = -1;
  if (playerState.bufferingCheckTimer) {
    window.clearTimeout(playerState.bufferingCheckTimer);
    playerState.bufferingCheckTimer = null;
  }
  if (playerState.liveStartupTimer) {
    window.clearTimeout(playerState.liveStartupTimer);
    playerState.liveStartupTimer = null;
  }

  els.playerErrorOverlay.classList.add('hidden');
  applyQualityPreloadStrategy(playerState.activeQuality);
  setBuffering(
    true,
    target.isLive
      ? `جاري تشغيل وضع توفير البيانات (${playerState.activeQuality})...`
      : 'جاري تحميل جزء مسبق للتشغيل السريع...',
  );

  // If a manually selected server transcode takes >6s to start, recover cleanly to direct CDN
  if (target.isLive && playerState.ticketInfo) {
    playerState.liveStartupTimer = window.setTimeout(() => {
      playerState.liveStartupTimer = null;
      if (seq !== playerState.streamSwitchSeq || state.activeLessonContext?.lesson.id !== lessonId) return;
      if (els.videoEl.readyState < 2 && playerState.isLiveTranscode) {
        playerState.liveFallbackTriggered = true;
        playerState.activeQuality = '1080p';
        loadLessonStreamAt(safeStart, autoPlay);
        showQualityNotice('تم التحويل للبث المباشر السريع لأن تحويل الخادم كان بطيئاً');
      }
    }, 6000);
  }

  els.videoEl.pause();
  els.videoEl.src = target.url;
  els.videoEl.playbackRate = playerState.playbackSpeed;
  els.videoEl.load();

  const onReady = () => {
    if (seq !== playerState.streamSwitchSeq || state.activeLessonContext?.lesson.id !== lessonId) return;
    if (playerState.liveStartupTimer) {
      window.clearTimeout(playerState.liveStartupTimer);
      playerState.liveStartupTimer = null;
    }
    if (!target.isLive) {
      if (Number.isFinite(els.videoEl.duration) && els.videoEl.duration > 0) {
        playerState.knownDuration = Math.max(playerState.knownDuration, els.videoEl.duration);
      }
      if (safeStart > 0.5 && (!Number.isFinite(els.videoEl.duration) || safeStart < els.videoEl.duration)) {
        try {
          els.videoEl.currentTime = safeStart;
        } catch {}
      }
    }
    els.videoEl.playbackRate = playerState.playbackSpeed;
    renderQualityMenuUI();
    syncProgressUI();
    if (autoPlay) {
      els.videoEl.play().catch(() => {});
    }
    setBuffering(false);
    syncPlayPauseUI();
  };

  els.videoEl.addEventListener('loadedmetadata', onReady, { once: true });
}

function getInitialAutoQuality(): VideoQualityTier {
  // Always keep Auto on direct high-speed original streaming (zero server CPU bottleneck)
  return '1080p';
}

function getAvailableQualityTiers(): VideoQualityTier[] {
  // Always show all qualities (1080p / 720p / 480p / 360p)
  return QUALITY_TIERS;
}

function showQualityNotice(text: string) {
  if (playerState.qualityToastTimer) window.clearTimeout(playerState.qualityToastTimer);
  els.playerQualityToast.textContent = text;
  els.playerQualityToast.classList.remove('hidden');
  playerState.qualityToastTimer = window.setTimeout(() => {
    els.playerQualityToast.classList.add('hidden');
  }, 2800);
}

function applyQualityPreloadStrategy(_tier: VideoQualityTier) {
  // Always buffer ahead aggressively so 1.25x / 1.5x / 2x playback stays smooth
  els.videoEl.preload = 'auto';
}

function renderQualityMenuUI() {
  const available = getAvailableQualityTiers();
  if (playerState.qualityMode === 'auto') {
    els.ctrlQualityLabel.textContent = `تلقائي · ${playerState.activeQuality}`;
  } else {
    els.ctrlQualityLabel.textContent = playerState.qualityMode;
  }

  els.qualityPopover.innerHTML = '';

  const autoBtn = document.createElement('button');
  autoBtn.type = 'button';
  autoBtn.className = `speed-option${playerState.qualityMode === 'auto' ? ' active' : ''}`;
  autoBtn.innerHTML = `<span>تلقائي</span><span class="font-mono-tabular" dir="ltr" style="font-size:0.6875rem; color:var(--accent-light);">${playerState.activeQuality}</span>`;
  autoBtn.addEventListener('click', () => setVideoQualityPreference('auto'));
  els.qualityPopover.appendChild(autoBtn);

  available.forEach((tier) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `speed-option${playerState.qualityMode === tier ? ' active' : ''}`;
    btn.innerHTML = `<span class="font-mono-tabular" dir="ltr">${tier}</span><span style="font-size:0.6875rem; color:#94a3b8;">${QUALITY_LABELS[tier]}</span>`;
    btn.addEventListener('click', () => setVideoQualityPreference(tier));
    els.qualityPopover.appendChild(btn);
  });
}

function setVideoQualityPreference(pref: VideoQualityPreference) {
  const prevQuality = playerState.activeQuality;
  const prevIsLive = playerState.isLiveTranscode;
  playerState.qualityMode = pref;
  playerState.liveFallbackTriggered = false;
  try {
    localStorage.setItem('ofoq_video_quality_v2', pref);
    localStorage.removeItem('ofoq_video_quality');
  } catch {}
  if (pref === 'auto') {
    playerState.activeQuality = getInitialAutoQuality();
    playerState.stallCount = 0;
    showQualityNotice('بث مباشر سريع بدون تحويل خادم (تلقائي)');
  } else if (pref === '1080p') {
    playerState.activeQuality = '1080p';
    playerState.stallCount = 0;
    showQualityNotice('تم تثبيت الجودة الأصلية المباشرة (الأسرع)');
  } else {
    playerState.activeQuality = pref;
    playerState.stallCount = 0;
    showQualityNotice(`وضع توفير البيانات (${pref}) — لأسرع تشغيل بدون تقطيع اختر تلقائي`);
  }
  if (playerState.bufferingCheckTimer) {
    window.clearTimeout(playerState.bufferingCheckTimer);
    playerState.bufferingCheckTimer = null;
  }
  const nextIsLive = Boolean(playerState.ticketInfo && pref !== 'auto' && pref !== '1080p');
  if (playerState.mediaUrl && (prevQuality !== playerState.activeQuality || prevIsLive !== nextIsLive)) {
    const curTime = getActualCurrentTime();
    const wasPlaying = !els.videoEl.paused && !els.videoEl.ended;
    loadLessonStreamAt(curTime, wasPlaying);
  } else {
    applyQualityPreloadStrategy(playerState.activeQuality);
  }
  playerState.qualityOpen = false;
  els.qualityPopover.classList.add('hidden');
  els.ctrlQualityBtn.setAttribute('aria-expanded', 'false');
  renderQualityMenuUI();
  revealPlayerControls();
}

function handlePlaybackStallDetected() {
  // Never downgrade direct CDN streaming to slow 2-core server ffmpeg transcoding.
  // Keep buffer intact and only recover if a manually selected live transcode stalls repeatedly.
  if (!playerState.isLiveTranscode || els.videoEl.paused || playerState.isScrubbing) return;
  const now = Date.now();
  if (now - playerState.lastStallAt < 25000) {
    playerState.stallCount += 1;
  } else {
    playerState.stallCount = 1;
  }
  playerState.lastStallAt = now;

  if (playerState.stallCount >= 2 && playerState.ticketInfo && !playerState.liveFallbackTriggered) {
    const curTime = getActualCurrentTime();
    const wasPlaying = !els.videoEl.paused && !els.videoEl.ended;
    playerState.liveFallbackTriggered = true;
    playerState.activeQuality = '1080p';
    loadLessonStreamAt(curTime, wasPlaying);
    renderQualityMenuUI();
    showQualityNotice('تم التحويل للبث المباشر السريع لمنع التقطيع');
  }
}

PLAYBACK_SPEEDS.forEach((speed) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'speed-option';
  btn.dataset.speed = String(speed);
  const desc = speed === 1 ? 'عادي' : speed < 1 ? 'بطيء' : 'سريع';
  btn.innerHTML = `<span class="font-mono-tabular" dir="ltr">${speed}x</span><span style="font-size:0.6875rem; color:#94a3b8;">${desc}</span>`;
  btn.addEventListener('click', () => setPlaybackSpeed(speed));
  els.speedPopover.appendChild(btn);
});

function updateSpeedMenuUI() {
  els.ctrlSpeedLabel.textContent = `${playerState.playbackSpeed}x`;
  els.speedPopover.querySelectorAll('.speed-option').forEach((btn) => {
    btn.classList.toggle('active', Number((btn as HTMLElement).dataset.speed) === playerState.playbackSpeed);
  });
}

function setPlaybackSpeed(speed: number) {
  playerState.playbackSpeed = speed;
  els.videoEl.playbackRate = speed;
  // Switch back to direct CDN stream when speeding up in Auto mode to prevent live-encode stalling
  if (speed >= 1.5 && playerState.qualityMode === 'auto' && playerState.isLiveTranscode && playerState.ticketInfo) {
    const curTime = getActualCurrentTime();
    const wasPlaying = !els.videoEl.paused && !els.videoEl.ended;
    playerState.activeQuality = '1080p';
    loadLessonStreamAt(curTime, wasPlaying);
    renderQualityMenuUI();
    showQualityNotice(`تم التحويل للبث المباشر السريع لدعم سرعة ${speed}x بدون تقطيع`);
  }
  playerState.speedOpen = false;
  els.speedPopover.classList.add('hidden');
  els.ctrlSpeedBtn.setAttribute('aria-expanded', 'false');
  updateSpeedMenuUI();
  revealPlayerControls();
}

function updateOverlayVisibilityUI() {
  const paused = els.videoEl.paused || els.videoEl.ended;
  const hasErr = !els.playerErrorOverlay.classList.contains('hidden');
  const isBuf = !els.playerBuffering.classList.contains('hidden');
  const showOverlay = paused || playerState.overlayVisible || playerState.speedOpen || playerState.qualityOpen || playerState.shortcutsOpen || playerState.isScrubbing;

  els.playerControls.classList.toggle('controls-hidden', !showOverlay);
  els.playerOverlayTop.classList.toggle('controls-hidden', !showOverlay);
  els.playerStageScrim.classList.toggle('controls-hidden', !showOverlay);

  const showCenterBtn = showOverlay && !hasErr && !isBuf && Boolean(playerState.mediaUrl);
  els.playerCenterPlay.classList.toggle('hidden', !showCenterBtn);
  els.centerIconPlay.classList.toggle('hidden', !paused);
  els.centerIconPause.classList.toggle('hidden', paused);
}

function hidePlayerOverlay() {
  if (els.videoEl.paused || els.videoEl.ended || playerState.speedOpen || playerState.qualityOpen || playerState.shortcutsOpen || playerState.isScrubbing) return;
  if (playerState.hideTimer) {
    window.clearTimeout(playerState.hideTimer);
    playerState.hideTimer = null;
  }
  playerState.overlayVisible = false;
  updateOverlayVisibilityUI();
}

function schedulePlayerHide() {
  if (playerState.hideTimer) window.clearTimeout(playerState.hideTimer);
  if (els.videoEl.paused || els.videoEl.ended || playerState.speedOpen || playerState.qualityOpen || playerState.shortcutsOpen || playerState.isScrubbing) return;
  playerState.hideTimer = window.setTimeout(() => {
    hidePlayerOverlay();
  }, 2800);
}

function revealPlayerControls() {
  playerState.overlayVisible = true;
  updateOverlayVisibilityUI();
  schedulePlayerHide();
}

function setBuffering(active: boolean, label = 'جاري التحميل...') {
  els.playerBufferingText.textContent = label;
  els.playerBuffering.classList.toggle('hidden', !active);
  updateOverlayVisibilityUI();
}

function syncPlayPauseUI() {
  const paused = els.videoEl.paused || els.videoEl.ended;
  els.iconPlay.classList.toggle('hidden', !paused);
  els.iconPause.classList.toggle('hidden', paused);
  if (paused) {
    playerState.overlayVisible = true;
    updateOverlayVisibilityUI();
  } else {
    updateOverlayVisibilityUI();
    schedulePlayerHide();
  }
}

function syncVolumeUI() {
  const muted = els.videoEl.muted || els.videoEl.volume === 0;
  els.iconVolOn.classList.toggle('hidden', muted);
  els.iconVolOff.classList.toggle('hidden', !muted);
  els.ctrlVolumeRange.value = String(muted ? 0 : els.videoEl.volume);
}

function syncProgressUI() {
  const dur = getActualDuration();
  const cur = getActualCurrentTime();
  const curSec = Math.floor(cur);
  const durSec = Math.floor(dur);
  const pct = dur > 0 ? Math.min(100, Math.round((cur / dur) * 1000) / 10) : 0;

  if (pct !== playerState.lastPlayedPct) {
    playerState.lastPlayedPct = pct;
    els.scrubberPlayed.style.width = `${pct}%`;
    els.scrubberThumb.style.left = `${pct}%`;
  }
  if (curSec !== playerState.lastRenderedCurSec) {
    playerState.lastRenderedCurSec = curSec;
    els.ctrlCurrentTime.textContent = formatDuration(curSec);
  }
  if (durSec !== playerState.lastRenderedDurSec) {
    playerState.lastRenderedDurSec = durSec;
    els.ctrlDuration.textContent = formatDuration(durSec);
  }
  let bufPct = 0;
  if (els.videoEl.buffered.length > 0 && dur > 0) {
    const bufEnd = playerState.streamOffset + els.videoEl.buffered.end(els.videoEl.buffered.length - 1);
    bufPct = Math.min(100, Math.round((bufEnd / dur) * 1000) / 10);
  }
  if (bufPct !== playerState.lastBufPct) {
    playerState.lastBufPct = bufPct;
    els.scrubberBuffered.style.width = `${bufPct}%`;
  }
}

async function flushStudyHeartbeat(completed = false) {
  const ctx = state.activeLessonContext;
  if (!ctx) return;
  const secs = Math.floor(playerState.accumulatedSeconds);
  if (secs <= 0 && !completed) return;
  playerState.accumulatedSeconds = 0;
  try {
    await recordStudyHeartbeat(ctx.course.id, ctx.lesson.id, secs, getActualCurrentTime(), completed);
  } catch {}
}

async function togglePlay() {
  if (!playerState.mediaUrl) return;
  revealPlayerControls();
  if (els.videoEl.paused || els.videoEl.ended) {
    await els.videoEl.play().catch(() => {});
  } else {
    els.videoEl.pause();
  }
}

function isTimeBufferedLocally(targetAbsSec: number): boolean {
  const local = targetAbsSec - playerState.streamOffset;
  if (local < 0) return false;
  for (let i = 0; i < els.videoEl.buffered.length; i += 1) {
    if (local >= els.videoEl.buffered.start(i) && local <= els.videoEl.buffered.end(i)) {
      return true;
    }
  }
  return false;
}

function seekAbsolute(targetAbsSec: number) {
  const dur = getActualDuration();
  const clamped = Math.max(0, dur > 0 ? Math.min(dur, targetAbsSec) : targetAbsSec);
  if (!playerState.isLiveTranscode || isTimeBufferedLocally(clamped)) {
    const local = Math.max(0, clamped - playerState.streamOffset);
    try {
      els.videoEl.currentTime = local;
    } catch {}
    syncProgressUI();
  } else {
    const wasPlaying = !els.videoEl.paused && !els.videoEl.ended;
    loadLessonStreamAt(clamped, wasPlaying);
  }
}

function seekBy(delta: number, sideFeedback: 'left' | 'right' | null = null) {
  if (!playerState.mediaUrl) return;
  seekAbsolute(getActualCurrentTime() + delta);

  if (sideFeedback) {
    if (playerState.doubleTapTimer) window.clearTimeout(playerState.doubleTapTimer);
    if (playerState.doubleTapSide === sideFeedback) {
      playerState.doubleTapAccum += delta;
    } else {
      playerState.doubleTapSide = sideFeedback;
      playerState.doubleTapAccum = delta;
    }
    const labelText = playerState.doubleTapAccum >= 0 ? `+${playerState.doubleTapAccum} ث` : `${playerState.doubleTapAccum} ث`;
    els.playerDoubletapRight.classList.toggle('hidden', sideFeedback !== 'right');
    els.playerDoubletapLeft.classList.toggle('hidden', sideFeedback !== 'left');
    if (sideFeedback === 'right') els.playerDoubletapRightLabel.textContent = labelText;
    else els.playerDoubletapLeftLabel.textContent = labelText;
    playerState.doubleTapTimer = window.setTimeout(() => {
      els.playerDoubletapRight.classList.add('hidden');
      els.playerDoubletapLeft.classList.add('hidden');
      playerState.doubleTapAccum = 0;
      playerState.doubleTapSide = null;
    }, 700);
    return;
  }

  revealPlayerControls();
  if (playerState.skipTimer) window.clearTimeout(playerState.skipTimer);
  els.playerSkipLabel.textContent = delta >= 0 ? `+${delta} ث` : `${delta} ث`;
  els.playerSkipBadge.classList.remove('hidden');
  playerState.skipTimer = window.setTimeout(() => els.playerSkipBadge.classList.add('hidden'), 650);
}

function seekToRatio(ratio: number, previewOnly = false) {
  if (!playerState.mediaUrl) return;
  const dur = getActualDuration();
  if (dur <= 0) return;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const target = clampedRatio * dur;
  if (previewOnly && playerState.isLiveTranscode && !isTimeBufferedLocally(target)) {
    playerState.pendingScrubRatio = clampedRatio;
    const pct = clampedRatio * 100;
    els.scrubberPlayed.style.width = `${pct}%`;
    els.scrubberThumb.style.left = `${pct}%`;
    els.ctrlCurrentTime.textContent = formatDuration(target);
    return;
  }
  playerState.pendingScrubRatio = null;
  seekAbsolute(target);
}

function toggleMute() {
  if (els.videoEl.muted || els.videoEl.volume === 0) {
    els.videoEl.muted = false;
    els.videoEl.volume = playerState.prevVolume > 0.05 ? playerState.prevVolume : 0.8;
  } else {
    playerState.prevVolume = els.videoEl.volume;
    els.videoEl.muted = true;
  }
  syncVolumeUI();
}

async function toggleFullscreen() {
  if (document.fullscreenElement === els.playerShell) await document.exitFullscreen().catch(() => {});
  else await els.playerShell.requestFullscreen?.().catch(() => {});
}

// Single tap shows/hides the centered Play/Pause screen & controls; Double-tap right = +10s, left = -10s
els.playerTapLayer.addEventListener('click', (e) => {
  if (!playerState.mediaUrl) return;
  if (playerState.speedOpen || playerState.qualityOpen) {
    playerState.speedOpen = false;
    playerState.qualityOpen = false;
    els.speedPopover.classList.add('hidden');
    els.qualityPopover.classList.add('hidden');
    els.ctrlSpeedBtn.setAttribute('aria-expanded', 'false');
    els.ctrlQualityBtn.setAttribute('aria-expanded', 'false');
  }
  const rect = els.playerTapLayer.getBoundingClientRect();
  const isRightSide = e.clientX >= rect.left + rect.width / 2;
  const zone: 'left' | 'right' = isRightSide ? 'right' : 'left';
  const now = Date.now();

  if (now - playerState.lastTapAt <= 270 && playerState.lastTapZone === zone) {
    if (playerState.singleTapDelayTimer) {
      window.clearTimeout(playerState.singleTapDelayTimer);
      playerState.singleTapDelayTimer = null;
    }
    playerState.lastTapAt = now;
    seekBy(zone === 'right' ? 10 : -10, zone);
    return;
  }

  playerState.lastTapAt = now;
  playerState.lastTapZone = zone;
  if (playerState.singleTapDelayTimer) window.clearTimeout(playerState.singleTapDelayTimer);
  playerState.singleTapDelayTimer = window.setTimeout(() => {
    playerState.singleTapDelayTimer = null;
    if (els.videoEl.paused || els.videoEl.ended) {
      revealPlayerControls();
    } else if (playerState.overlayVisible) {
      hidePlayerOverlay();
    } else {
      revealPlayerControls();
    }
  }, 240);
});

els.videoEl.addEventListener('loadedmetadata', () => {
  els.videoEl.playbackRate = playerState.playbackSpeed;
  if (!playerState.isLiveTranscode && Number.isFinite(els.videoEl.duration) && els.videoEl.duration > 0) {
    playerState.knownDuration = Math.max(playerState.knownDuration, els.videoEl.duration);
  }
  renderQualityMenuUI();
  setBuffering(false);
  syncProgressUI();
  syncPlayPauseUI();
});
els.videoEl.addEventListener('progress', () => {
  syncProgressUI();
});
els.videoEl.addEventListener('waiting', () => {
  if (!els.videoEl.paused && !playerState.isScrubbing) {
    const ahead = getBufferedAheadSeconds();
    setBuffering(
      true,
      ahead > 0 ? `جاري تحميل جزء مسبق... (محمّل ${ahead} ث)` : 'جاري تحميل جزء مسبق من الفيديو...',
    );
    handlePlaybackStallDetected();
  }
});
els.videoEl.addEventListener('canplay', () => {
  if (playerState.liveStartupTimer) {
    window.clearTimeout(playerState.liveStartupTimer);
    playerState.liveStartupTimer = null;
  }
  if (playerState.bufferingCheckTimer) {
    window.clearTimeout(playerState.bufferingCheckTimer);
    playerState.bufferingCheckTimer = null;
  }
  setBuffering(false);
});
els.videoEl.addEventListener('playing', () => {
  if (playerState.liveStartupTimer) {
    window.clearTimeout(playerState.liveStartupTimer);
    playerState.liveStartupTimer = null;
  }
  if (playerState.bufferingCheckTimer) {
    window.clearTimeout(playerState.bufferingCheckTimer);
    playerState.bufferingCheckTimer = null;
  }
  playerState.lastHeartbeatAt = Date.now();
  setBuffering(false);
  syncPlayPauseUI();
});
els.videoEl.addEventListener('pause', () => {
  if (playerState.bufferingCheckTimer) {
    window.clearTimeout(playerState.bufferingCheckTimer);
    playerState.bufferingCheckTimer = null;
  }
  if (playerState.lastHeartbeatAt > 0) {
    playerState.accumulatedSeconds += Math.min(30, (Date.now() - playerState.lastHeartbeatAt) / 1000);
    playerState.lastHeartbeatAt = 0;
  }
  flushStudyHeartbeat(false);
  syncPlayPauseUI();
});
els.videoEl.addEventListener('ended', () => {
  if (playerState.lastHeartbeatAt > 0) {
    playerState.accumulatedSeconds += Math.min(30, (Date.now() - playerState.lastHeartbeatAt) / 1000);
    playerState.lastHeartbeatAt = 0;
  }
  flushStudyHeartbeat(true);
  syncPlayPauseUI();
});
els.videoEl.addEventListener('timeupdate', () => {
  syncProgressUI();
  if (!els.videoEl.paused && playerState.lastHeartbeatAt > 0) {
    const now = Date.now();
    const diff = (now - playerState.lastHeartbeatAt) / 1000;
    if (diff >= 15) {
      playerState.accumulatedSeconds += diff;
      playerState.lastHeartbeatAt = now;
      flushStudyHeartbeat(false);
    }
  }
});
els.videoEl.addEventListener('error', () => {
  if (!playerState.mediaUrl) return;
  if (playerState.ticketInfo && !playerState.liveFallbackTriggered) {
    const directFallback = playerState.isLiveTranscode
      ? playerState.ticketInfo.signedUrl || playerState.ticketInfo.streamUrl || playerState.ticketInfo.fallbackStreamUrl
      : playerState.ticketInfo.streamUrl || playerState.ticketInfo.fallbackStreamUrl;
    if (directFallback && playerState.mediaUrl !== directFallback) {
      playerState.liveFallbackTriggered = true;
      playerState.activeQuality = '1080p';
      const saved = getActualCurrentTime();
      const wasPlaying = !els.videoEl.paused && !els.videoEl.ended;
      loadLessonStreamAt(saved, wasPlaying);
      renderQualityMenuUI();
      showQualityNotice('تم التحويل للبث المباشر لضمان استقرار التشغيل');
      return;
    }
  }
  setBuffering(false);
  els.playerErrorText.textContent = 'تعذر تشغيل فيديو الدرس. تأكد من اتصالك بالإنترنت وصلاحية الوصول.';
  els.playerErrorOverlay.classList.remove('hidden');
  syncPlayPauseUI();
});

els.playerCenterPlay.addEventListener('click', (e) => {
  e.stopPropagation();
  togglePlay();
});
els.ctrlPlayBtn.addEventListener('click', togglePlay);
els.ctrlRewBtn.addEventListener('click', () => seekBy(-10));
els.ctrlFwdBtn.addEventListener('click', () => seekBy(10));
els.ctrlMuteBtn.addEventListener('click', toggleMute);
els.ctrlFsBtn.addEventListener('click', toggleFullscreen);
els.ctrlVolumeRange.addEventListener('input', (e) => {
  const val = parseFloat((e.target as HTMLInputElement).value);
  els.videoEl.volume = val;
  els.videoEl.muted = val === 0;
  if (val > 0) playerState.prevVolume = val;
  syncVolumeUI();
});
els.ctrlQualityBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  playerState.qualityOpen = !playerState.qualityOpen;
  if (playerState.qualityOpen) {
    playerState.speedOpen = false;
    els.speedPopover.classList.add('hidden');
    els.ctrlSpeedBtn.setAttribute('aria-expanded', 'false');
    renderQualityMenuUI();
  }
  els.qualityPopover.classList.toggle('hidden', !playerState.qualityOpen);
  els.ctrlQualityBtn.setAttribute('aria-expanded', String(playerState.qualityOpen));
  revealPlayerControls();
});
els.ctrlSpeedBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  playerState.speedOpen = !playerState.speedOpen;
  if (playerState.speedOpen) {
    playerState.qualityOpen = false;
    els.qualityPopover.classList.add('hidden');
    els.ctrlQualityBtn.setAttribute('aria-expanded', 'false');
  }
  els.speedPopover.classList.toggle('hidden', !playerState.speedOpen);
  els.ctrlSpeedBtn.setAttribute('aria-expanded', String(playerState.speedOpen));
  revealPlayerControls();
});
els.playerShortcutsBtn.addEventListener('click', () => {
  playerState.shortcutsOpen = !playerState.shortcutsOpen;
  els.playerShortcutsOverlay.classList.toggle('hidden', !playerState.shortcutsOpen);
  updateOverlayVisibilityUI();
});
els.playerShortcutsClose.addEventListener('click', () => {
  playerState.shortcutsOpen = false;
  els.playerShortcutsOverlay.classList.add('hidden');
  updateOverlayVisibilityUI();
});

els.scrubber.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  playerState.isScrubbing = true;
  const rect = els.scrubber.getBoundingClientRect();
  if (rect.width > 0) seekToRatio((e.clientX - rect.left) / rect.width, true);
});
window.addEventListener('pointermove', (e) => {
  if (!playerState.isScrubbing) return;
  const rect = els.scrubber.getBoundingClientRect();
  if (rect.width > 0) seekToRatio((e.clientX - rect.left) / rect.width, true);
});
window.addEventListener('pointerup', () => {
  if (playerState.isScrubbing && playerState.pendingScrubRatio !== null) {
    const finalRatio = playerState.pendingScrubRatio;
    playerState.pendingScrubRatio = null;
    playerState.isScrubbing = false;
    seekToRatio(finalRatio, false);
    return;
  }
  playerState.isScrubbing = false;
});
els.playerShell.addEventListener('mousemove', revealPlayerControls);

function renderLessonTheaterUI() {
  const ctx = state.activeLessonContext;
  if (!ctx) return;
  const { course, lesson, lessons } = ctx;
  const canEdit = canManageLessonsInCourse(course);
  const visibleLessons = canEdit ? lessons : lessons.filter((l) => l.status === 'published');
  const currentIdx = visibleLessons.findIndex((l) => l.id === lesson.id);

  els.theaterEditBtn.classList.toggle('hidden', !canEdit);
  els.theaterDeleteBtn.classList.toggle('hidden', !canEdit);
  els.theaterBackLabel.textContent = 'العودة إلى الدورة';
  els.theaterLessonContext.classList.remove('hidden');
  els.theaterCourseMeta.textContent = `الدورة: ${course.title} · ${course.teacher?.name || ''}`;
  els.theaterCurrentLessonHeading.textContent = `${lesson.lesson_order}. ${lesson.title}`;
  els.playerOverlayTitle.textContent = `${course.title} — ${lesson.title}`;
  els.theaterPrevLessonBtn.disabled = currentIdx <= 0;
  els.theaterNextLessonBtn.disabled = currentIdx < 0 || currentIdx >= visibleLessons.length - 1;
  els.theaterTitle.textContent = lesson.title;
  els.theaterDesc.textContent = lesson.description || 'لا يوجد وصف إضافي لهذا الدرس.';
  els.theaterMeta.innerHTML = `<span style="color:var(--accent); font-weight:700;">الدرس ${lesson.lesson_order}</span> · <span>${escapeHtml(course.teacher?.name || '')}</span> · <span class="font-mono-tabular">${formatDuration(lesson.duration)}</span>`;

  els.queueTitle.textContent = 'قائمة دروس الدورة';
  els.queueCount.textContent = `${visibleLessons.length} دروس`;
  const card = document.createElement('div');
  card.className = 'lesson-queue-card';
  visibleLessons.forEach((item) => {
    const isCurrent = item.id === lesson.id;
    const canWatchItem = canWatchLesson(course, item);
    const isFreeItem = item.status === 'published' && Boolean(item.is_free);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lesson-queue-item${isCurrent ? ' active' : ''}`;
    btn.innerHTML = `
      <div style="display:flex; align-items:center; gap:0.625rem; min-width:0; flex:1;">
        <span class="lesson-play-icon ${!canWatchItem ? 'locked' : isFreeItem ? 'free' : ''}" style="width:1.85rem; height:1.85rem; ${isCurrent ? 'background:var(--accent); color:#ffffff;' : ''}">
          ${
            !canWatchItem
              ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`
              : `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="transform:translateX(1px);"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>`
          }
        </span>
        <span style="font-size:0.8125rem; font-weight:${isCurrent ? '700' : '600'}; color:${isCurrent ? 'var(--accent)' : 'var(--text-primary)'}; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${item.lesson_order}. ${escapeHtml(item.title)}</span>
      </div>
      <span dir="ltr" class="font-mono-tabular" style="font-size:0.6875rem; color:var(--text-muted);">${isFreeItem && !canAccessCourseContent(course) ? 'مجاني' : formatDuration(item.duration)}</span>
    `;
    btn.addEventListener('click', () => {
      if (isCurrent) return;
      if (canWatchItem) openLessonTheater(course, item);
      else openUnlockCourseModal(course.id);
    });
    card.appendChild(btn);
  });
  els.queueList.innerHTML = '';
  els.queueList.appendChild(card);
}

let watermarkTimer: number | null = null;
let watermarkStep = 0;

function applyWatermarkPosition() {
  const wm = els.playerWatermark;
  const shellW = els.playerShell.clientWidth || 640;
  const shellH = els.playerShell.clientHeight || 360;
  const wmW = wm.offsetWidth || 180;
  const wmH = wm.offsetHeight || 24;
  const padX = 16;
  const topY = 52;
  const botY = Math.max(topY, shellH - wmH - 72);
  const rightX = Math.max(padX, shellW - wmW - padX);
  const positions = [
    { x: rightX, y: topY },
    { x: padX, y: botY },
    { x: padX, y: topY },
    { x: rightX, y: botY },
  ];
  const p = positions[watermarkStep % positions.length];
  wm.style.transform = `translate3d(${Math.round(p.x)}px, ${Math.round(p.y)}px, 0)`;
}

function startPlayerWatermark() {
  stopPlayerWatermark();
  if (!state.profile) return;
  const name = state.profile.full_name || '';
  const email = state.profile.email || '';
  els.playerWatermark.textContent = name && email ? `${name} · ${email}` : name || email;
  watermarkStep = Math.floor(Math.random() * 4);
  els.playerWatermark.classList.remove('hidden');
  requestAnimationFrame(() => applyWatermarkPosition());
  watermarkTimer = window.setInterval(() => {
    watermarkStep = (watermarkStep + 1) % 4;
    applyWatermarkPosition();
  }, 14000);
}

window.addEventListener('resize', () => {
  if (!els.playerWatermark.classList.contains('hidden')) {
    applyWatermarkPosition();
  }
});

function stopPlayerWatermark() {
  if (watermarkTimer) {
    window.clearInterval(watermarkTimer);
    watermarkTimer = null;
  }
  els.playerWatermark.classList.add('hidden');
  els.playerWatermark.textContent = '';
}

els.playerShell.addEventListener('contextmenu', (e) => e.preventDefault());
els.videoEl.addEventListener('contextmenu', (e) => e.preventDefault());

async function openLessonTheater(course: CourseRecord, lesson: LessonRecord) {
  if (!canWatchLesson(course, lesson)) {
    openUnlockCourseModal(course.id);
    return;
  }
  if (state.activeReelId) {
    closeReelsFeed();
  }
  void flushStudyHeartbeat(false);
  const lessons = state.lessonsByCourse.get(course.id) || (await listLessonsForCourse(course.id));
  state.lessonsByCourse.set(course.id, lessons);
  state.activeLessonContext = { course, lesson, lessons };
  playerState.streamSwitchSeq += 1;
  playerState.ticketInfo = null;
  playerState.mediaUrl = null;
  playerState.fallbackStreamUrl = null;
  playerState.streamOffset = 0;
  playerState.knownDuration = Math.max(0, Number(lesson.duration || 0));
  playerState.isLiveTranscode = false;
  playerState.liveFallbackTriggered = false;
  playerState.pendingScrubRatio = null;
  playerState.lastHeartbeatAt = 0;
  playerState.accumulatedSeconds = 0;
  playerState.stallCount = 0;
  playerState.lastStallAt = 0;
  playerState.lastRenderedCurSec = -1;
  playerState.lastRenderedDurSec = -1;
  playerState.lastPlayedPct = -1;
  playerState.lastBufPct = -1;
  playerState.overlayVisible = true;
  playerState.qualityOpen = false;
  playerState.speedOpen = false;
  if (playerState.bufferingCheckTimer) {
    window.clearTimeout(playerState.bufferingCheckTimer);
    playerState.bufferingCheckTimer = null;
  }
  if (playerState.liveStartupTimer) {
    window.clearTimeout(playerState.liveStartupTimer);
    playerState.liveStartupTimer = null;
  }
  if (playerState.qualityMode === 'auto') {
    playerState.activeQuality = getInitialAutoQuality();
  } else {
    playerState.activeQuality = playerState.qualityMode;
  }
  applyQualityPreloadStrategy(playerState.activeQuality);

  els.videoEl.pause();
  els.videoEl.poster = course.cover_url || '';
  els.playerErrorOverlay.classList.add('hidden');
  els.playerQualityToast.classList.add('hidden');
  els.qualityPopover.classList.add('hidden');
  els.speedPopover.classList.add('hidden');
  updateSpeedMenuUI();
  renderQualityMenuUI();
  renderLessonTheaterUI();
  startPlayerWatermark();
  els.theaterModal.classList.remove('hidden');
  setBuffering(true, 'جاري تحميل جزء مسبق للتشغيل السريع...');
  syncProgressUI();
  syncVolumeUI();
  syncPlayPauseUI();

  try {
    if (!lesson.video_path) throw new Error('لا يوجد ملف فيديو مرتبط بهذا الدرس بعد.');
    let ticket: VideoPlaybackTicket | null = null;
    let fallbackUrl: string;
    try {
      ticket = await getCachedVideoTicket('course-videos', lesson.video_path, course.id, lesson.id);
      fallbackUrl = ticket.signedUrl || ticket.streamUrl || ticket.fallbackStreamUrl;
    } catch {
      fallbackUrl = await getSignedReadUrl('course-videos', lesson.video_path, course.id, lesson.id);
    }

    if (state.activeLessonContext?.lesson.id !== lesson.id) return;
    playerState.ticketInfo = ticket;
    playerState.fallbackStreamUrl = fallbackUrl;
    loadLessonStreamAt(0, false);
  } catch (err) {
    setBuffering(false);
    els.playerErrorText.textContent = err instanceof Error ? err.message : 'تعذر تحميل فيديو الدرس.';
    els.playerErrorOverlay.classList.remove('hidden');
    syncPlayPauseUI();
  }
}

function closeTheater() {
  stopPlayerWatermark();
  void flushStudyHeartbeat(false);
  playerState.streamSwitchSeq += 1;
  if (playerState.bufferingCheckTimer) {
    window.clearTimeout(playerState.bufferingCheckTimer);
    playerState.bufferingCheckTimer = null;
  }
  if (playerState.liveStartupTimer) {
    window.clearTimeout(playerState.liveStartupTimer);
    playerState.liveStartupTimer = null;
  }
  if (playerState.hideTimer) {
    window.clearTimeout(playerState.hideTimer);
    playerState.hideTimer = null;
  }
  if (playerState.singleTapDelayTimer) {
    window.clearTimeout(playerState.singleTapDelayTimer);
    playerState.singleTapDelayTimer = null;
  }
  if (document.fullscreenElement === els.playerShell) document.exitFullscreen().catch(() => {});
  els.videoEl.pause();
  els.videoEl.removeAttribute('src');
  els.videoEl.load();
  playerState.mediaUrl = null;
  playerState.ticketInfo = null;
  playerState.fallbackStreamUrl = null;
  playerState.streamOffset = 0;
  playerState.knownDuration = 0;
  playerState.isLiveTranscode = false;
  playerState.liveFallbackTriggered = false;
  playerState.pendingScrubRatio = null;
  state.activeLessonContext = null;
  els.theaterModal.classList.add('hidden');
  if (state.profile) {
    listMyStudyProgress(state.profile.id)
      .then((p) => {
        state.studyProgress = p;
      })
      .catch(() => {});
  }
}

els.theaterBackBtn.addEventListener('click', closeTheater);
els.theaterPrevLessonBtn.addEventListener('click', () => {
  const ctx = state.activeLessonContext;
  if (!ctx) return;
  const idx = ctx.lessons.findIndex((l) => l.id === ctx.lesson.id);
  if (idx > 0) openLessonTheater(ctx.course, ctx.lessons[idx - 1]);
});
els.theaterNextLessonBtn.addEventListener('click', () => {
  const ctx = state.activeLessonContext;
  if (!ctx) return;
  const idx = ctx.lessons.findIndex((l) => l.id === ctx.lesson.id);
  if (idx >= 0 && idx < ctx.lessons.length - 1) openLessonTheater(ctx.course, ctx.lessons[idx + 1]);
});
els.theaterEditBtn.addEventListener('click', () => {
  if (state.activeLessonContext) openLessonEditModal(state.activeLessonContext.course.id, state.activeLessonContext.lesson);
});
els.theaterDeleteBtn.addEventListener('click', () => {
  if (state.activeLessonContext) openDeleteModal('lesson', state.activeLessonContext.lesson);
});

// Header Primary Action & Search Filters
els.headerPrimaryBtn.addEventListener('click', () => {
  if (state.currentView === 'videos') openDevicePicker();
  else if (state.currentView === 'course-detail' && state.selectedCourseId) openLessonCreateModal(state.selectedCourseId);
  else if (isAdmin()) openCourseCreateModal();
});
els.mobileAddCourseBtn.addEventListener('click', () => {
  if (isAdmin()) openCourseCreateModal();
});
els.mobileAddBtn.addEventListener('click', openDevicePicker);

els.coursesSearchInput.addEventListener('input', (e) => {
  state.courseSearchQuery = (e.target as HTMLInputElement).value;
  renderCoursesView();
});
els.coursesCategoryFilter.addEventListener('change', (e) => {
  state.courseCategoryFilter = (e.target as HTMLSelectElement).value;
  renderCoursesView();
});
document.querySelectorAll('[data-course-sort]').forEach((b) => {
  b.addEventListener('click', () => {
    state.courseSortMode = (b.getAttribute('data-course-sort') as 'newest' | 'title') || 'newest';
    renderCoursesView();
  });
});
els.searchInput.addEventListener('input', (e) => {
  state.searchQuery = (e.target as HTMLInputElement).value;
  renderLibrary();
});
document.querySelectorAll('[data-sort]').forEach((b) => {
  b.addEventListener('click', () => {
    state.sortMode = (b.getAttribute('data-sort') as 'newest' | 'oldest' | 'title') || 'newest';
    renderLibrary();
  });
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!els.deleteModal.classList.contains('hidden')) els.deleteModal.classList.add('hidden');
    else if (!els.userFormModal.classList.contains('hidden')) els.userFormModal.classList.add('hidden');
    else if (!els.teacherFormModal.classList.contains('hidden')) els.teacherFormModal.classList.add('hidden');
    else if (!els.courseFileModal.classList.contains('hidden')) closeCourseFileModal();
    else if (!els.lessonFormModal.classList.contains('hidden')) els.lessonFormModal.classList.add('hidden');
    else if (!els.courseFormModal.classList.contains('hidden')) els.courseFormModal.classList.add('hidden');
    else if (!els.unlockCourseModal.classList.contains('hidden')) els.unlockCourseModal.classList.add('hidden');
    else if (!els.formModal.classList.contains('hidden')) els.formModal.classList.add('hidden');
    else if (state.activeReelId) closeReelsFeed();
    else if (state.activeLessonContext) closeTheater();
    return;
  }

  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

  if (state.activeLessonContext) {
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-10);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekBy(10);
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMute();
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    }
  } else if (state.activeReelId) {
    const idx = state.reelsList.findIndex((v) => v.id === state.activeReelId);
    if (e.key === 'ArrowDown' && idx >= 0 && idx < state.reelsList.length - 1) {
      e.preventDefault();
      scrollToReelIndex(idx + 1);
    } else if (e.key === 'ArrowUp' && idx > 0) {
      e.preventDefault();
      scrollToReelIndex(idx - 1);
    }
  }
});

// Drag & Drop for Reels (authorized creators)
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!state.profile || !canPublishReels() || state.currentView !== 'videos') return;
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth += 1;
  els.dragOverlay.classList.remove('hidden');
});
window.addEventListener('dragleave', () => {
  if (dragDepth > 0) dragDepth -= 1;
  if (dragDepth === 0) els.dragOverlay.classList.add('hidden');
});
window.addEventListener('dragover', (e) => {
  if (state.profile && canPublishReels() && state.currentView === 'videos') {
    e.preventDefault();
  }
});
window.addEventListener('drop', (e) => {
  dragDepth = 0;
  els.dragOverlay.classList.add('hidden');
  if (!state.profile || !canPublishReels() || state.currentView !== 'videos') return;
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) openCreateModal(file);
});

// =====================================================================
// 11. Boot & Session Entry
// =====================================================================
async function enterAuthenticatedApp() {
  const { profile, teacher } = await fetchMe();
  state.profile = profile;
  state.teacherProfile = teacher;

  els.headerUserName.textContent = profile.full_name || profile.email;
  els.headerUserRole.textContent = ROLE_LABELS[profile.role];
  els.headerUserRole.className = `role-tag ${profile.role}`;

  els.authGate.classList.add('hidden');
  els.appShell.classList.remove('hidden');

  state.currentView = getDefaultViewForRole();
  await refreshAll();
}

async function bootApp(forceRefresh = false) {
  try {
    const cfg = await loadRuntimeConfig(forceRefresh);
    if (cfg.url) ensureSupabasePreconnect(cfg.url);
    const schemaOk = Boolean(cfg.schemaReady);
    els.setupStatusPublic.textContent = cfg.publicConfigured ? 'جاهز ومربوط' : 'بانتظار الإعداد';
    els.setupStatusPublic.className = `status-tag ${cfg.publicConfigured ? 'success' : 'warn'}`;
    els.setupStatusBackend.textContent = cfg.backendReady ? 'منشورة وجاهزة' : 'غير منشورة بعد';
    els.setupStatusBackend.className = `status-tag ${cfg.backendReady ? 'success' : 'danger'}`;
    els.setupStatusSchema.textContent = schemaOk ? 'منفذة وجاهزة' : 'غير منفذة بعد';
    els.setupStatusSchema.className = `status-tag ${schemaOk ? 'success' : 'danger'}`;

    if (cfg.publicConfigured && !cfg.backendReady) {
      els.setupStatusNote.textContent =
        'تم الحفاظ على إعدادات SUPABASE_URL و SUPABASE_ANON_KEY وهي جاهزة، لكن الاتصال لا يُعتبر مكتملاً حتى يتم نشر دالة admin-api في Supabase Edge Functions.';
      els.setupStatusNote.classList.remove('hidden');
    } else if (cfg.publicConfigured && cfg.backendReady && !schemaOk) {
      const missingParts = [
        !cfg.part1Ok ? 'جزء 1' : '',
        !cfg.part2Ok ? 'جزء 2' : '',
        !cfg.part3Ok ? 'جزء 3 و جزء 4' : '',
      ].filter(Boolean);
      els.setupStatusNote.textContent =
        `دالة admin-api جاهزة، لكن ينقص تشغيل: ${missingParts.join(' ثم ') || 'أجزاء القاعدة'} داخل SQL Editor بضغط زر Run.`;
      els.setupStatusNote.classList.remove('hidden');
    } else {
      els.setupStatusNote.classList.add('hidden');
    }

    if (!cfg.configured || !cfg.publicConfigured || !cfg.backendReady || !schemaOk) {
      els.authGate.classList.remove('hidden');
      els.supabaseUnconfiguredCard.classList.remove('hidden');
      els.authCard.classList.add('hidden');
      els.appShell.classList.add('hidden');
      return;
    }

    els.supabaseUnconfiguredCard.classList.add('hidden');

    await subscribeAuthChanges(() => {});

    const session = await getCurrentSession();
    if (session) {
      try {
        await enterAuthenticatedApp();
        return;
      } catch (err) {
        await signOutUser();
        setAuthMessages(err instanceof Error ? err.message : 'انتهت جلسة الدخول.', null);
      }
    }

    els.authGate.classList.remove('hidden');
    els.authCard.classList.remove('hidden');
    els.appShell.classList.add('hidden');
  } catch (err) {
    els.authGate.classList.remove('hidden');
    els.authCard.classList.remove('hidden');
    setAuthMessages(err instanceof Error ? err.message : 'تعذر تهيئة الاتصال بالمنصة.', null);
  }
}

bootApp();
