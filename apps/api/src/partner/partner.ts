/*
 * سامانهٔ شریک (۱.۱۳): همراه قبس درِ ورود کاربرانش به دوره‌های مدرسه است.
 *
 * - شریک با سرآیند x-partner-key می‌آید (PARTNER_KEYS در .env) و هر درخواست کاربرش را با شماره و نام می‌فرستد.
 * - حساب مدرسه با اولین درخواست بی‌صدا ساخته می‌شود؛ پیام‌های بله و ایتای مدرسه برای این حساب خاموش است
 *   چون یادآوری‌ها را خود شریک می‌دهد («یک صدا»).
 * - دوره، کلاس زنده، حضور، ضبط و دفترچه همه در مدرسه می‌ماند؛ شریک فقط نشان می‌دهد.
 * - جلسه‌های دفترچه با پایان کلاس زندهٔ همان شماره در دوره باز می‌شوند. استاد و تیم برگزارکننده همه را از اول می‌بینند.
 */
import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Req, Injectable, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { and, asc, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import { createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import { AuthService } from '../auth/auth.service';
import { userIdByMobile } from '../auth/mobiles';
import { AuthUser, Public } from '../common/auth.decorators';
import { dec, enc, encJson, decJson, mobileKey } from '../common/crypto';
import { normalizeMobile } from '../common/mobile';
import { config } from '../config';
import { Db, InjectDb } from '../db/db.module';
import { courses, enrollments, events, lessonProgress, lessons, liveRecordings, modules, publisherAdmins, publishers, roleGrants, users } from '../db/schema';
import { LearningService } from '../learning/learning.service';
import { workbookForLearner, WorkbookContent } from '../learning/lesson-content';
import { BbbClient, bbbEnabled, LiveService } from '../live/live';
import { readFileSync, statSync } from 'node:fs';
import { LivesService } from '../live/lives';

const err = (code: string, message: string) => ({ code, message });
const MIN = 60_000;
const OPEN_BEFORE = 15 * MIN;
/** اندازهٔ بیشینهٔ وضعیت دفترچهٔ یک نفر (نوشته‌ها، تیک‌ها، فهرست پنج نفر) */
const MAX_STATE = 200_000;

class PartnerUserDto {
  @IsString() @Length(10, 14) mobile: string;
  @IsOptional() @IsString() @Length(1, 60) firstName?: string;
  @IsOptional() @IsString() @Length(1, 60) lastName?: string;
  @IsOptional() @IsIn(['MALE', 'FEMALE']) gender?: 'MALE' | 'FEMALE';
}
class SetupPersonDto {
  @IsString() @Length(10, 14) mobile: string;
  @IsString() @Length(1, 60) firstName: string;
  @IsOptional() @IsString() @Length(1, 60) lastName?: string;
  @IsOptional() @IsIn(['MALE', 'FEMALE']) gender?: 'MALE' | 'FEMALE';
  @IsIn(['TEACHER', 'DABIR']) role: 'TEACHER' | 'DABIR';
}
class SetupLivesDto {
  @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) days: number[];
  @Matches(/^\d{1,2}:\d{2}$/) time: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from: string;
  @IsInt() @Min(1) @Max(60) count: number;
  @IsInt() @Min(15) @Max(300) minutes: number;
  @IsOptional() @IsBoolean() pastOk?: boolean;
}
/** راه‌اندازی یک‌جای دوره از سوی شریک: برگزارکننده، تیم (استاد و دبیر)، دوره، دفترچه و جلسه‌های زنده؛ بار دوم همان را به‌روز می‌کند */
class SetupDto {
  @Matches(/^[a-z0-9][a-z0-9-]{2,59}$/) key: string;
  @IsString() @Length(2, 80) publisher: string;
  @IsOptional() @IsString() @Length(2, 120) title?: string;
  @IsOptional() @IsString() @Length(0, 200) subtitle?: string;
  @IsOptional() @IsString() @Length(0, 3000) about?: string;
  @IsOptional() @IsObject() workbook?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => SetupPersonDto) people?: SetupPersonDto[];
  @IsOptional() @ValidateNested() @Type(() => SetupLivesDto) lives?: SetupLivesDto;
  @IsOptional() @IsBoolean() dry?: boolean;
}
class UpcomingDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(24 * 60) minutes?: number;
}
class AsUserDto {
  @ValidateNested() @Type(() => PartnerUserDto) user: PartnerUserDto;
}
class StateDto extends AsUserDto {
  @IsObject() state: Record<string, unknown>;
}

