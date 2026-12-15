-- همکاری با همراه قبس (نسخهٔ ۱.۱۳.۰): درس «دفترچه» و نشان حساب‌هایی که از راه سامانهٔ شریک آمده‌اند
ALTER TYPE "lesson_type" ADD VALUE IF NOT EXISTS 'WORKBOOK';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "partner" text;
