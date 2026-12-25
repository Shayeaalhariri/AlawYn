import type { NavSection } from '../components/RoleHomeOverview';
import type { DriverRecord, UserProfile, UserRole } from '../types';

export type AssistantRole = 'passenger' | 'driver' | 'moderator' | 'super_admin';
export type AssistantRoleInput = AssistantRole | 'guest' | 'supervisor' | 'admin' | UserRole;

export interface AssistantActionChip {
  id: string;
  label: string;
  type: 'navigate' | 'copy_referral' | 'copy_text';
  targetSection?: NavSection;
  copyPayload?: string;
}

export interface AssistantKnowledgeEntry {
  id: string;
  title: string;
  summary: string;
  steps?: string[];
  keywords: string[];
  synonyms: string[];
  allowedRoles: AssistantRole[];
  relatedTabs: NavSection[];
  actions: AssistantActionChip[];
}

export interface AssistantQuickPrompt {
  id: string;
  label: string;
  query: string;
  entryId: string;
}

export interface AssistantMatchResult {
  matched: boolean;
  entry?: AssistantKnowledgeEntry;
  suggestions: AssistantKnowledgeEntry[];
}

export interface AssistantContextInfo {
  tabLabel: string;
  statusHint: string;
  quickPrompts: AssistantQuickPrompt[];
}

export const ASSISTANT_ROLE_LABELS: Record<AssistantRole, string> = {
  passenger: 'الراكب / الزائر',
  driver: 'السائق',
  moderator: 'المشرف الميداني',
  super_admin: 'مسؤول النظام الأعلى',
};

export const ASSISTANT_ROLE_SCOPE_NOTES: Record<AssistantRole, string> = {
  passenger: 'إرشادات الخريطة، الباصات القريبة، المشاوير، الدردشة، والانضمام كسائق.',
  driver: 'متابعة حالة الاشتراك، السداد عبر الكريمي، إشعار واتساب، والمشاوير اليومية.',
  moderator: 'رابط الدعوة، السائقون المرتبطون بك، التحويل لرسمي، التذكير وتأكيد التجديد.',
  super_admin: 'العرض الهرمي، ربط السائقين، مدفوعات الاشتراكات، سجل التدقيق، والسياسات.',
};

export const TAB_LABELS_AR: Record<NavSection, string> = {
  map: 'خريطة عدن التفاعلية',
  buses: 'خريطة الباصات النشطة',
  trips: 'مركز المشاوير والطلبات',
  schedules: 'المشاوير المجدولة',
  chat: 'المحادثات الفورية',
  notifications: 'مركز الإشعارات',
  complaints: 'الشكاوى والبلاغات',
  analytics: 'التحليلات والتقارير',
  overview: 'لوحة القيادة',
  drivers: 'إدارة السائقين',
  pricing: 'التسعير الرسمي',
  driver_apply: 'ملف السائق والاشتراك',
  areas: 'المناطق والحدود',
  users: 'إدارة المستخدمين',
  moderators: 'إدارة المشرفين',
  policies: 'السياسة والإعدادات',
  audit: 'سجل التدقيق',
  profile: 'حسابي والمزامنة',
};

export function normalizeAssistantRole(role?: AssistantRoleInput | null): AssistantRole {
  if (role === 'super_admin' || role === 'admin') return 'super_admin';
  if (role === 'moderator' || role === 'supervisor') return 'moderator';
  if (role === 'driver') return 'driver';
  return 'passenger';
}

export function normalizeArabicText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\p{L}\p{N}\s?=_/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const DIALECT_AND_TYPO_GROUPS: string[][] = [
  ['وين', 'فين', 'اين', 'مكان', 'موقع', 'موقعي', 'gps', 'احداثيات', 'خريطه', 'خارطه', 'مديريه', 'وجهه', 'انطلاق'],
  ['باص', 'باصات', 'سياره', 'حافله', 'ميكرو', 'دباب', 'اقرب', 'قريب', 'قريبه', 'نشط', 'نشطه', 'كود', 'لوحه'],
  ['مشوار', 'مشاوير', 'مجدول', 'مجدوله', 'رحله', 'رحلات', 'حجز', 'طلب', 'تقييم'],
  ['دردشه', 'محادثه', 'محادثات', 'شات', 'رساله', 'رسائل', 'حذف', 'احذف', 'مسح', 'امسح'],
  ['انضم', 'انضمام', 'تسجيل', 'اسجل', 'سجل', 'طلب سائق', 'تقديم', 'وثائق'],
  ['اشتراك', 'اشتراكي', 'اشترك', 'تجديد', 'اجدد', 'جدد', 'trial', 'active', 'reminder_due', 'expired', 'suspended', 'تجريبي', 'رسمي', 'منتهي', 'موقوف', 'مستحق'],
  ['كريمي', 'الكريمي', 'بنك', 'دفع', 'ادفع', 'سداد', 'تسديد', 'تحويل', 'حواله', 'سند', 'يدوي', 'رسوم', 'فلوس'],
  ['واتساب', 'واتس', 'wa', 'تواصل', 'اشعار السداد', 'تذكير', 'قبل 3 ايام', '3 ايام'],
  ['رابط الدعوه', 'دعوه', 'احاله', 'ref', 'نسخ الرابط', 'مشاركه الرابط'],
  ['ربط', 'غير مربوطين', 'مربوطين', 'addedbyuid', 'نقل', 'اضافه سائق', 'سائقين', 'هرمي', 'عرض هرمي', 'مجموعه'],
  ['تدقيق', 'سجل التدقيق', 'audit', 'audit_logs', 'مدفوعات', 'subscription_payments', 'ايصالات', 'تقارير'],
  ['تسعيره', 'تسعير', 'سعر', 'اسعار', 'defaultprice', 'هويه', 'بطاقه', 'ocr', 'صور الهويه'],
  ['شكوى', 'شكاوي', 'بلاغ', 'بلاغات', 'مشكله', 'تظلم'],
  ['اوفلاين', 'بدون انترنت', 'دون انترنت', 'مزامنه', 'حزمه الخرائط', 'حفظ'],
];