type Ev = typeof events.$inferSelect;

@Injectable()
export class PartnerService {
  constructor(@InjectDb() private readonly db: Db, private readonly auth: AuthService, private readonly learning: LearningService,
    private readonly lives: LivesService, private readonly live: LiveService, private readonly bbb: BbbClient) {}

  /** گزارش فقط‌خواندنی سرور (deploy/host-report.sh) و بار کلاس‌ها، برای ستاد شریک */
  async host() {
    let host: unknown = null, age: number | null = null;
    try { const f = '/app/hostinfo/host.json'; host = JSON.parse(readFileSync(f, 'utf8')); age = Math.round((Date.now() - statSync(f).mtimeMs) / 60000); } catch { /* هنوز ساخته نشده */ }
    return { host, ageMin: age, bbb: await this.bbb.check(), load: await this.bbb.load() };
  }

  /** کلید شریک را می‌سنجد و نامش را برمی‌گرداند */
  /** کلید مشترک (x-partner-key) یا امضای Ed25519 (x-partner، x-partner-ts، x-partner-sig) روی «زمان، مسیر بعد از /partner/، بدنه» */
  partnerOf(req: { headers: Record<string, any>; originalUrl?: string; url?: string; body?: unknown }): string {
    const sig = req.headers['x-partner-sig'];
    if (sig) {
      const name = String(req.headers['x-partner'] ?? ''), ts = String(req.headers['x-partner-ts'] ?? '');
      const url = String(req.originalUrl ?? req.url ?? ''), at = url.indexOf('/partner/');
      const pk = config.partnerPubKeys.find((p) => p.name === name);
      if (pk && /^\d{10,14}$/.test(ts) && Math.abs(Date.now() - Number(ts)) < 5 * 60_000 && at >= 0) {
        const msg = Buffer.from(`${ts}\n${url.slice(at + 9).split('?')[0]}\n${JSON.stringify(req.body ?? {})}`);
        try {
          const key = createPublicKey({ key: Buffer.from(pk.spki, 'base64'), format: 'der', type: 'spki' });
          if (verify(null, msg, key, Buffer.from(String(sig), 'base64'))) return name;
        } catch { /* کلید یا امضای خراب */ }
      }
      throw new UnauthorizedException(err('partner_key', 'امضای سامانهٔ شریک درست نیست'));
    }
    const k = Buffer.from(String(req.headers['x-partner-key'] ?? ''));
    for (const p of config.partnerKeys) {
      const want = Buffer.from(p.key);
      if (k.length === want.length && timingSafeEqual(k, want)) return p.name;
    }
    throw new UnauthorizedException(err('partner_key', 'کلید سامانهٔ شریک درست نیست'));
  }

  /** حساب کاربر شریک: پیدا یا بی‌صدا ساخته می‌شود */
  async ensureUser(partner: string, d: PartnerUserDto): Promise<AuthUser> {
    const mobile = normalizeMobile(d.mobile);
    if (!mobile) throw new BadRequestException(err('mobile', 'شماره درست نیست'));
    let id = await userIdByMobile(this.db, mobile);
    if (!id) {
      if (!d.firstName) throw new BadRequestException(err('name', 'برای ساختن حساب، نام لازم است'));
      const [u] = await this.db.insert(users).values({
        mobile: mobileKey(mobile), mobileEnc: enc(mobile), firstName: d.firstName.trim(), lastName: (d.lastName ?? '').trim() || '-',
        gender: d.gender ?? null, partner, notifyMessenger: false,
      } as any).returning({ id: users.id });
      id = u.id;
    }
    const u = await this.db.query.users.findFirst({ where: eq(users.id, id), columns: { isActive: true, partner: true } });
    // users.partner یعنی «این آدم از راه این شریک می‌آید»؛ یادآوری کلاس فقط برای همین‌ها به شریک برمی‌گردد
    if (u && !u.partner) await this.db.update(users).set({ partner } as any).where(eq(users.id, id));
    if (!u?.isActive) throw new ForbiddenException(err('inactive', 'این حساب در مدرسه بسته شده است'));
    return { id, roles: await this.auth.rolesOf(id) };
  }

