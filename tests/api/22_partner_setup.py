"""راه‌اندازی یک‌جای دوره از راه شریک (۱.۱۳.۵): برگزارکننده، استاد و دبیر، دوره، دفترچهٔ بزرگ، جلسه‌های گذشته و آینده
- پیش‌نمایش چیزی نمی‌سازد؛ بار دوم همان دوره را به‌روز می‌کند و جلسهٔ تکراری نمی‌سازد
- استاد میزبان جلسه‌هاست و در همراه نقش استاد دارد؛ دفترچه تا جلسهٔ تمام‌شده باز است
"""
import os, sys
from datetime import datetime, timedelta, timezone
import requests
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from lib import B, ok, done, psql, wipe_users

KEY = os.environ.get('PARTNER_KEY', 'test-partner-key-0123456789abcdef')
H = {'x-partner-key': KEY}
SK = 'qabas-setup-test'
wipe_users("last_name='راه‌انداز'")
psql(f"delete from events where course_id in (select id from courses where slug='{SK}')"); psql(f"delete from courses where slug='{SK}'"); psql("delete from publishers where name='قبس آزمون'")
S = lambda **kw: requests.post(f'{B}/partner/setup', headers=H, json={'key': SK, 'publisher': 'قبس آزمون', **kw})
T = {'mobile': '09128800191', 'firstName': 'استاد', 'lastName': 'راه‌انداز', 'role': 'TEACHER'}
D = {'mobile': '09128800192', 'firstName': 'دبیر', 'lastName': 'راه‌انداز', 'role': 'DABIR'}
L = {'mobile': '09128800193', 'firstName': 'شرکت‌کننده', 'lastName': 'راه‌انداز'}
wb = {'format': 1, 'master': 'MASTER', 'locks': {'2': 'X'}, 'seasons': [{'n': 1, 'name': 'یک', 'from': 1, 'to': 6}],
      'sessions': [{'n': i + 1, 'title': f'عنوان {i + 1}', 'season': 1, 'pad': 'ب' * 30000} for i in range(6)]}
teh = datetime.now(timezone.utc) + timedelta(hours=3.5) - timedelta(days=7)
lives = {'days': [0, 2, 4], 'time': '14:00', 'from': teh.strftime('%Y-%m-%d'), 'count': 6, 'minutes': 90}

print('۱. نگهبانی')
ok(requests.post(f'{B}/partner/setup', json={'key': SK, 'publisher': 'قبس آزمون'}).status_code == 401, 'بی کلید پذیرفته نیست')
ok(S(title='x', key='Bad Key').status_code == 400, 'نشانی نادرست پذیرفته نیست')
r = S(title='دورهٔ راه‌اندازی', workbook=wb, people=[T, D], lives=lives, dry=True)
ok(r.ok and r.json()['dry'] and len(r.json()['lives']) == 6 and r.json()['lives'][0]['title'] == 'جلسهٔ 1: عنوان 1', 'پیش‌نمایش با عنوان‌های دفترچه', r.text[:300])
ok(psql(f"select count(*) from courses where slug='{SK}'") == '0' and psql("select count(*) from publishers where name='قبس آزمون'") == '0', 'پیش‌نمایش چیزی نساخت')
r = S(title='دورهٔ راه‌اندازی', workbook=wb, people=[T, D], lives=lives)
ok(r.status_code == 400 and 'گذشته' in r.text, 'جلسهٔ گذشته بی pastOk پذیرفته نیست', r.text[:200])

print('۲. ساختن')
r = S(title='دورهٔ راه‌اندازی', subtitle='در یک جمله', workbook=wb, people=[T, D], lives={**lives, 'pastOk': True})
ok(r.ok and r.json()['lives'] == 6, 'دوره، دفترچهٔ بزرگ و شش جلسه ساخته شد', r.text[:300]); cid = r.json()['course']['id']
ok(psql(f"select status||'/'||instructor from courses where id='{cid}'") == 'PUBLISHED/استاد راه‌انداز', 'دوره منتشر شد و استاد دارد')
ok(psql(f"select count(*) from publisher_admins pa join publishers p on p.id=pa.publisher_id where p.name='قبس آزمون'") == '2', 'استاد و دبیر در تیم')
tid = psql("select u.id from users u where u.last_name='راه‌انداز' and u.first_name='استاد'")
ok(psql(f"select count(*) from events where course_id='{cid}' and created_by_id='{tid}' and is_live and audience_course_only") == '6', 'استاد میزبان هر شش جلسه')
past = int(psql(f"select count(*) from events where course_id='{cid}' and ends_at < now()"))
ok(psql(f"select count(*) from events where course_id='{cid}' and record") == str(6 - past), 'جلسه‌های گذشته ضبط ندارند')

print('۳. در همراه')
P = lambda path, user, **kw: requests.post(f'{B}/partner/{path}', headers=H, json={'user': user, **kw})
ok(P(f'courses/{SK}/enroll', L).ok, 'شرکت‌کننده با نشانی دوره برداشت')
card = next(x for x in P('courses', L).json()['courses'] if x['id'] == cid)
ok(card['ended'] == past and card['workbooks'], 'کارت دوره با جلسه‌ها و دفترچه', card.get('ended'))
w = P(f'workbooks/{card["workbooks"][0]["id"]}', L).json()
ok(w['unlocked'] == max(1, past) and 'locks' not in w['data'] and 'master' not in w['data'], 'دفترچه: فقط جلسه‌های گذشته باز، بی کد', {'u': w.get('unlocked'), 'past': past})
tc = next(x for x in P('courses', {k: T[k] for k in ('mobile', 'firstName', 'lastName')}).json()['courses'] if x['id'] == cid)
ok(tc['role'] == 'TEACHER', 'استاد در همراه نقش استاد دارد', tc.get('role'))

print('۴. بار دوم')
r = S(title='دورهٔ راه‌اندازی (تازه)', lives={**lives, 'pastOk': True})
ok(r.ok and r.json()['lives'] == 0 and psql(f"select count(*) from events where course_id='{cid}'") == '6', 'جلسهٔ تکراری ساخته نشد', r.text[:300])
ok(psql(f"select title from courses where id='{cid}'") == 'دورهٔ راه‌اندازی (تازه)', 'نام دوره به‌روز شد')
print('۵. گزارش سرور')
ok(requests.post(f'{B}/partner/host', json={}).status_code == 401, 'گزارش سرور بی کلید پذیرفته نیست')
h = requests.post(f'{B}/partner/host', headers=H, json={}).json()
ok('bbb' in h and 'host' in h and 'load' in h, 'گزارش سرور: کلاس و سرور', h)
done()