function expandQueryTokens(normalizedQuery: string): string[] {
  const baseTokens = normalizedQuery.split(' ').filter((t) => t.length >= 2);
  const expanded = new Set<string>(baseTokens);

  for (const group of DIALECT_AND_TYPO_GROUPS) {
    const normalizedGroup = group.map(normalizeArabicText);
    const hit = normalizedGroup.some(
      (term) =>
        normalizedQuery.includes(term) ||
        baseTokens.some((tok) => tok === term || (tok.length >= 3 && term.includes(tok)))
    );
    if (hit) {
      for (const term of normalizedGroup) {
        for (const piece of term.split(' ')) {
          if (piece.length >= 2) expanded.add(piece);
        }
      }
    }
  }

  return Array.from(expanded);
}

function buildBigrams(str: string): Set<string> {
  const clean = str.replace(/\s+/g, '');
  const set = new Set<string>();
  if (clean.length < 2) {
    if (clean.length === 1) set.add(clean);
    return set;
  }
  for (let i = 0; i < clean.length - 1; i++) {
    set.add(clean.slice(i, i + 2));
  }
  return set;
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const setA = buildBigrams(a);
  const setB = buildBigrams(b);
  let overlap = 0;
  for (const bg of setA) {
    if (setB.has(bg)) overlap++;
  }
  return (2 * overlap) / (setA.size + setB.size);
}