  private async publisherIdsOf(userId: string) {
    return (await this.db.select({ id: publisherAdmins.publisherId }).from(publisherAdmins).where(eq(publisherAdmins.userId, userId))).map((r) => r.id);
  }
  /** استاد یا تیم برگزارکنندهٔ دوره (یا ستاد) */
  private async isTeacher(u: AuthUser, c: typeof courses.$inferSelect) {
    if (u.roles.includes('HQ_ADMIN') || u.roles.includes('HQ_OPERATOR') || c.instructorId === u.id) return true;
    return !!c.publisherId && (await this.publisherIdsOf(u.id)).includes(c.publisherId);
  }
  private async course(key: string) {
    const c = await this.db.query.courses.findFirst({ where: eq(courses.slug, key) }) ?? await this.db.query.courses.findFirst({ where: eq(courses.id, key) });
    if (!c || c.status !== 'PUBLISHED') throw new NotFoundException(err('no_course', 'این دوره پیدا نشد'));
    return c;
  }
  /** کلاس‌های زندهٔ منتشرشدهٔ یک دوره، به ترتیب زمان (شمارهٔ جلسه = جایگاه در این فهرست) */
  private async courseLives(courseId: string): Promise<Ev[]> {
    return this.db.select().from(events).where(and(eq(events.courseId, courseId), eq(events.isLive, true), eq(events.status, 'PUBLISHED'))).orderBy(asc(events.startsAt));
  }
  private liveState(e: Ev, now = Date.now()) {
    if (now > e.endsAt.getTime()) return 'ENDED';
    if (now >= e.startsAt.getTime()) return 'LIVE';
    if (now >= e.startsAt.getTime() - OPEN_BEFORE) return 'OPEN';
    return 'SOON';
  }

  /** دوره‌هایی که کاربر در آن‌هاست (شرکت‌کننده یا استاد)، با کلاس‌ها و دفترچه‌ها */
  async myCourses(u: AuthUser) {
    const enrolled = await this.db.select({ c: courses }).from(enrollments).innerJoin(courses, eq(courses.id, enrollments.courseId))
      .where(and(eq(enrollments.userId, u.id), isNull(enrollments.archivedAt), eq(courses.status, 'PUBLISHED')));
    const pubIds = await this.publisherIdsOf(u.id);
    const teaching = await this.db.select().from(courses).where(and(eq(courses.status, 'PUBLISHED'),
      pubIds.length ? inArray(courses.publisherId, pubIds) : eq(courses.instructorId, u.id)));
    const taught = teaching.filter((c) => c.instructorId === u.id || (c.publisherId && pubIds.includes(c.publisherId)));
    const all = new Map<string, typeof courses.$inferSelect>();
    for (const r of enrolled) all.set(r.c.id, r.c);
    for (const c of taught) all.set(c.id, c);
    const out = [];
    for (const c of all.values()) out.push(await this.courseCard(u, c));
    return { courses: out };
  }

  private async courseCard(u: AuthUser, c: typeof courses.$inferSelect) {
    const lv = await this.courseLives(c.id);
    const teacher = await this.isTeacher(u, c);
    const wbs = await this.db.select({ id: lessons.id, title: lessons.title }).from(lessons).innerJoin(modules, eq(modules.id, lessons.moduleId))
      .where(and(eq(modules.courseId, c.id), eq(lessons.type, 'WORKBOOK'))).orderBy(asc(modules.order), asc(lessons.order));
    const recs = lv.length ? await this.db.select({ eventId: liveRecordings.eventId }).from(liveRecordings)
      .where(and(inArray(liveRecordings.eventId, lv.map((e) => e.id)), isNull(liveRecordings.deletedAt))) : [];
    const withRec = new Set(recs.map((r) => r.eventId));
    const now = Date.now();
    const sessions = lv.map((e, i) => ({ n: i + 1, id: e.id, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, state: this.liveState(e, now), hasRecording: withRec.has(e.id) }));
    const next = sessions.find((s) => s.state !== 'ENDED') ?? null;
    return {
      id: c.id, slug: c.slug, title: c.title, subtitle: c.subtitle, instructor: c.instructor, role: teacher ? 'TEACHER' : 'LEARNER',
      sessions, next, ended: sessions.filter((s) => s.state === 'ENDED').length,
      workbooks: wbs,
    };
  }

