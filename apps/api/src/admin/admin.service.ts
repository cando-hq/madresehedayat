import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { applyPendingInvites, userIdByMobile, userIdsByMobiles } from '../auth/mobiles';
import { and, asc, count, desc, eq, gt, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { normalizeMobile } from '../common/mobile';
import { Db, InjectDb } from '../db/db.module';
import { toolById } from '../tools/tools';
import { workbookProblem } from '../learning/lesson-content';
import { dec, enc, mobileKey } from '../common/crypto';
import {
  accessGrants, auditLogs, certificates, counties, courseDependencies, courses, enrollments, lessonProgress, lessons,
  modules, mosques, networks, pathItems, paths, provinces, roleGrants, users, userMobiles } from '../db/schema';

type LessonTypeName = typeof lessons.$inferSelect['type'];

/** بررسی کمینهٔ محتوای هر نوع درس پیش از ذخیره */
/** پرسش‌های کوتاه وسط درس (اختیاری) */
function validateChecks(c: any): string | null {
  if (c.checks === undefined) return null;
  if (!Array.isArray(c.checks)) return 'پرسش‌های وسط درس درست ذخیره نشده‌اند';
  if (c.checks.length > 5) return 'هر درس حداکثر ۵ پرسش کوتاه دارد';
  for (const [i, q] of c.checks.entries()) {
    if (!q.text?.trim()) return `متن پرسش کوتاه ${i + 1} خالی است`;
    if (!Array.isArray(q.options) || q.options.length < 2) return `پرسش کوتاه ${i + 1} دست‌کم دو گزینه لازم دارد`;
    if (q.options.some((o: any) => !o.text?.trim())) return `یکی از گزینه‌های پرسش کوتاه ${i + 1} خالی است`;
    if (!Array.isArray(q.correct) || !q.correct.length) return `پاسخ درست پرسش کوتاه ${i + 1} را مشخص کن`;
    if (q.correct.some((id: string) => !q.options.some((o: any) => o.id === id))) return `پاسخ درست پرسش کوتاه ${i + 1} در گزینه‌ها نیست`;
  }
  return null;
}

export function validateContent(type: LessonTypeName, c: any): string | null {
  if (!c || typeof c !== 'object') return 'محتوای درس خالی است';
  if (['TEXT', 'VIDEO', 'AUDIO'].includes(type)) { const e = validateChecks(c); if (e) return e; }
  switch (type) {
    case 'VIDEO':
      if (c.provider === 'aparat' && !/^[A-Za-z0-9]{3,20}$/.test(c.aparatHash ?? '')) return 'شناسهٔ ویدیوی آپارات درست نیست';
      if (c.provider === 'file' && !c.fileKey) return 'فایل ویدیو را بارگذاری کن';
      if (!['aparat', 'file'].includes(c.provider)) return 'منبع ویدیو را انتخاب کن';
      return null;
    case 'AUDIO': return c.fileKey || c.url ? null : 'فایل صوتی را بارگذاری کن';
    case 'TEXT': return typeof c.body === 'string' && c.body.trim().length >= 20 ? null : 'متن درس کوتاه است';
    case 'QUIZ': {
      if (!Array.isArray(c.questions) || !c.questions.length) return 'دست‌کم یک پرسش لازم است';
      for (const [i, q] of c.questions.entries()) {
        if (!q.text?.trim()) return `متن پرسش ${i + 1} خالی است`;
        if (!Array.isArray(q.options) || q.options.length < 2) return `پرسش ${i + 1} دست‌کم دو گزینه لازم دارد`;
        if (!Array.isArray(q.correct) || !q.correct.length) return `پاسخ درست پرسش ${i + 1} را مشخص کن`;
        if (q.correct.some((id: string) => !q.options.some((o: any) => o.id === id))) return `پاسخ درست پرسش ${i + 1} در گزینه‌ها نیست`;
      }
      return null;
    }
    case 'WORKSHEET': return c.prompt && Array.isArray(c.fields) && c.fields.length ? null : 'برگه دست‌کم یک خانه لازم دارد';
    case 'MISSION': return c.goal && Array.isArray(c.steps) ? null : 'هدف مأموریت را بنویس';
    case 'PRACTICE': {
      if (!Array.isArray(c.steps) || !c.steps.length) return 'تمرین دست‌کم یک موقعیت لازم دارد';
      for (const [i, s] of c.steps.entries()) {
        if (!s.situation?.trim()) return `متن موقعیت ${i + 1} خالی است`;
        if (!Array.isArray(s.choices) || s.choices.length < 2) return `موقعیت ${i + 1} دست‌کم دو انتخاب لازم دارد`;
        if (s.choices.some((x: any) => !x.text?.trim() || !x.feedback?.trim())) return `هر انتخاب در موقعیت ${i + 1} متن و بازخورد لازم دارد`;
        if (!s.choices.some((x: any) => x.score === 2)) return `در موقعیت ${i + 1} دست‌کم یک انتخاب را «بهترین» علامت بزن`;
      }
      return null;
    }
    case 'TOOL': return c.toolId && toolById(c.toolId) ? null : 'ابزار درس را انتخاب کن';
    case 'LIVE': return c.eventId ? null : 'برنامهٔ آنلاین این جلسه را انتخاب کن';
    case 'WORKBOOK': return workbookProblem(c);
    default: return null;
  }
}

@Injectable()
export class AdminService {
  constructor(@InjectDb() private readonly db: Db) {}

  audit(actorId: string, action: string, target?: string, meta?: unknown) {
    return this.db.insert(auditLogs).values({ actorId, action, target, meta: meta as any });
  }

  async stats() {
    const weekAgo = new Date(Date.now() - 7 * 86400_000);
    const [u] = await this.db.select({ n: count() }).from(users);
    const [active] = await this.db.select({ n: sql<number>`count(distinct ${lessonProgress.userId})::int` }).from(lessonProgress).where(gt(lessonProgress.updatedAt, weekAgo));
    const [en] = await this.db.select({ n: count() }).from(enrollments);
    const [done] = await this.db.select({ n: count() }).from(enrollments).where(sql`${enrollments.completedAt} is not null`);
    const [certs] = await this.db.select({ n: count() }).from(certificates).where(isNull(certificates.revokedAt));
    const byStatus = await this.db.select({ status: courses.status, n: count() }).from(courses).groupBy(courses.status);
    const [newUsers] = await this.db.select({ n: count() }).from(users).where(gt(users.createdAt, weekAgo));
    const top = await this.db.select({ id: courses.id, title: courses.title, n: count(enrollments.userId) })
      .from(courses).leftJoin(enrollments, eq(enrollments.courseId, courses.id)).where(eq(courses.status, 'PUBLISHED'))
      .groupBy(courses.id).orderBy(desc(count(enrollments.userId))).limit(5);
    const unverifiedMosques = await this.db.select({ n: count() }).from(mosques).where(eq(mosques.verified, false)).then((r) => r[0].n);
    return {
      users: u.n, newUsersWeek: newUsers.n, activeWeek: active.n, enrollments: en.n, completions: done.n, certificates: certs.n,
      courses: Object.fromEntries(byStatus.map((r) => [r.status, r.n])), topCourses: top, unverifiedMosques,
    };
  }

  // ───────── دوره‌ها ─────────

  async listCourses() {
    const rows = await this.db.select({
      c: courses,
      // آزمون جلسه نیست: «تعداد درس» بی آزمون‌ها، و جدا شمردهٔ آزمون‌ها
      lessons: sql<number>`(select count(*)::int from ${lessons} l join ${modules} m on m.id = l.module_id where m.course_id = "courses"."id" and l.type <> 'QUIZ')`,
      quizzes: sql<number>`(select count(*)::int from ${lessons} l join ${modules} m on m.id = l.module_id where m.course_id = "courses"."id" and l.type = 'QUIZ')`,
      learners: sql<number>`(select count(*)::int from ${enrollments} e where e.course_id = "courses"."id")`,
      completed: sql<number>`(select count(*)::int from ${enrollments} e where e.course_id = "courses"."id" and e.completed_at is not null)`,
    }).from(courses).orderBy(desc(courses.updatedAt));
    return rows.map((r) => ({ ...r.c, lessonCount: r.lessons, quizCount: r.quizzes, learnerCount: r.learners, completedCount: r.completed }));
  }

  async getCourse(id: string) {
    const c = await this.db.query.courses.findFirst({
      where: eq(courses.id, id),
      with: { modules: { orderBy: asc(modules.order), with: { lessons: { orderBy: asc(lessons.order) } } } },
    });
    if (!c) throw new NotFoundException({ code: 'no_course', message: 'دوره پیدا نشد' });
    const deps = await this.db.select({ requiresId: courseDependencies.requiresId, kind: courseDependencies.kind, title: courses.title })
      .from(courseDependencies).innerJoin(courses, eq(courses.id, courseDependencies.requiresId)).where(eq(courseDependencies.courseId, id));
    // مشکل هر درس کنارش، تا سازنده در فهرست ببیند کدام ناقص است
    const modulesWithProblems = c.modules.map((m) => ({ ...m, lessons: m.lessons.map((l) => ({ ...l, problem: validateContent(l.type, l.content) })) }));
    return { ...c, modules: modulesWithProblems, dependencies: deps };
  }

  async resolveReviewNote(id: string, lessonId: string) {
    const c = await this.db.query.courses.findFirst({ where: eq(courses.id, id) });
    if (!c) throw new NotFoundException({ code: 'no_course', message: 'دوره پیدا نشد' });
    const n = { ...((c.reviewNotes as Record<string, string>) ?? {}) }; delete n[lessonId];
    await this.db.update(courses).set({ reviewNotes: n }).where(eq(courses.id, id));
    return { ok: true, open: Object.keys(n).length };
  }

  async createCourse(actor: string, data: { title: string; slug?: string }) {
    const slug = (data.slug || this.slugify(data.title)) + '-' + Math.random().toString(36).slice(2, 6);
    const [c] = await this.db.insert(courses).values({ title: data.title.trim(), slug }).returning();
    await this.db.insert(modules).values({ courseId: c.id, title: 'بخش ۱', order: 0 });
    await this.audit(actor, 'course.create', c.id);
    return c;
  }

  private slugify(s: string) {
    const latin = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return latin || 'course';
  }

  async updateCourse(actor: string, id: string, patch: Partial<typeof courses.$inferInsert> & { bumpVersion?: boolean }) {
    const c = await this.db.query.courses.findFirst({ where: eq(courses.id, id) });
    if (!c) throw new NotFoundException({ code: 'no_course', message: 'دوره پیدا نشد' });
    const { bumpVersion, ...rest } = patch;
    const set: Partial<typeof courses.$inferInsert> = { ...rest };
    if (rest.status === 'PUBLISHED') {
      const problems = await this.publishProblems(id, true);
      if (problems.length) throw new BadRequestException({ code: 'not_ready', message: problems[0], problems });
      if (c.status !== 'PUBLISHED') set.publishedAt = new Date();
    }
    if (bumpVersion) set.version = c.version + 1;
    if (rest.skills) {
      const ids = rest.skills.map((x) => x.id);
      if (new Set(ids).size !== ids.length) throw new BadRequestException({ code: 'dup_skill', message: 'دو مهارت شناسهٔ یکسان دارند؛ صفحه را تازه کن' });
      // مهارتی که برداشته شده از درس‌ها هم برداشته می‌شود
      const removed = ((c.skills ?? []) as { id: string }[]).map((x) => x.id).filter((x) => !ids.includes(x));
      if (removed.length) {
        const mods = await this.db.select({ id: modules.id }).from(modules).where(eq(modules.courseId, id));
        if (mods.length) {
          const ls = await this.db.select({ id: lessons.id, skillIds: lessons.skillIds }).from(lessons).where(inArray(lessons.moduleId, mods.map((m) => m.id)));
          for (const l of ls) if (l.skillIds.some((x) => removed.includes(x))) await this.db.update(lessons).set({ skillIds: l.skillIds.filter((x) => !removed.includes(x)) }).where(eq(lessons.id, l.id));
        }
      }
    }
    const [u] = await this.db.update(courses).set(set).where(eq(courses.id, id)).returning();
    await this.audit(actor, 'course.update', id, Object.keys(set));
    return u;
  }

  /** فهرست چیزهایی که پیش از انتشار باید درست شود */
  async publishProblems(id: string, fix = false) {
    if (fix) await this.ensureFinalQuiz(id);
    const c = await this.getCourse(id);
    const p: string[] = [];
    if (!c.about?.trim()) p.push('توضیح دوره خالی است');
    const all = c.modules.flatMap((m) => m.lessons);
    if (!all.length) p.push('دوره هنوز درسی ندارد');
    for (const l of all) { const e = validateContent(l.type, l.content); if (e) p.push(`درس «${l.title}»: ${e}`); }
    if (c.hasCertificate && !all.some((l) => l.type === 'QUIZ' && l.isFinalQuiz)) p.push(all.some((l) => l.type === 'QUIZ')
      ? 'دورهٔ گواهی‌دار آزمون پایانی لازم دارد؛ آزمون آخر را باز کن و «آزمون پایانی دوره» را بزن'
      : 'دورهٔ گواهی‌دار آزمون پایانی لازم دارد؛ یک «آزمون» به آخر دوره اضافه کن');
    // تسلط: هر مهارت دست‌کم به یک درس وصل باشد
    const skills = (c.skills ?? []) as { id: string; title: string }[];
    for (const sk of skills) if (!all.some((l) => (l.skillIds ?? []).includes(sk.id))) p.push(`مهارت «${sk.title}» به هیچ درسی وصل نیست`);
    return p;
  }

  /** دورهٔ گواهی‌دار که آزمون دارد ولی هیچ‌کدام «پایانی» نخورده: آخرین آزمون خودش آزمون پایانی می‌شود */
  async ensureFinalQuiz(id: string) {
    const c = await this.db.query.courses.findFirst({
      where: eq(courses.id, id),
      with: { modules: { orderBy: asc(modules.order), with: { lessons: { orderBy: asc(lessons.order), columns: { id: true, type: true, isFinalQuiz: true } } } } },
    });
    if (!c?.hasCertificate) return;
    const quizzes = c.modules.flatMap((m) => m.lessons).filter((l) => l.type === 'QUIZ');
    if (!quizzes.length || quizzes.some((l) => l.isFinalQuiz)) return;
    await this.db.update(lessons).set({ isFinalQuiz: true }).where(eq(lessons.id, quizzes[quizzes.length - 1].id));
  }

  async deleteCourse(actor: string, id: string) {
    const [en] = await this.db.select({ n: count() }).from(enrollments).where(eq(enrollments.courseId, id));
    if (en.n) throw new BadRequestException({ code: 'has_learners', message: 'این دوره یادگیرنده دارد؛ به‌جای حذف بایگانی‌اش کن' });
    await this.db.delete(courses).where(eq(courses.id, id));
    await this.audit(actor, 'course.delete', id);
    return { ok: true };
  }

  async setDependencies(actor: string, id: string, deps: { requiresId: string; kind: 'PREREQUISITE' | 'COREQUISITE' }[]) {
    if (deps.some((d) => d.requiresId === id)) throw new BadRequestException({ code: 'self_dep', message: 'دوره نمی‌تواند پیش‌نیاز خودش باشد' });
    // جلوگیری از دور: اگر دورهٔ مقصد (مستقیم یا غیرمستقیم) به این دوره وابسته باشد
    const all = await this.db.select().from(courseDependencies);
    const reaches = (from: string, target: string, seen = new Set<string>()): boolean => {
      if (from === target) return true; if (seen.has(from)) return false; seen.add(from);
      return all.filter((d) => d.courseId === from && d.kind === 'PREREQUISITE').some((d) => reaches(d.requiresId, target, seen));
    };
    for (const d of deps) if (d.kind === 'PREREQUISITE' && reaches(d.requiresId, id)) throw new BadRequestException({ code: 'cycle', message: 'این پیش‌نیاز یک دور می‌سازد' });
    await this.db.transaction(async (tx) => {
      await tx.delete(courseDependencies).where(eq(courseDependencies.courseId, id));
      if (deps.length) await tx.insert(courseDependencies).values(deps.map((d) => ({ courseId: id, requiresId: d.requiresId, kind: d.kind })));
    });
    await this.audit(actor, 'course.dependencies', id, deps);
    return { ok: true };
  }

  // ───────── بخش‌ها و درس‌ها ─────────

  async addModule(courseId: string, title: string) {
    const [{ n }] = await this.db.select({ n: count() }).from(modules).where(eq(modules.courseId, courseId));
    const [m] = await this.db.insert(modules).values({ courseId, title, order: n }).returning();
    return m;
  }
  async updateModule(id: string, title: string) { const [m] = await this.db.update(modules).set({ title }).where(eq(modules.id, id)).returning(); return m; }
  async deleteModule(id: string) {
    const [{ n }] = await this.db.select({ n: count() }).from(lessons).where(eq(lessons.moduleId, id));
    if (n) throw new BadRequestException({ code: 'module_not_empty', message: 'اول درس‌های این بخش را جابه‌جا یا حذف کن' });
    await this.db.delete(modules).where(eq(modules.id, id)); return { ok: true };
  }

  async reorder(courseId: string, order: { id: string; lessons: string[] }[]) {
    await this.db.transaction(async (tx) => {
      for (const [mi, m] of order.entries()) {
        await tx.update(modules).set({ order: mi }).where(and(eq(modules.id, m.id), eq(modules.courseId, courseId)));
        for (const [li, lid] of m.lessons.entries()) await tx.update(lessons).set({ order: li, moduleId: m.id }).where(eq(lessons.id, lid));
      }
    });
    return { ok: true };
  }

  async addLesson(moduleId: string, data: { title: string; type: LessonTypeName }) {
    const [{ n }] = await this.db.select({ n: count() }).from(lessons).where(eq(lessons.moduleId, moduleId));
    const starter: Record<string, unknown> = {
      VIDEO: { provider: 'aparat', aparatHash: '' }, AUDIO: {}, TEXT: { body: '' },
      QUIZ: { questions: [] }, WORKSHEET: { prompt: '', fields: [] }, MISSION: { goal: '', steps: [] }, PRACTICE: { intro: '', steps: [] }, TOOL: {}, LIVE: {}, WORKBOOK: { template: 'ahsan-v1', data: null },
    };
    const [l] = await this.db.insert(lessons).values({ moduleId, title: data.title, type: data.type, order: n, content: starter[data.type] ?? {} }).returning();
    return l;
  }

  async updateLesson(actor: string, id: string, patch: Partial<typeof lessons.$inferInsert>) {
    const l = await this.db.query.lessons.findFirst({ where: eq(lessons.id, id) });
    if (!l) throw new NotFoundException({ code: 'no_lesson', message: 'درس پیدا نشد' });
    if (patch.isFinalQuiz && (patch.type ?? l.type) !== 'QUIZ') throw new BadRequestException({ code: 'final_not_quiz', message: 'فقط آزمون می‌تواند آزمون پایانی باشد' });
    if (patch.skillIds) {
      const m = await this.db.query.modules.findFirst({ where: eq(modules.id, l.moduleId) });
      const c = m && await this.db.query.courses.findFirst({ where: eq(courses.id, m.courseId) });
      const known = new Set(((c?.skills ?? []) as { id: string }[]).map((x) => x.id));
      if (patch.skillIds.some((x) => !known.has(x))) throw new BadRequestException({ code: 'bad_skill', message: 'این مهارت در دوره تعریف نشده است؛ صفحه را تازه کن' });
    }
    const [u] = await this.db.update(lessons).set(patch).where(eq(lessons.id, id)).returning();
    await this.audit(actor, 'lesson.update', id);
    return { ...u, problem: validateContent(u.type, u.content) };
  }

  async deleteLesson(actor: string, id: string) {
    await this.db.delete(lessons).where(eq(lessons.id, id));
    await this.audit(actor, 'lesson.delete', id);
    return { ok: true };
  }

  // ───────── مسیرها ─────────

  async listPaths() {
    const ps = await this.db.select().from(paths).orderBy(asc(paths.title));
    const items = await this.db.select({ pathId: pathItems.pathId, courseId: pathItems.courseId, order: pathItems.order, title: courses.title, status: courses.status })
      .from(pathItems).innerJoin(courses, eq(courses.id, pathItems.courseId)).orderBy(asc(pathItems.order));
    return ps.map((p) => ({ ...p, courses: items.filter((i) => i.pathId === p.id) }));
  }
  async createPath(actor: string, d: { title: string; description?: string }) {
    const slug = this.slugify(d.title) + '-' + Math.random().toString(36).slice(2, 6);
    const [p] = await this.db.insert(paths).values({ title: d.title, description: d.description, slug }).returning();
    await this.audit(actor, 'path.create', p.id); return p;
  }
  async updatePath(actor: string, id: string, patch: Partial<typeof paths.$inferInsert>) {
    const qs = (patch.quiz as any)?.questions as any[] | undefined;
    if (qs) qs.forEach((q, i) => {
      if (!q.text?.trim()) throw new BadRequestException({ code: 'bad_quiz', message: `متن پرسش ${i + 1} خالی است` });
      if (!q.correct?.length) throw new BadRequestException({ code: 'bad_quiz', message: `پاسخ درست پرسش ${i + 1} را مشخص کن` });
    });
    const [p] = await this.db.update(paths).set(patch).where(eq(paths.id, id)).returning();
    await this.audit(actor, 'path.update', id); return p;
  }
  async setPathCourses(id: string, courseIds: string[]) {
    await this.db.transaction(async (tx) => {
      await tx.delete(pathItems).where(eq(pathItems.pathId, id));
      if (courseIds.length) await tx.insert(pathItems).values(courseIds.map((c, i) => ({ pathId: id, courseId: c, order: i })));
    });
    return { ok: true };
  }
  async deletePath(id: string) { await this.db.delete(paths).where(eq(paths.id, id)); return { ok: true }; }

  // ───────── کاربران و نقش‌ها ─────────

  /** شمارهٔ دوم یک حساب (null = پاک کردن). شماره‌ای که حساب جدا دارد پذیرفته نمی‌شود */
  async setMobile2(actor: string, userId: string, mobile: string | null) {
    if (mobile === null) {
      await this.db.delete(userMobiles).where(eq(userMobiles.userId, userId));
      await this.audit(actor, 'user.mobile2.remove', userId);
      return { mobile2: null };
    }
    const m = normalizeMobile(mobile);
    if (!m) throw new BadRequestException({ code: 'bad_mobile', message: 'شماره ۱۱ رقم است و با ۰۹ شروع می‌شود' });
    const other = await userIdByMobile(this.db, m);
    if (other === userId) throw new BadRequestException({ code: 'mobile_same', message: 'این شماره همین الان به همین حساب وصل است' });
    if (other) throw new BadRequestException({ code: 'mobile_taken', message: 'با این شماره حساب جدایی ساخته شده؛ اول آن حساب را غیرفعال کن یا شمارهٔ دیگری بده' });
    const e = enc(m)!;
    await this.db.insert(userMobiles).values({ userId, mobile: mobileKey(m), mobileEnc: e })
      .onConflictDoUpdate({ target: userMobiles.userId, set: { mobile: mobileKey(m), mobileEnc: e, createdAt: new Date() } });
    await this.audit(actor, 'user.mobile2', userId);
    await applyPendingInvites(this.db, userId, m).catch(() => {});
    return { mobile2: m };
  }

  async listUsers(q: string, page: number) {
    const term = q?.trim();
    const byMob = term && normalizeMobile(term) ? await userIdByMobile(this.db, normalizeMobile(term)!) : null;
    const where = term ? or(ilike(users.firstName, `%${term}%`), ilike(users.lastName, `%${term}%`), eq(users.id, byMob ?? '-')) : undefined;
    const rows = await this.db.select({
      id: users.id, mobileEnc: users.mobileEnc, mobile2Enc: sql<string | null>`(select m.mobile_enc from ${userMobiles} m where m.user_id = ${users.id})`, firstName: users.firstName, lastName: users.lastName, gender: users.gender, isActive: users.isActive,
      createdAt: users.createdAt, county: counties.name, province: provinces.name, mosque: mosques.name, nearMosque: users.nearMosque,
      roles: sql<string[]>`coalesce((select array_agg(distinct r.role::text) from ${roleGrants} r where r.user_id = ${users.id}), '{}'::text[])`,
      courses: sql<number>`(select count(*)::int from ${enrollments} e where e.user_id = ${users.id})`,
    }).from(users).leftJoin(counties, eq(counties.id, users.countyId)).leftJoin(provinces, eq(provinces.id, counties.provinceId))
      .leftJoin(mosques, eq(mosques.id, users.mosqueId)).where(where).orderBy(desc(users.createdAt)).limit(50).offset(Math.max(0, page - 1) * 50);
    const [{ n }] = await this.db.select({ n: count() }).from(users).where(where);
    return { total: n, page, rows: rows.map(({ mobileEnc, mobile2Enc, ...r }) => ({ ...r, mobile: dec(mobileEnc) ?? '', mobile2: mobile2Enc ? dec(mobile2Enc) ?? null : null })) };
  }

  async setActive(actor: string, id: string, isActive: boolean) {
    await this.db.update(users).set({ isActive }).where(eq(users.id, id));
    await this.audit(actor, isActive ? 'user.activate' : 'user.deactivate', id); return { ok: true };
  }

  async grantRole(actor: string, userId: string, role: typeof roleGrants.$inferInsert['role'], networkId?: string) {
    await this.db.insert(roleGrants).values({ userId, role, networkId: networkId || null }).onConflictDoNothing();
    await this.audit(actor, 'role.grant', userId, { role, networkId }); return { ok: true };
  }
  async revokeRole(actor: string, userId: string, role: typeof roleGrants.$inferInsert['role']) {
    await this.db.delete(roleGrants).where(and(eq(roleGrants.userId, userId), eq(roleGrants.role, role)));
    await this.audit(actor, 'role.revoke', userId, { role }); return { ok: true };
  }

  // ───────── دسترسی ویژه ─────────

  async listGrants() {
    return this.db.select({
      id: accessGrants.id, courseTitle: courses.title, courseId: accessGrants.courseId, note: accessGrants.note, expiresAt: accessGrants.expiresAt, createdAt: accessGrants.createdAt,
      user: sql<string | null>`(select u.first_name || ' ' || u.last_name from ${users} u where u.id = ${accessGrants.userId})`,
      network: sql<string | null>`(select n.name from ${networks} n where n.id = ${accessGrants.networkId})`,
    }).from(accessGrants).innerJoin(courses, eq(courses.id, accessGrants.courseId)).orderBy(desc(accessGrants.createdAt)).limit(200);
  }

  /** به چند شماره یا یک شبکه دسترسی می‌دهد. شماره‌هایی که حساب ندارند برگردانده می‌شوند. */
  async createGrants(actor: string, d: { courseIds: string[]; mobiles?: string[]; networkId?: string; expiresAt?: string; note?: string }) {
    const expiresAt = d.expiresAt ? new Date(d.expiresAt) : null;
    const missing: string[] = [];
    const values: (typeof accessGrants.$inferInsert)[] = [];
    if (d.networkId) for (const c of d.courseIds) values.push({ courseId: c, networkId: d.networkId, issuedById: actor, expiresAt, note: d.note });
    if (d.mobiles?.length) {
      const norm = d.mobiles.map((m) => normalizeMobile(m)).filter(Boolean) as string[];
      const map = await userIdsByMobiles(this.db, norm);
      const found = [...new Set(map.values())].map((id) => ({ id }));
      for (const m of d.mobiles) { const n = normalizeMobile(m); if (!n || !map.has(n)) missing.push(m); }
      for (const u of found) for (const c of d.courseIds) values.push({ courseId: c, userId: u.id, issuedById: actor, expiresAt, note: d.note });
    }
    if (values.length) await this.db.insert(accessGrants).values(values);
    await this.audit(actor, 'grant.create', undefined, { count: values.length });
    return { created: values.length, missing };
  }
  async deleteGrant(actor: string, id: string) { await this.db.delete(accessGrants).where(eq(accessGrants.id, id)); await this.audit(actor, 'grant.delete', id); return { ok: true }; }

  // ───────── شبکه‌ها ─────────
  listNetworks() { return this.db.select().from(networks).orderBy(asc(networks.name)); }
  async createNetwork(actor: string, d: { kind: 'BROTHERS' | 'BANOUR' | 'ORGANIZATION'; name: string; underRahyar?: boolean }) {
    const [n] = await this.db.insert(networks).values(d).returning(); await this.audit(actor, 'network.create', n.id); return n;
  }

  // ───────── گواهی‌ها ─────────
  async listCertificates(q?: string) {
    const term = q?.trim();
    return this.db.select().from(certificates)
      .where(term ? or(ilike(certificates.code, `%${term}%`), ilike(certificates.holderName, `%${term}%`), ilike(certificates.courseTitle, `%${term}%`)) : undefined)
      .orderBy(desc(certificates.issuedAt)).limit(100);
  }
  async revokeCertificate(actor: string, code: string, revoke: boolean) {
    await this.db.update(certificates).set({ revokedAt: revoke ? new Date() : null }).where(eq(certificates.code, code));
    await this.audit(actor, revoke ? 'cert.revoke' : 'cert.restore', code); return { ok: true };
  }

  // ───────── مساجد ─────────
  async listMosques(onlyUnverified: boolean) {
    return this.db.select({ id: mosques.id, name: mosques.name, verified: mosques.verified, county: counties.name, province: provinces.name, createdAt: mosques.createdAt,
      imam: sql<string | null>`(select u.first_name || ' ' || u.last_name from users u where u.id = "mosques"."imam_id")` })
      .from(mosques).innerJoin(counties, eq(counties.id, mosques.countyId)).innerJoin(provinces, eq(provinces.id, counties.provinceId))
      .where(onlyUnverified ? eq(mosques.verified, false) : undefined).orderBy(desc(mosques.createdAt)).limit(300);
  }
  async addMosque(actor: string, d: { name: string; countyId: string }) {
    const [m] = await this.db.insert(mosques).values({ ...d, verified: true }).returning(); await this.audit(actor, 'mosque.create', m.id); return m;
  }
  async verifyMosque(actor: string, id: string) { await this.db.update(mosques).set({ verified: true }).where(eq(mosques.id, id)); await this.audit(actor, 'mosque.verify', id); return { ok: true }; }

  audits() {
    return this.db.select({ id: auditLogs.id, action: auditLogs.action, target: auditLogs.target, createdAt: auditLogs.createdAt, actor: sql<string>`(select u.first_name || ' ' || u.last_name from ${users} u where u.id = ${auditLogs.actorId})` })
      .from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100);
  }
}
