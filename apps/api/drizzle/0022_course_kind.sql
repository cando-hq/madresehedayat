-- گونهٔ دوره: «دوره» یا «درس‌گفتار» (یک یا دو جلسه)؛ فقط برچسب است و بقیهٔ کار مثل دوره (نسخهٔ ۱.۱۲.۰)
ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'COURSE';