  /**
   * کلاس‌هایی که در «minutes» دقیقهٔ آینده شروع می‌شوند، با شمارهٔ کسانی که باید یادآوری بگیرند:
   * شرکت‌کننده‌های دوره، استاد و تیم برگزارکننده؛ فقط آن‌هایی که از راه همین شریک آمده‌اند.
   */
  async upcoming(partner: string, minutes: number) {
    const now = new Date(), to = new Date(Date.now() + minutes * MIN);
    const lv = await this.db.select({ e: events, c: courses }).from(events).innerJoin(courses, eq(courses.id, events.courseId))
      .where(and(eq(events.isLive, true), eq(events.status, 'PUBLISHED'), eq(courses.status, 'PUBLISHED'), gt(events.startsAt, now), lte(events.startsAt, to)))
      .orderBy(asc(events.startsAt)).limit(50);
    const out = [];
    for (const { e, c } of lv) {
      const n = (await this.courseLives(c.id)).findIndex((x) => x.id === e.id) + 1;
      const learners = await this.db.select({ id: enrollments.userId }).from(enrollments).where(and(eq(enrollments.courseId, c.id), isNull(enrollments.archivedAt)));
      const team = c.publisherId ? await this.db.select({ id: publisherAdmins.userId }).from(publisherAdmins).where(eq(publisherAdmins.publisherId, c.publisherId)) : [];
      const tIds = new Set([...team.map((r) => r.id), ...(c.instructorId ? [c.instructorId] : [])]);
      const ids = [...new Set([...learners.map((r) => r.id), ...tIds])];
      const people = ids.length ? await this.db.select({ id: users.id, m: users.mobileEnc }).from(users)
        .where(and(inArray(users.id, ids), eq(users.partner, partner), eq(users.isActive, true))) : [];
      const rcpt = people.map((p) => ({ mobile: dec(p.m), teacher: tIds.has(p.id) })).filter((p) => p.mobile);
      out.push({ id: e.id, n, title: e.title, startsAt: e.startsAt, course: { slug: c.slug, title: c.title }, to: rcpt });
    }
    return { lives: out };
  }

