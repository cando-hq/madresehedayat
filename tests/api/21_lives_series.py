"""چند جلسهٔ زندهٔ یک دوره با یک فرم (۱.۱۳.۴):
- پیش‌نمایش با عنوان‌های دفترچه، روزهای هفته و ساعت تهران
- جلسهٔ گذشته بی «دوره از قبل شروع شده» پذیرفته نیست؛ با آن ثبت می‌شود و دفترچهٔ همان جلسه‌ها باز است
- فقط تیم برگزارکننده؛ یک خبر برای کل برنامه
"""
import os, sys
from datetime import datetime, timedelta, timezone
import requests
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from lib import B, ok, done, j, psql, login, staff, wipe_users

KEY = 'test-partner-key-0123456789abcdef'
TEACH, OUT = '09128800091', '09128800092'
wipe_users("last_name='سری'"); psql("delete from publishers where name='ناشر آزمون سری'")
hq = staff()
p = j(hq.post(f'{B}/v2/admin/publishers', json={'name': 'ناشر آزمون سری', 'adminMobile': TEACH}))
t = login(TEACH, 'استاد', 'سری', gender='MALE')
c = j(t.post(f'{B}/v2/pub/courses', json={'title': 'دورهٔ آزمون سری'})); cid = c['id']
mid = j(t.get(f'{B}/admin/courses/{cid}'))['modules'][0]['id']
wl = j(t.post(f'{B}/admin/modules/{mid}/lessons', json={'title': 'دفترچه', 'type': 'WORKBOOK'}))
sess = [{'n': i + 1, 'title': f'عنوان {i + 1}'} for i in range(6)]
j(t.patch(f'{B}/admin/lessons/{wl["id"]}', json={'content': {'template': 'ahsan-v1', 'data': {'sessions': sess}}}))
psql(f"update courses set status='PUBLISHED' where id='{cid}'")

# جلسهٔ اول: ده روز پیش، ساعت ۱۴ تهران؛ یکشنبه/سه‌شنبه/پنجشنبه
teh = datetime.now(timezone.utc) + timedelta(hours=3.5) - timedelta(days=10)
first = teh.strftime('%Y-%m-%d')
body = {'courseId': cid, 'days': [0, 2, 4], 'time': '14:00', 'from': first, 'count': 6, 'minutes': 90}
r = t.post(f'{B}/v2/lives/series', json={**body, 'dry': True}); ok(r.status_code == 400 and 'گذشته' in r.text, 'جلسهٔ گذشته بی تأیید پذیرفته نیست', r.text[:200])
r = t.post(f'{B}/v2/lives/series', json={**body, 'dry': True, 'pastOk': True}); pv = r.json()
ok(r.ok and pv.get('dry') and len(pv['sessions']) == 6, 'پیش‌نمایش شش جلسه', r.text[:300])
ok([s['title'] for s in pv['sessions']][:2] == ['جلسهٔ 1: عنوان 1', 'جلسهٔ 2: عنوان 2'], 'عنوان‌ها از دفترچه', [s['title'] for s in pv['sessions']][:2])
days = [datetime.fromisoformat(s['startsAt'].replace('Z', '+00:00')) + timedelta(hours=3.5) for s in pv['sessions']]
ok(all(d.strftime('%H:%M') == '14:00' for d in days) and all(((d.weekday() + 1) % 7) in (0, 2, 4) for d in days), 'ساعت ۱۴ تهران و فقط روزهای انتخابی', [d.isoformat() for d in days])
ok(psql(f"select count(*) from events where course_id='{cid}'") == '0', 'پیش‌نمایش چیزی نساخت')
out = login(OUT, 'بیرونی', 'سری')
ok(out.post(f'{B}/v2/lives/series', json={**body, 'pastOk': True}).status_code == 403, 'کاربر عادی نمی‌سازد')
r = t.post(f'{B}/v2/lives/series', json={**body, 'pastOk': True}); ok(r.ok and r.json().get('created') == 6, 'شش جلسه ساخته شد', r.text[:200])
past = sum(1 for s in pv['sessions'] if s['past'])
ok(psql(f"select count(*) from events where course_id='{cid}' and is_live and audience_course_only and status='PUBLISHED'") == '6', 'همه برای شرکت‌کنندگان همین دوره')
ok(psql(f"select count(*) from events where course_id='{cid}' and record") == str(6 - past), 'جلسه‌های گذشته ضبط ندارند')
# دفترچهٔ همان جلسه‌های گذشته برای شرکت‌کننده باز است
U = {'mobile': '09128800093', 'firstName': 'زهرا', 'lastName': 'سری'}
H = {'x-partner-key': KEY}
requests.post(f'{B}/partner/courses/{cid}/enroll', headers=H, json={'user': U})
w = requests.post(f'{B}/partner/workbooks/{wl["id"]}', headers=H, json={'user': U}).json()
ok(w.get('unlocked') == max(1, past), 'دفترچه: جلسه‌های گذشته باز است', {'unlocked': w.get('unlocked'), 'past': past})

# دفترچهٔ واقعی حدود ۱ مگابایت است؛ ذخیرهٔ درس باید آن را بپذیرد (سقف پیش‌فرض ۱۰۰ کیلوبایت بود)
big = {'sessions': [{'n': i + 1, 'title': f'عنوان {i + 1}', 'pad': 'ب' * 22000} for i in range(26)]}
r = t.patch(f'{B}/admin/lessons/{wl["id"]}', json={'content': {'template': 'ahsan-v1', 'data': big}})
ok(r.ok, 'دفترچهٔ یک‌مگابایتی ذخیره شد', r.status_code)
ok(t.post(f'{B}/v2/lives/series', json={**body, 'dry': True, 'pastOk': True}).ok, 'پس از دفترچهٔ بزرگ هم پیش‌نمایش کار می‌کند')
psql(f"delete from events where course_id='{cid}'"); psql(f"delete from courses where id='{cid}'"); psql(f"delete from publisher_admins where publisher_id='{p['id']}'"); psql(f"delete from publishers where id='{p['id']}'")
wipe_users("last_name='سری'")
done()