const KNOWLEDGE_BASE: AssistantKnowledgeEntry[] = [
  // =========================================================================
  // PASSENGER / GUEST TOPICS (strictly no fees, KYC, or staff panels)
  // =========================================================================
  {
    id: 'p_map_location',
    title: 'تحديد الموقع والوجهة على خريطة عدن',
    summary:
      'يمكنك تحديد نقطة انطلاقك تلقائياً عبر GPS أو باختيار المديرية والمعلم من الخريطة، ثم تحديد وجهتك وطلب مشوار مباشر.',
    steps: [
      'افتح تبويب «خريطة عدن» واضغط زر تحديد الموقع الحالي (GPS) أو اختر مديريتك من القائمة.',
      'اختر نقطة الانطلاق والمعلم الأقرب إليك، ثم حدد الوجهة المطلوبة.',
      'اضغط «طلب مشوار» أو انتقل لاختيار باص نشط قريب من منطقتك.',
    ],
    keywords: ['خريطة', 'تحديد الموقع', 'وين', 'موقع', 'وجهة', 'انطلاق', 'مديرية', 'gps', 'عدن'],
    synonyms: ['فين انا', 'كيف احدد مكاني', 'ابغى اروح', 'اختيار الوجهة', 'خارطة عدن'],
    allowedRoles: ['passenger'],
    relatedTabs: ['map'],
    actions: [{ id: 'go_map', label: 'الانتقال إلى الخريطة', type: 'navigate', targetSection: 'map' }],
  },
  {
    id: 'p_nearby_buses',
    title: 'العثور على الباصات النشطة القريبة والتواصل معها',
    summary:
      'اعرض الباصات المتاحة حالياً في عدن، وابحث برقم اللوحة أو كود السائق، وتواصل مع السائق عبر الدردشة الفورية.',
    steps: [
      'انتقل إلى «خريطة الباصات» لمشاهدة مواقع الباصات النشطة وخطوط سيرها.',
      'استخدم خانة البحث للبحث باسم المنطقة أو رقم اللوحة أو كود السائق.',
      'افتح بطاقة الباص واضغط «مراسلة السائق» أو «جدولة مشوار» للتنسيق الفوري.',
    ],
    keywords: ['باص قريب', 'باصات', 'سائق', 'كود', 'لوحة', 'نشط', 'متاح', 'حجز', 'تواصل'],
    synonyms: ['وين الباصات', 'اقرب باص', 'كيف اتواصل مع السائق', 'ابحث عن باص'],
    allowedRoles: ['passenger'],
    relatedTabs: ['buses', 'map'],
    actions: [
      { id: 'go_buses', label: 'فتح خريطة الباصات', type: 'navigate', targetSection: 'buses' },
      { id: 'go_schedules', label: 'جدولة مشوار', type: 'navigate', targetSection: 'schedules' },
    ],
  },
  {
    id: 'p_chat_delete',
    title: 'الدردشة الفورية وحذف الرسائل',
    summary:
      'تتيح لك صفحة المحادثات التواصل الآمن مع السائق في رحلتك، مع إمكانية حذف رسائلك الصادرة في أي وقت.',
    steps: [
      'افتح تبويب «المحادثات» واختر المحادثة المرتبطة بالسائق.',
      'لحذف رسالة أرسلتها: اضغط على خيار «حذف» الظاهر بجانب رسالتك ثم أكّد الحذف.',
      'في حال واجهت أي إساءة، استخدم زر الإبلاغ داخل المحادثة أو تبويب «الشكاوى والبلاغات».',
    ],
    keywords: ['دردشة', 'محادثة', 'رسائل', 'حذف رسالة', 'مسح', 'شات', 'تواصل'],
    synonyms: ['كيف احذف رسالة', 'الدردشة ما تفتح', 'اراسل السائق', 'حذف كلام'],
    allowedRoles: ['passenger'],
    relatedTabs: ['chat', 'complaints'],
    actions: [
      { id: 'go_chat', label: 'فتح المحادثات', type: 'navigate', targetSection: 'chat' },
      { id: 'go_complaints', label: 'الشكاوى والبلاغات', type: 'navigate', targetSection: 'complaints' },
    ],
  },
  {
    id: 'p_trips_and_offline',
    title: 'متابعة مشاويري والعمل دون إنترنت',
    summary:
      'تابع حالة طلباتك في «مشاويري» والمشاوير المجدولة، واحفظ حزمة خرائط عدن لتعمل معك عند ضعف الشبكة.',
    steps: [
      'من تبويب «مشاويري» تابع قبول السائق وبدء الرحلة وإنهاءها.',
      'من تبويب «خريطة عدن» اضغط «تنزيل خريطة عدن للاستخدام دون إنترنت» لحفظ المعالم محلياً.',
    ],
    keywords: ['مشاويري', 'مجدولة', 'رحلة', 'بدون انترنت', 'اوفلاين', 'حزمة الخرائط', 'حالة الطلب'],
    synonyms: ['وين طلبي', 'رحلتي', 'الخريطة بدون نت', 'المشاوير المجدولة'],
    allowedRoles: ['passenger'],
    relatedTabs: ['trips', 'schedules', 'map'],
    actions: [
      { id: 'go_trips', label: 'فتح مشاويري', type: 'navigate', targetSection: 'trips' },
      { id: 'go_schedules_p', label: 'المشاوير المجدولة', type: 'navigate', targetSection: 'schedules' },
    ],
  },
  {
    id: 'p_join_driver',
    title: 'دليل الانضمام كسائق باص في المنصة',
    summary:
      'إذا كنت سائق باص في عدن، يمكنك تقديم طلب انضمام رسمي مباشرة من داخل المنصة بخطوات واضحة.',
    steps: [
      'افتح تبويب «انضم كسائق باص» من القائمة الجانبية أو قائمة المزيد (⋮).',
      'أكمل بياناتك الشخصية وبيانات المركبة وخط السير والوثيقة المطلوبة.',
      'أرسل الطلب وتابع حالته من نفس الصفحة حتى يتم الاعتماد وتفعيل حسابك كسائق.',
    ],
    keywords: ['انضم كسائق', 'تسجيل سائق', 'سائق باص', 'انضمام', 'تقديم', 'طلب سائق'],
    synonyms: ['كيف اسجل سائق', 'ابغى اشتغل سائق', 'تقديم طلب سائق'],
    allowedRoles: ['passenger'],
    relatedTabs: ['driver_apply', 'profile'],
    actions: [
      { id: 'go_driver_apply', label: 'فتح صفحة الانضمام كسائق', type: 'navigate', targetSection: 'driver_apply' },
    ],
  },

  // =========================================================================
  // DRIVER TOPICS (strictly own subscription, Kuraimi, WhatsApp, and trips)
  // =========================================================================
  {
    id: 'd_subscription_status',
    title: 'متابعة حالة اشتراك السائق',
    summary:
      'تعرف على معنى كل حالة لاشتراكك في صفحة «ملف السائق» لتضمن استمرار ظهور باصك على خريطة الركاب.',
    steps: [
      'تجريبي (trial): فترة تجريبية مجانية تتيح ظهورك واستقبال الطلبات.',
      'نشط (active): اشتراك رسمي سارٍ والباص ظاهر على الخريطة بالكامل.',
      'مستحق قريباً (reminder_due): اقترب موعد التجديد ويُفضّل السداد وإشعار مشرفك قبل الانتهاء.',
      'منتهي (expired) أو موقوف (suspended): يتوقف الظهور على الخريطة مؤقتاً حتى تأكيد التجديد عبر مشرفك.',
    ],
    keywords: ['اشتراك', 'حالة الاشتراك', 'تجريبي', 'نشط', 'مستحق', 'منتهي', 'موقوف', 'trial', 'active', 'reminder_due', 'expired', 'suspended'],
    synonyms: ['ليش ما اظهر في الخريطة', 'اشتراكي خلص', 'متى ينتهي اشتراكي', 'فحص الاشتراك'],
    allowedRoles: ['driver'],
    relatedTabs: ['driver_apply', 'profile'],
    actions: [
      { id: 'go_driver_sub', label: 'فتح صفحة اشتراكي', type: 'navigate', targetSection: 'driver_apply' },
    ],
  },
  {
    id: 'd_kuraimi_payment',
    title: 'السداد اليدوي عبر بنك الكريمي / الكريمي خدمات',
    summary:
      'يتم تجديد اشتراكك يدوياً عبر الكريمي أو الكريمي خدمات ثم تأكيده عبر مشرفك المباشر لإعادة التفعيل فوراً.',
    steps: [
      'افتح «ملف السائق» ثم انتقل إلى قسم «اشتراك السائق» لمراجعة تاريخ الاستحقاق وقيمة الاشتراك.',
      'حوّل مبلغ الاشتراك عبر بنك الكريمي أو تطبيق الكريمي خدمات حسب التعليمات الظاهرة في صفحة اشتراكك.',
      'احتفظ برقم السند/الحوالة، ثم اضغط زر إشعار السداد عبر واتساب لإرساله مباشرة إلى مشرفك.',
    ],
    keywords: ['كريمي', 'بنك الكريمي', 'الكريمي خدمات', 'دفع', 'سداد', 'تجديد', 'حوالة', 'سند', 'يدوي', 'رسوم'],
    synonyms: ['كيف ادفع الاشتراك', 'رقم حساب الكريمي', 'طريقة تجديد الاشتراك', 'سداد يدوي'],
    allowedRoles: ['driver'],
    relatedTabs: ['driver_apply'],
    actions: [
      { id: 'go_kuraimi_view', label: 'الانتقال لصفحة الاشتراك', type: 'navigate', targetSection: 'driver_apply' },
    ],
  },
  {
    id: 'd_whatsapp_notice',
    title: 'إرسال إشعار السداد عبر واتساب إلى مشرفك',
    summary:
      'زر التواصل عبر واتساب داخل صفحة اشتراكك يوجّه رسالة جاهزة ببياناتك مباشرة إلى مشرفك الذي أضافك.',
    steps: [
      'ادخل إلى تبويب «ملف السائق» ← بطاقة «اشتراك السائق».',
      'اضغط زر «إرسال إشعار السداد / طلب تجديد عبر واتساب».',
      'أرفق رقم مرجع حوالة الكريمي أو صورة السند في رسالة الواتساب المفتوحة مع مشرفك لتأكيد التجديد.',
    ],
    keywords: ['واتساب', 'اشعار السداد', 'تواصل', 'مشرفي', 'ارسال السند', 'طلب تجديد'],
    synonyms: ['ارسل اشعار الدفع', 'تواصل مع المشرف', 'زر الواتساب', 'اكد السداد'],
    allowedRoles: ['driver'],
    relatedTabs: ['driver_apply'],
    actions: [
      { id: 'go_wa_sub', label: 'فتح صفحة اشتراكي', type: 'navigate', targetSection: 'driver_apply' },
    ],
  },
  {
    id: 'd_availability_gps',
    title: 'تفعيل الجاهزية وتحديث موقع الباص للركاب',
    summary:
      'اضبط حالتك إلى «متاح» واسمح بالوصول للموقع (GPS) ليظهر باصك للركاب القريبين وتصلك طلبات المشاوير.',
    steps: [
      'افتح «مشاويري» أو «خريطة الباصات» وتأكد أن حالة الجاهزية «متاح» واشتراكك فعّال.',
      'فعّل GPS على جهازك أثناء العمل لتحديث موقعك تلقائياً على خريطة الركاب.',
      'عند استقبال طلب مشوار، يمكنك قبوله وبدء الرحلة والدردشة مع الراكب فورياً.',
    ],
    keywords: ['متاح', 'جاهزية', 'gps', 'موقع الباص', 'تشغيل', 'ظهور', 'خريطة', 'مشاوير'],
    synonyms: ['كيف اظهر للركاب', 'استقبال طلبات', 'تشغيل الخط', 'موقعي على الخريطة'],
    allowedRoles: ['driver'],
    relatedTabs: ['trips', 'buses', 'map'],
    actions: [
      { id: 'go_driver_trips', label: 'فتح مركز المشاوير', type: 'navigate', targetSection: 'trips' },
      { id: 'go_driver_buses', label: 'خريطة الباصات', type: 'navigate', targetSection: 'buses' },
    ],
  },
  {
    id: 'd_chat_and_schedules',
    title: 'المشاوير المجدولة والدردشة وحذف رسائلك',
    summary:
      'راجع الطلبات المجدولة المتاحة، وتواصل مع الركاب عبر «المحادثات» مع إمكانية حذف رسائلك الصادرة.',
    steps: [
      'افتح «المشاوير المجدولة» لتصفح الطلبات المسبقة وقبول المناسب لخط سيرك.',
      'استخدم «المحادثات» للتنسيق مع الراكب، واضغط «حذف» عند الحاجة لإزالة أي رسالة أرسلتها.',
    ],
    keywords: ['مجدولة', 'دردشة', 'محادثة', 'حذف رسالة', 'ركاب', 'رحلات'],
    synonyms: ['طلبات مجدولة', 'كيف احذف رسالتي', 'تواصل مع الراكب'],
    allowedRoles: ['driver'],
    relatedTabs: ['schedules', 'chat'],
    actions: [
      { id: 'go_drv_schedules', label: 'المشاوير المجدولة', type: 'navigate', targetSection: 'schedules' },
      { id: 'go_drv_chat', label: 'المحادثات', type: 'navigate', targetSection: 'chat' },
    ],
  },

  // =========================================================================
  // MODERATOR / SUPERVISOR TOPICS (strictly scoped to own linked drivers)
  // =========================================================================
  {
    id: 'm_referral_link',
    title: 'نسخ رابط الدعوة الخاص بك (?ref=<uid>)',
    summary:
      'شارك رابط الدعوة الفريد الخاص بحسابك مع أي سائق جديد ليرتبط طلبه تلقائياً بسائقينك المضافين عبرك.',
    steps: [
      'انسخ رابط الدعوة المباشر بالضغط على زر النسخ أدناه أو من أعلى صفحة «إدارة السائقين».',
      'أرسل الرابط للسائقين الذين تدعوهم للتسجيل من خلاله.',
      'سيظهر كل سائق يسجل عبر الرابط في قائمتك فوراً لمتابعته واعتماده وإدارة اشتراكه.',
    ],
    keywords: ['رابط الدعوة', 'دعوة', 'ref', 'نسخ الرابط', 'اضافة سائق', 'احالة', 'كود الدعوة'],
    synonyms: ['وين رابط الدعوة', 'كيف اضيف سائق باسمي', 'رابط التسجيل الخاص بي'],
    allowedRoles: ['moderator'],
    relatedTabs: ['drivers', 'overview'],
    actions: [
      { id: 'copy_mod_ref', label: 'نسخ رابط الدعوة الآن', type: 'copy_referral' },
      { id: 'go_mod_drivers', label: 'فتح إدارة السائقين', type: 'navigate', targetSection: 'drivers' },
    ],
  },
  {
    id: 'm_my_drivers_scope',
    title: 'متابعة السائقين المرتبطين بك',
    summary:
      'تعرض لك لوحة «إدارة السائقين» السائقين المرتبطين بحسابك فقط مع حالاتهم (تجريبي، رسمي، مستحق، أو منتهي).',
    steps: [
      'افتح تبويب «إدارة السائقين» لمراجعة كل السائقين المضافين بواسطتك.',
      'استخدم فلاتر الحالة والاشتراك (تجريبي / رسمي / مستحق خلال 3 أيام / منتهي) للوصول السريع.',
      'افحص ملف السائق واعتمد طلبه أو حدّث بيانات مركبته عند الحاجة.',
    ],
    keywords: ['سائقين', 'السائقين المرتبطين', 'قائمة السائقين', 'متابعة', 'اعتماد', 'فحص'],
    synonyms: ['وين سائقيني', 'السائقين الذين اضفتهم', 'مراجعة السائقين'],
    allowedRoles: ['moderator'],
    relatedTabs: ['drivers', 'overview'],
    actions: [
      { id: 'go_mod_list', label: 'عرض سائقيني', type: 'navigate', targetSection: 'drivers' },
    ],
  },
  {
    id: 'm_convert_official',
    title: 'تحويل السائق من تجريبي إلى اشتراك رسمي',
    summary:
      'بعد انتهاء أو استيفاء الفترة التجريبية، حوّل السائق إلى اشتراك رسمي نشط بخطوة واحدة من بطاقته.',
    steps: [
      'من جدول أو بطاقة السائق في «إدارة السائقين»، اضغط زر «تحويل لرسمي».',
      'حدد قيمة الرسوم الشهرية، مدة الدورة، وأيام التذكير قبل الاستحقاق.',
      'احفظ التحويل لتبدأ دورة الاشتراك الرسمية ويظهر السائق بنشاط كامل.',
    ],
    keywords: ['تحويل لرسمي', 'تجريبي', 'اشتراك رسمي', 'تفعيل اشتراك', 'بدء الاشتراك'],
    synonyms: ['كيف افعل اشتراك السائق', 'تحويل من تجريبي الى رسمي', 'تفعيل رسمي'],
    allowedRoles: ['moderator'],
    relatedTabs: ['drivers'],
    actions: [
      { id: 'go_mod_convert', label: 'إدارة السائقين والاشتراكات', type: 'navigate', targetSection: 'drivers' },
    ],
  },
  {
    id: 'm_reminder_wa',
    title: 'إرسال تذكير التجديد قبل 3 أيام عبر واتساب',
    summary:
      'يظهر تنبيه «مستحق خلال 3 أيام» تلقائياً مع زر واتساب سريع (wa.me) لإرسال رسالة تذكير جاهزة للسائق.',
    steps: [
      'فعّل فلتر «مستحق خلال 3 أيام» في أعلى صفحة «إدارة السائقين».',
      'اضغط أيقونة الواتساب بجانب السائق المستحق لإرسال رسالة التذكير الجاهزة برقمك واسمه وتاريخ الاستحقاق.',
      'يتم تسجيل إرسال التذكير تلقائياً في سجل السائق.',
    ],
    keywords: ['تذكير', 'قبل 3 ايام', 'واتساب', 'wa.me', 'مستحق', 'reminder_due', 'رسالة تذكير'],
    synonyms: ['كيف اذكر السائق', 'السائقين المستحقين', 'تذكير واتساب'],
    allowedRoles: ['moderator'],
    relatedTabs: ['drivers'],
    actions: [
      { id: 'go_mod_rem', label: 'فتح إدارة السائقين', type: 'navigate', targetSection: 'drivers' },
    ],
  },
  {
    id: 'm_confirm_renewal',
    title: 'تأكيد السداد اليدوي وتجديد الاشتراك',
    summary:
      'عند استلام حوالة السائق عبر الكريمي، سجّل السداد وجدّد اشتراكه لتمديد الصلاحية وإعادة الظهور على الخريطة.',
    steps: [
      'تحقق من إشعار أو سند السداد الذي أرسله السائق عبر واتساب.',
      'اضغط زر «تجديد» في صف السائق بصفحة «إدارة السائقين».',
      'فعّل خيار تسجيل الدفعة اليدوية وأدخل الملاحظة المرجعية ثم اضغط «تأكيد السداد والتجديد».',
    ],
    keywords: ['تجديد', 'تأكيد السداد', 'كريمي', 'سداد يدوي', 'تمديد', 'اعادة تفعيل', 'موقوف'],
    synonyms: ['السائق دفع الاشتراك كيف اجدد', 'تأكيد دفعة الكريمي', 'تمديد اشتراك سائق'],
    allowedRoles: ['moderator'],
    relatedTabs: ['drivers'],
    actions: [
      { id: 'go_mod_renew', label: 'الانتقال لإدارة السائقين', type: 'navigate', targetSection: 'drivers' },
    ],
  },

  // =========================================================================
  // SUPER ADMIN TOPICS (full architectural & governance controls)
  // =========================================================================
  {
    id: 'a_hierarchy_view',
    title: 'العرض الهرمي للمشرفين وإضافاتهم',
    summary:
      'استخدم تبويب «المشرفون وإضافاتهم» لمتابعة كل مشرف وعدد السائقين المنسوبين إليه وحالاتهم التشغيلية.',
    steps: [
      'افتح «إدارة السائقين» ثم انتقل إلى تبويب «المشرفون وإضافاتهم».',
      'وسّع أي مجموعة مشرف لمراجعة السائقين، حالة الاعتماد، وحالة الاشتراك.',
      'يمكنك نقل مجموعة كاملة إلى مشرف آخر مباشرة عبر زر «نقل المجموعة لمشرف».',
    ],
    keywords: ['هرمي', 'المشرفون واضافاتهم', 'عرض هرمي', 'مجموعات المشرفين', 'توزيع السائقين'],
    synonyms: ['كيف اشوف سائقين كل مشرف', 'مراجعة المشرفين', 'تقرير المشرفين'],
    allowedRoles: ['super_admin'],
    relatedTabs: ['drivers', 'moderators'],
    actions: [
      { id: 'go_admin_drivers', label: 'فتح إدارة السائقين', type: 'navigate', targetSection: 'drivers' },
      { id: 'go_admin_mods', label: 'إدارة المشرفين', type: 'navigate', targetSection: 'moderators' },
    ],
  },
  {
    id: 'a_link_unlinked',
    title: 'ربط السائقين غير المربوطين أو المنقولين بمشرف',
    summary:
      'تتيح أداة الربط للمسؤول الأعلى ربط السائقين القدامى أو ذاتيي التسجيل بمشرف محدد وتحديث حقول التتبّع بأمان.',
    steps: [
      'من شريط «أداة ربط السائقين بالمشرفين» أعلى «إدارة السائقين»، اضغط «عرض غير المربوطين بمشرف» أو «ربط الكل بمشرف».',
      'اختر المشرف من القائمة أو أدخل معرّفه (UID) مباشرة عند الحاجة.',
      'عند التأكيد تُحدَّث حقول addedByUid وaddedByName وaddedByPhone ويُسجَّل التعديل في سجل التدقيق دون أي حذف.',
    ],
    keywords: ['ربط بمشرف', 'غير المربوطين', 'addedbyuid', 'ربط جماعي', 'نقل سائق', 'uid'],
    synonyms: ['سائقين لا يظهرون للمشرف', 'ربط السائقين القدامى', 'تحديث المشرف المضيف'],
    allowedRoles: ['super_admin'],
    relatedTabs: ['drivers'],
    actions: [
      { id: 'go_admin_link', label: 'فتح أداة الربط في إدارة السائقين', type: 'navigate', targetSection: 'drivers' },
    ],
  },
  {
    id: 'a_payments_and_audit',
    title: 'مراجعة مدفوعات الاشتراكات وسجل التدقيق',
    summary:
      'راقب سجل مدفوعات الاشتراكات (subscription_payments) وكل العمليات الإدارية الموثقة في سجل التدقيق (audit_logs).',
    steps: [
      'انتقل إلى «التحليلات والتقارير» لعرض ملخص الإيرادات وحالات الاشتراكات وتصدير البيانات.',
      'انتقل إلى «سجل التدقيق» لتتبع عمليات الاعتماد، التجديد، وتغييرات ربط المشرفين مع الفاعل والوقت.',
    ],
    keywords: ['subscription_payments', 'audit_logs', 'تدقيق', 'سجل التدقيق', 'مدفوعات', 'ايصالات', 'تقارير', 'تحليلات'],
    synonyms: ['مراجعة الدفعات', 'مين عدل السائق', 'تقارير الاشتراكات'],
    allowedRoles: ['super_admin'],
    relatedTabs: ['audit', 'analytics'],
    actions: [
      { id: 'go_audit', label: 'فتح سجل التدقيق', type: 'navigate', targetSection: 'audit' },
      { id: 'go_analytics', label: 'التحليلات والتقارير', type: 'navigate', targetSection: 'analytics' },
    ],
  },
  {
    id: 'a_default_price_and_kyc',
    title: 'حماية التسعيرة (defaultPrice) واستثناء صور الهوية وOCR',
    summary:
      'تُدار التسعيرة الرسمية وحماية صور الوثائق الحساسة بشكل مركزي لضمان سلامة البيانات وعدم كشفها للعامة.',
    steps: [
      'في تبويب «التسعير الرسمي» راجع قواعد الأسعار المعتمدة واضبط حالة إظهار الأسعار من «السياسة والإعدادات».',
      'حقل defaultPrice وقواعد الحماية يمنعان التعديل غير المصرح به في المسارات العامة.',
      'ملفات صور الهوية (driver_documents) ومخرجات OCR محصورة بالتحقق الإداري ومستثناة من أي مسح أو كشف عام.',
    ],
    keywords: ['defaultprice', 'تسعير', 'تسعيرة', 'هوية', 'ocr', 'صور الهوية', 'حماية', 'السياسة', 'سياسات'],
    synonyms: ['حماية الاسعار', 'امان صور البطاقة', 'ضبط التسعير الرسمي'],
    allowedRoles: ['super_admin'],
    relatedTabs: ['pricing', 'policies'],
    actions: [
      { id: 'go_pricing', label: 'فتح التسعير الرسمي', type: 'navigate', targetSection: 'pricing' },
      { id: 'go_policies', label: 'السياسة والإعدادات', type: 'navigate', targetSection: 'policies' },
    ],
  },
];