  async setup(partner: string, d: SetupDto) {
    const notes: string[] = [];
    // ۱. برگزارکننده (با نام)
    let pub = await this.db.query.publishers.findFirst({ where: eq(publishers.name, d.publisher.trim()) });
    if (!pub && !d.dry) [pub] = await this.db.insert(publishers).values({ name: d.publisher.trim(), status: 'ACTIVE', kind: 'شریک', referrer: partner } as any).returning();
    if (!pub && d.dry) notes.push('برگزارکننده ساخته می‌شود');
    // ۲. تیم: استاد و دبیر با حساب بی‌صدا (از راه شریک)
    let teacherId: string | null = null, teacherName: string | null = null;
    for (const p of d.people ?? []) {
      if (d.dry) { notes.push(p.role === 'TEACHER' ? 'استاد به تیم می‌آید' : 'دبیر به تیم می‌آید'); continue; }
      const u = await this.ensureUser(partner, p);
      await this.db.insert(publisherAdmins).values({ publisherId: pub!.id, userId: u.id }).onConflictDoNothing();
      await this.db.insert(roleGrants).values({ userId: u.id, role: 'ORG_ADMIN', networkId: null } as any).onConflictDoNothing();
      if (p.role === 'TEACHER' && !teacherId) { teacherId = u.id; teacherName = `${p.firstName} ${p.lastName ?? ''}`.trim(); }
    }
    // ۳. دوره (با نشانی ثابت)
    let c = await this.db.query.courses.findFirst({ where: eq(courses.slug, d.key) });
    if (c && c.publisherId && pub && c.publisherId !== pub.id) throw new ForbiddenException(err('other_pub', 'این نشانی مال دورهٔ برگزارکنندهٔ دیگری است'));
    if (!c && !d.title) throw new BadRequestException(err('title', 'برای ساختن دوره، نام لازم است'));
    if (d.dry) return { ok: true, dry: true, exists: !!c, notes, lives: d.lives ? (await this.planLives(d.lives, d.workbook ?? null, c?.id ?? null)).map((x) => ({ n: x.n, title: x.title, startsAt: x.startsAt, past: x.past })) : [] };
    const patch: Record<string, unknown> = { publisherId: pub!.id, status: 'PUBLISHED', reviewStatus: 'PUBLISHED' };
    if (d.title) patch.title = d.title.trim();
    if (d.subtitle !== undefined) patch.subtitle = d.subtitle.trim() || null;
    if (d.about !== undefined) patch.about = d.about.trim() || null;
    if (teacherId) { patch.instructorId = teacherId; patch.instructor = teacherName; }
    if (!c) {
      [c] = await this.db.insert(courses).values({ slug: d.key, title: d.title!.trim(), ...patch } as any).returning();
      await this.db.insert(modules).values({ courseId: c.id, title: 'بخش ۱', order: 0 });
      notes.push('دوره ساخته شد');
    } else { [c] = await this.db.update(courses).set(patch as any).where(eq(courses.id, c.id)).returning(); notes.push('دوره به‌روز شد'); }
    // ۴. دفترچه
    if (d.workbook) {
      const sess = (d.workbook as any).sessions;
      if (!Array.isArray(sess) || !sess.length) throw new BadRequestException(err('wb', 'در دفترچه فهرست جلسه‌ها نیست'));
      const wb = await this.db.select({ id: lessons.id }).from(lessons).innerJoin(modules, eq(modules.id, lessons.moduleId))
        .where(and(eq(modules.courseId, c.id), eq(lessons.type, 'WORKBOOK' as any))).limit(1);
      const content = { template: 'ahsan-v1', data: d.workbook };
      if (wb[0]) await this.db.update(lessons).set({ content } as any).where(eq(lessons.id, wb[0].id));
      else {
        const [m] = await this.db.select({ id: modules.id }).from(modules).where(eq(modules.courseId, c.id)).orderBy(asc(modules.order)).limit(1);
        await this.db.insert(lessons).values({ moduleId: m.id, title: 'دفترچهٔ تمرین', type: 'WORKBOOK', order: 0, required: false, content } as any);
      }
      notes.push(`دفترچه با ${sess.length} جلسه`);
    }
    // ۵. جلسه‌های زنده (فقط اگر دوره هنوز جلسه ندارد)
    let made = 0;
    if (d.lives) {
      const have = (await this.courseLives(c.id)).length;
      if (have) notes.push(`دوره از قبل ${have} جلسه دارد؛ جلسهٔ تازه ساخته نشد`);
      else {
        if (!bbbEnabled()) throw new BadRequestException(err('need_bbb', 'سرور کلاس مدرسه راه نیفتاده است'));
        if (!teacherId) {
          const t = c.instructorId; if (!t) throw new BadRequestException(err('teacher', 'برای ساختن جلسه‌ها، استاد دوره لازم است'));
          teacherId = t; teacherName = c.instructor;
        }
        const plan = await this.planLives(d.lives, d.workbook ?? null, c.id);
        if (!d.lives.pastOk && plan.some((x) => x.startsAt.getTime() < Date.now() - 5 * MIN)) throw new BadRequestException(err('past', 'بعضی جلسه‌ها در گذشته‌اند؛ pastOk لازم است'));
        const rows = plan.map((x) => ({
          title: x.title, description: null, kind: 'ONLINE', startsAt: x.startsAt, endsAt: new Date(x.startsAt.getTime() + d.lives!.minutes * MIN),
          onlineUrl: null, useBbb: true, record: !x.past, isLive: true, publisherId: pub!.id, instructorId: teacherId, hostName: teacherName,
          courseId: c!.id, audiencePathId: null, audienceCourseOnly: true, status: 'PUBLISHED', reviewStatus: 'PUBLISHED', waitlist: false, createdById: teacherId, liveMode: 'CLASS',
        }));
        made = (await this.db.insert(events).values(rows as any).returning({ id: events.id })).length;
        notes.push(`${made} جلسهٔ زنده ساخته شد`);
      }
    }
    return { ok: true, course: { id: c.id, slug: c.slug, title: c.title }, publisherId: pub!.id, lives: made, notes };
  }
  /** زمان جلسه‌ها به وقت تهران؛ عنوان‌ها از دفترچه */
  private async planLives(l: SetupLivesDto, wbData: Record<string, unknown> | null, courseId: string | null) {
    let titles: string[] = ((wbData as any)?.sessions ?? []).map((s: any) => String(s?.title ?? ''));
    if (!titles.length && courseId) {
      const wb = await this.db.select({ content: lessons.content }).from(lessons).innerJoin(modules, eq(modules.id, lessons.moduleId))
        .where(and(eq(modules.courseId, courseId), eq(lessons.type, 'WORKBOOK' as any))).limit(1);
      titles = ((wb[0]?.content as any)?.data?.sessions ?? []).map((s: any) => String(s?.title ?? ''));
    }
    const [hh, mm] = l.time.split(':').map(Number), [y, mo, da] = l.from.split('-').map(Number), days = new Set(l.days);
    const out: { n: number; title: string; startsAt: Date; past: boolean }[] = [];
    for (let i = 0; out.length < l.count && i < 400; i++) {
      const day = new Date(Date.UTC(y, mo - 1, da + i)); if (!days.has(day.getUTCDay())) continue;
      const startsAt = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hh, mm) - 3.5 * 60 * MIN);
      const n = out.length + 1;
      out.push({ n, title: (titles[n - 1] ? `جلسهٔ ${n}: ${titles[n - 1]}` : `جلسهٔ ${n}`).slice(0, 120), startsAt, past: startsAt.getTime() + l.minutes * MIN < Date.now() });
    }
    return out;
  }

  async enroll(u: AuthUser, key: string) {
    await this.learning.enroll(u.id, key);
    return this.courseCard(u, await this.course(key));
  }

  async join(u: AuthUser, eventId: string) {
    return this.lives.join(u, eventId);
  }
  async recordings(u: AuthUser, eventId: string) {
    return this.live.liveInfo(u, eventId);
  }
  async openRecording(u: AuthUser, eventId: string, rid: string) {
    return this.live.openRecording(u, eventId, rid);
  }

  /** دفترچه: داده، وضعیت خود کاربر و تا کدام جلسه باز است */
  private async workbookLesson(u: AuthUser, lessonId: string) {
    const [row] = await this.db.select({ l: lessons, courseId: modules.courseId }).from(lessons).innerJoin(modules, eq(modules.id, lessons.moduleId))
      .where(and(eq(lessons.id, lessonId), eq(lessons.type, 'WORKBOOK'))).limit(1);
    if (!row) throw new NotFoundException(err('no_workbook', 'این دفترچه پیدا نشد'));
    const c = await this.course(row.courseId);
    const teacher = await this.isTeacher(u, c);
    if (!teacher && !(await this.db.query.enrollments.findFirst({ where: and(eq(enrollments.userId, u.id), eq(enrollments.courseId, c.id)) })))
      throw new ForbiddenException(err('not_enrolled', 'اول در این دوره ثبت‌نام کن'));
    return { l: row.l, c, teacher };
  }
  async workbook(u: AuthUser, lessonId: string) {
    const { l, c, teacher } = await this.workbookLesson(u, lessonId);
    const content = l.content as WorkbookContent;
    const total = content?.data?.sessions?.length ?? 0;
    const ended = (await this.courseLives(c.id)).filter((e) => e.endsAt.getTime() <= Date.now()).length;
    const p = await this.db.query.lessonProgress.findFirst({ where: and(eq(lessonProgress.userId, u.id), eq(lessonProgress.lessonId, l.id)) });
    return {
      lessonId: l.id, title: l.title, course: { id: c.id, title: c.title }, role: teacher ? 'TEACHER' : 'LEARNER',
      template: content?.template, data: (teacher ? content : workbookForLearner(content))?.data ?? null,
      // جلسهٔ اول همیشه باز است؛ هر کلاس تمام‌شده جلسهٔ خودش را باز می‌کند
      unlocked: teacher ? total : Math.min(total, Math.max(1, ended)),
      state: decJson(p?.data) ?? null, savedAt: p?.updatedAt ?? null,
    };
  }
  async saveWorkbook(u: AuthUser, lessonId: string, state: Record<string, unknown>) {
    const { l } = await this.workbookLesson(u, lessonId);
    if (JSON.stringify(state).length > MAX_STATE) throw new BadRequestException(err('too_big', 'نوشته‌های دفترچه از اندازه بیشتر است'));
    const data = encJson(state);
    await this.db.insert(lessonProgress).values({ userId: u.id, lessonId: l.id, data })
      .onConflictDoUpdate({ target: [lessonProgress.userId, lessonProgress.lessonId], set: { data, updatedAt: new Date() } });
    return { ok: true, savedAt: new Date() };
  }
}

