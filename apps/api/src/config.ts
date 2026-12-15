import { normalizeMobile } from './common/mobile';
/** همهٔ تنظیمات از متغیرهای محیطی خوانده می‌شود؛ نمونه در .env.example ریشهٔ مخزن. */
const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`متغیر محیطی ${k} تنظیم نشده است`);
  return v;
};

// همراه قبس (qabas.cando.click/api/dore/pubkey)؛ عمومی است و در گیت می‌ماند
const PARTNER_PUBKEYS_BUILTIN: { name: string; spki: string }[] = process.env.PARTNER_NO_BUILTIN === '1' ? [] : [
  { name: 'qabas', spki: 'MCowBQYDK2VwAyEApK3MtVgUwIDjp86e6cmGvYZc94E78Pei+VRXA3qwg34=' },
];

export const config = {
  port: Number(env('PORT', '3000')),
  nodeEnv: env('NODE_ENV', 'development'),
  databaseUrl: env('DATABASE_URL', 'postgresql://madrese:madrese@localhost:5432/madrese'),
  jwtSecret: env('JWT_SECRET', 'dev-only-change-me'),
  otpSecret: env('OTP_SECRET', 'dev-only-otp-secret'),
  accessTtlSec: Number(env('ACCESS_TTL_SEC', String(15 * 60))),
  // نشست کنشگر ۹۰ روز تا پیامک ورود کمتر شود (مدل کسب‌وکار ۱۶)؛ کارکنان ستاد ۳۰ روز و رمز دوم هر ۱۲ ساعت
  refreshTtlDays: Number(env('REFRESH_TTL_DAYS', '90')),
  // کلاس زنده: نشانی API سرور BigBlueButton (…/bigbluebutton/api) و رمز مشترکش (bbb-conf --secret)
  bbbUrl: env('BBB_URL', '').replace(/\/$/, ''),
  bbbSecret: env('BBB_SECRET', ''),
  bbbChecksum: env('BBB_CHECKSUM', 'sha1') as 'sha1' | 'sha256',
  staffRefreshTtlDays: Number(env('STAFF_REFRESH_TTL_DAYS', '30')),
  cookieSecure: env('COOKIE_SECURE', 'false') === 'true',
  /** console = کد در لاگ نوشته می‌شود (توسعه)؛ kavenegar = ارسال واقعی */
  smsProvider: env('SMS_PROVIDER', 'console') as 'console' | 'kavenegar',
  kavenegarApiKey: process.env.KAVENEGAR_API_KEY ?? '',
  kavenegarTemplate: process.env.KAVENEGAR_OTP_TEMPLATE ?? 'madrese-otp',
  /** شماره‌هایی که هنگام راه‌اندازی نقش مدیر ستاد می‌گیرند (با ویرگول جدا) */
  bootstrapAdmins: (process.env.BOOTSTRAP_ADMIN_MOBILES ?? '').split(/[,،\s]+/).map((s) => normalizeMobile(s)).filter((s): s is string => !!s),
  publicUrl: env('PUBLIC_URL', 'http://localhost:8080'),
  /** کلید ۳۲ بایتی (base64) رمزگذاری دادهٔ قرمز در پایگاه داده. گم شدنش یعنی از دست رفتن داده‌ها؛ جدا پشتیبان بگیر */
  dataKey: env('DATA_KEY', 'ZGV2LW9ubHktZGF0YS1rZXktY2hhbmdlLW1lLTMyYiE='),
  /** رمز دوم کارکنان ستاد؛ فقط برای توسعه خاموش شود */
  staffMfa: env('STAFF_MFA', 'on') !== 'off',
  baleToken: process.env.BALE_BOT_TOKEN ?? '',
  /** توکن برنامه در پنل ایتایار و نشانی برنامه در ایتا (مثلاً https://eitaa.com/madrese_app) */
  eitaaToken: process.env.EITAA_APP_TOKEN ?? '',
  eitaaAppUrl: process.env.EITAA_APP_URL ?? '',
  /** lax (پیش‌فرض) یا none — none فقط وقتی لازم است که مدرسه در نسخهٔ وب ایتا (داخل iframe) باز شود */
  cookieSameSite: (process.env.COOKIE_SAMESITE === 'none' ? 'none' : 'lax') as 'lax' | 'none',
  baleBotUsername: process.env.BALE_BOT_USERNAME ?? '',
  /** نشانی رابط بات بله (برای آزمون عوض می‌شود) */
  baleBotApi: env('BALE_BOT_API', 'https://tapi.bale.ai'),
  /** سفیر بله (ارسال کد ورود به شمارهٔ موبایل در بله، حتی برای کاربر تازه). کلید و شناسهٔ بات از پنل سفیر بله */
  baleSafirKey: process.env.BALE_SAFIR_API_KEY ?? '',
  baleSafirBotId: process.env.BALE_SAFIR_BOT_ID ?? '',
  baleSafirUrl: env('BALE_SAFIR_URL', 'https://safir.bale.ai/api/v3'),
  /**
   * سامانه‌های شریک (۱.۱۳): «نام:کلید» با ویرگول جدا، مثلاً qabas:<کلید بلند تصادفی>.
   * شریک با سرآیند x-partner-key از راه /api/partner به جای کاربرانش کار می‌کند. خالی = خاموش.
   */
  partnerKeys: (process.env.PARTNER_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    .map((s) => ({ name: s.slice(0, s.indexOf(':')), key: s.slice(s.indexOf(':') + 1) })).filter((p) => p.name && p.key.length >= 24),
  /**
   * شریک با امضا (۱.۱۳.۱): کلید عمومی Ed25519 هر شریک (SPKI، base64). کلید خصوصی فقط روی سرور شریک است،
   * پس این‌جا چیز محرمانه‌ای نیست. PARTNER_PUBKEYS=نام:کلید (چند تا با ویرگول) این فهرست را کامل می‌کند.
   */
  partnerPubKeys: [
    ...PARTNER_PUBKEYS_BUILTIN,
    ...(process.env.PARTNER_PUBKEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      .map((s) => ({ name: s.slice(0, s.indexOf(':')), spki: s.slice(s.indexOf(':') + 1) })),
  ].filter((p) => p.name && p.spki.length > 40),
  get isDev() { return this.nodeEnv !== 'production'; },
};