export function getRoleEntries(role: AssistantRole): AssistantKnowledgeEntry[] {
  return KNOWLEDGE_BASE.filter((entry) => entry.allowedRoles.includes(role));
}

export function getContextInfoForTab(
  role: AssistantRole,
  activeTab: NavSection,
  myDriverRecord?: DriverRecord | null
): AssistantContextInfo {
  const roleEntries = getRoleEntries(role);
  const tabLabel = TAB_LABELS_AR[activeTab] || 'المنصة';

  const matchingTabEntries = roleEntries.filter((e) => e.relatedTabs.includes(activeTab));
  const fallbackEntries = roleEntries.filter((e) => !e.relatedTabs.includes(activeTab));
  const selected = [...matchingTabEntries, ...fallbackEntries].slice(0, 3);

  let statusHint = 'إرشادات فورية مخصصة للصفحة المفتوحة الآن.';
  if (role === 'driver' && myDriverRecord) {
    const subStatus = myDriverRecord.subscriptionStatus;
    if (subStatus === 'reminder_due') {
      statusHint = 'تنبيه اشتراك: موعد التجديد قريب — يمكنك إرسال إشعار السداد من صفحة اشتراكك.';
    } else if (subStatus === 'expired' || subStatus === 'suspended') {
      statusHint = 'حالة الاشتراك: يحتاج تجديداً عبر الكريمي وإشعار مشرفك لإعادة الظهور على الخريطة.';
    } else if (subStatus === 'active') {
      statusHint = 'اشتراكك الرسمي نشط وباصك جاهز للظهور على الخريطة.';
    } else {
      statusHint = 'أنت حالياً في الفترة التجريبية لاشتراك السائق.';
    }
  } else if (activeTab === 'map' || activeTab === 'buses') {
    statusHint = 'أنت في شاشة الخريطة — اختر سؤالاً سريعاً للوصول أو التواصل الفوري.';
  } else if (activeTab === 'drivers') {
    statusHint =
      role === 'super_admin'
        ? 'أنت في لوحة إدارة السائقين — أدوات الربط والعرض الهرمي جاهزة.'
        : 'أنت في قائمة السائقين المرتبطين بك — يمكنك التذكير أو تجديد الاشتراكات.';
  }

  return {
    tabLabel,
    statusHint,
    quickPrompts: selected.map((entry) => ({
      id: `qp_${entry.id}`,
      label: entry.title,
      query: entry.title,
      entryId: entry.id,
    })),
  };
}