/** همهٔ مسیرها POST است تا شماره در نشانی و لاگ‌ها نیاید */
@Controller('partner')
export class PartnerController {
  constructor(private readonly s: PartnerService) {}
  private async who(q: any, d: AsUserDto) { return this.s.ensureUser(this.s.partnerOf(q), d.user); }

  /** بررسی اتصال شریک، بی کاربر */
  @Public() @Post('ping') @HttpCode(200)
  ping(@Req() q: any) { return { ok: true, partner: this.s.partnerOf(q) }; }

  /** کلاس‌های نزدیک برای یادآوری (بی کاربر؛ شریک خودش یادآوری می‌فرستد) */
  @Public() @Post('upcoming') @HttpCode(200)
  upcoming(@Req() q: any, @Body() d: UpcomingDto) { return this.s.upcoming(this.s.partnerOf(q), d.minutes ?? 60); }

  /** راه‌اندازی یک‌جای دوره (بی کاربر؛ شریک به‌جای ستاد) */
  @Public() @Post('setup') @HttpCode(200)
  setup(@Req() q: any, @Body() d: SetupDto) { return this.s.setup(this.s.partnerOf(q), d); }

  /** گزارش سرور و کلاس‌ها (بی کاربر) */
  @Public() @Post('host') @HttpCode(200)
  async hostInfo(@Req() q: any) { this.s.partnerOf(q); return this.s.host(); }

  @Public() @Post('me') @HttpCode(200)
  async me(@Req() k: any, @Body() d: AsUserDto) { const u = await this.who(k, d); return { userId: u.id, roles: u.roles }; }
  @Public() @Post('courses') @HttpCode(200)
  async courses(@Req() k: any, @Body() d: AsUserDto) { return this.s.myCourses(await this.who(k, d)); }
  @Public() @Post('courses/:key/enroll') @HttpCode(200)
  async enroll(@Req() k: any, @Param('key') key: string, @Body() d: AsUserDto) { return this.s.enroll(await this.who(k, d), key); }
  @Public() @Post('lives/:id/join') @HttpCode(200)
  async join(@Req() k: any, @Param('id') id: string, @Body() d: AsUserDto) { return this.s.join(await this.who(k, d), id); }
  @Public() @Post('lives/:id/recordings') @HttpCode(200)
  async recs(@Req() k: any, @Param('id') id: string, @Body() d: AsUserDto) { return this.s.recordings(await this.who(k, d), id); }
  @Public() @Post('lives/:id/recordings/:rid') @HttpCode(200)
  async rec(@Req() k: any, @Param('id') id: string, @Param('rid') rid: string, @Body() d: AsUserDto) { return this.s.openRecording(await this.who(k, d), id, rid); }
  @Public() @Post('workbooks/:id') @HttpCode(200)
  async wb(@Req() k: any, @Param('id') id: string, @Body() d: AsUserDto) { return this.s.workbook(await this.who(k, d), id); }
  @Public() @Post('workbooks/:id/state') @HttpCode(200)
  async wbSave(@Req() k: any, @Param('id') id: string, @Body() d: StateDto) { return this.s.saveWorkbook(await this.who(k, d), id, d.state); }
}