export function matchAssistantIntent(
  rawQuery: string,
  role: AssistantRole,
  activeTab: NavSection,
  currentUser?: UserProfile | null
): AssistantMatchResult {
  const roleEntries = getRoleEntries(role);
  const normQuery = normalizeArabicText(rawQuery);

  if (!normQuery) {
    const ctx = getContextInfoForTab(role, activeTab);
    const defaultSuggestions = ctx.quickPrompts
      .map((qp) => roleEntries.find((e) => e.id === qp.entryId))
      .filter((e): e is AssistantKnowledgeEntry => Boolean(e));
    return {
      matched: false,
      suggestions: defaultSuggestions.slice(0, 3),
    };
  }

  const expandedTokens = expandQueryTokens(normQuery);

  const scored = roleEntries.map((entry) => {
    const normTitle = normalizeArabicText(entry.title);
    const normSummary = normalizeArabicText(entry.summary);
    const normKeywords = entry.keywords.map(normalizeArabicText);
    const normSynonyms = entry.synonyms.map(normalizeArabicText);
    const normCorpus = `${normTitle} ${normSummary} ${normKeywords.join(' ')} ${normSynonyms.join(' ')}`;

    let score = 0;

    if (normTitle === normQuery) score += 100;
    else if (normTitle.includes(normQuery) || normQuery.includes(normTitle)) score += 45;

    for (const syn of normSynonyms) {
      if (syn === normQuery) score += 80;
      else if (normQuery.includes(syn) || syn.includes(normQuery)) score += 35;
    }

    for (const kw of normKeywords) {
      if (normQuery.includes(kw)) {
        score += kw.length >= 5 ? 24 : 16;
      } else {
        const sim = diceSimilarity(normQuery, kw);
        if (sim >= 0.65) score += sim * 22;
      }
    }

    for (const tok of expandedTokens) {
      if (normKeywords.some((kw) => kw === tok || kw.includes(tok))) {
        score += 10;
      } else if (normTitle.includes(tok)) {
        score += 8;
      } else if (normCorpus.includes(tok)) {
        score += 4;
      } else {
        // Typo tolerance against each keyword word
        for (const kw of normKeywords) {
          for (const kwWord of kw.split(' ')) {
            if (kwWord.length >= 3 && diceSimilarity(tok, kwWord) >= 0.72) {
              score += 7;
              break;
            }
          }
        }
      }
    }

    if (entry.relatedTabs.includes(activeTab)) {
      score += 4;
    }

    // Resolve dynamic referral link for moderators without any Firestore calls
    const hydratedActions = entry.actions.map((act) => {
      if (act.type === 'copy_referral' && currentUser?.uid) {
        const origin = typeof window !== 'undefined' ? window.location.origin : 'https://ala-wayn.ai.studio';
        return {
          ...act,
          copyPayload: `${origin}/?ref=${encodeURIComponent(currentUser.uid)}`,
        };
      }
      return act;
    });

    return {
      entry: { ...entry, actions: hydratedActions },
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const top = scored[0];
  const minThreshold = 14;

  if (top && top.score >= minThreshold) {
    const related = scored
      .slice(1)
      .filter((s) => s.score >= 8)
      .slice(0, 2)
      .map((s) => s.entry);
    return {
      matched: true,
      entry: top.entry,
      suggestions: related,
    };
  }

  return {
    matched: false,
    suggestions: scored.slice(0, 3).map((s) => s.entry),
  };
}
