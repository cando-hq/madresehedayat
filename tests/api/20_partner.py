"""API شریک (۱.۱۳.۰): همراه قبس به‌جای کاربر، با کلید سرور‌به‌سرور
- کلید نادرست ۴۰۱؛ حساب مدرسه بی‌صدا ساخته می‌شود (partner=qabas، پیام‌رسان خاموش)
- برداشتن دوره، کارت دوره با جلسه‌های زنده، ورود به کلاس
- درس «دفترچه»: کد قفل‌ها و کد اصلی به شرکت‌کننده نمی‌رسد؛ جلسه‌ها با پایان کلاس‌ها باز می‌شود؛ استاد همه را می‌بیند
- جواب‌ها برای هر نفر جدا و رمزشده ذخیره می‌شود
"""
import os, sys, json
from datetime import datetime, timedelta, timezone
import requests
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from lib import B, ok, done, j, psql, login, staff, wipe_users

KEY = os.environ.get('PARTNER_KEY', 'test-partner-key-0123456789abcdef')
H = {'x-partner-key': KEY}
LEARN = {'mobile': '09128800071', 'firstName': 'زهرا', 'lastName': 'شریکی', 'gender': 'FEMALE'}
OTHER = {'mobile': '09128800072', 'firstName': 'مریم', 'lastName': 'شریکی', 'gender': 'FEMALE'}
TEACH_M = '09128800073'
wipe_users("last_name='شریکی'")
psql("delete from publishers where name='ناشر آزمون شریک'")
iso = lambda mins: (datetime.now(timezone.utc) + timedelta(minutes=mins)).isoformat()
P = lambda path, user, **kw: requests.post(f'{B}/partner/{path}', headers=H, json={'user': user, **kw})

print('۱. کلید و حساب بی‌صدا')
r = requests.post(f'{B}/partner/me', headers={'x-partner-key': 'wrong-key-wrong-key-wrong-key'}, json={'user': LEARN}); ok(r.status_code == 401, 'کلید نادرست پذیرفته نیست', r.status_code)
r = requests.post(f'{B}/partner/me', json={'user': LEARN}); ok(r.status_code == 401, 'بی کلید پذیرفته نیست', r.status_code)
r = P('me', {'mobile': '09128800079'}); ok(r.status_code == 400, 'کاربر تازه بی نام ساخته نمی‌شود', r.text[:200])
r = P('me', LEARN); ok(r.status_code in (200, 201), 'حساب ساخته شد', r.text[:200]); uid = r.json()['userId']
ok(psql(f"select partner||'/'||notify_messenger from users where id='{uid}'") == 'qabas/false', 'حساب از همراه است و پیام‌رسان مدرسه خاموش')
ok(P('me', LEARN).json()['userId'] == uid, 'بار دوم همان حساب')

print('۲. دوره با دفترچه و جلسه‌های زنده')
hq = staff()
p = j(hq.post(f'{B}/v2/admin/publishers', json={'name': 'ناشر آزمون شریک', 'adminMobile': TEACH_M}))
teach_s = login(TEACH_M, 'استاد', 'شریکی', gender='MALE')
c = j(teach_s.post(f'{B}/v2/pub/courses', json={'title': 'دورهٔ آزمون شریک'}))
cid = c['id']; full = j(teach_s.get(f'{B}/admin/courses/{cid}')); mid = full['modules'][0]['id']
wl = j(teach_s.post(f'{B}/admin/modules/{mid}/lessons', json={'title': 'دفترچهٔ تمرین', 'type': 'WORKBOOK'}))
data = {'format': 1, 'skills': [], 'master': 'MASTERCODE', 'locks': {'2': 'AAA', '3': 'BBB'},
        'sessions': [{'n': 1, 'title': 'یک'}, {'n': 2, 'title': 'دو'}, {'n': 3, 'title': 'سه'}]}
j(teach_s.patch(f'{B}/admin/courses/{cid}', json={'about': 'توضیح کافی برای دورهٔ آزمون شریک و دفترچه.', 'subtitle': 'در یک جمله'}))
r = teach_s.patch(f'{B}/admin/lessons/{wl["id"]}', json={'content': {'template': 'nope', 'data': data}}); r = teach_s.post(f'{B}/v2/pub/courses/{cid}/submit')
ok(r.status_code == 400 and any('دفترچه' in x or 'قالب' in x for x in r.json().get('problems', [])), 'قالب ناشناخته در بازبینی گرفته می‌شود', r.text[:300])
r = teach_s.patch(f'{B}/admin/lessons/{wl["id"]}', json={'content': {'template': 'ahsan-v1', 'data': {'sessions': [{'title': 'بی شماره'}]}}}); r = teach_s.post(f'{B}/v2/pub/courses/{cid}/submit')
ok(r.status_code == 400 and any('جلسه' in x for x in r.json().get('problems', [])), 'جلسهٔ بی شماره در بازبینی گرفته می‌شود', r.text[:300])
r = teach_s.patch(f'{B}/admin/lessons/{wl["id"]}', json={'content': {'template': 'ahsan-v1', 'data': data}}); ok(r.ok, 'دفترچه ذخیره شد', r.text[:200])
psql(f"update courses set status='PUBLISHED' where id='{cid}'")
lives = []
for i, (a, b) in enumerate([(-300, -240), (-200, -140), (60, 120)]):
    r = teach_s.post(f'{B}/v2/lives', json={'title': f'جلسهٔ {i+1}', 'startsAt': iso(200 + i), 'minutes': 60, 'audience': 'COURSE', 'courseId': cid})
    ok(r.status_code in (200, 201), f'جلسهٔ زندهٔ {i+1} ساخته شد', r.text[:200]); lid = r.json()['id']; lives.append(lid)
    psql(f"update events set starts_at=now()+interval '{a} minutes', ends_at=now()+interval '{b} minutes' where id='{lid}'")

print('۳. برداشتن و کارت دوره')
ok(not any(x['id'] == cid for x in P('courses', LEARN).json()['courses']), 'پیش از برداشتن در فهرست نیست')
r = P(f'courses/{cid}/enroll', LEARN); ok(r.status_code in (200, 201), 'دوره برداشته شد', r.text[:200])
lst = P('courses', LEARN).json(); cs = lst['courses']
card = next((x for x in cs if x['id'] == cid), None); ok(card is not None, 'کارت دوره آمد', lst)
ok(card['role'] == 'LEARNER' and [s['state'] for s in card['sessions']] == ['ENDED', 'ENDED', 'SOON'] and card['ended'] == 2, 'سه جلسه با وضعیت درست', card.get('sessions'))
ok(card['next'] and card['next']['n'] == 3 and card['workbooks'] and card['workbooks'][0]['id'] == wl['id'], 'جلسهٔ بعد و دفترچه در کارت', card)
up = requests.post(f'{B}/partner/upcoming', headers=H, json={'minutes': 90}).json()
lv = next((x for x in up.get('lives', []) if x['id'] == lives[2]), None)
ok(lv and lv['n'] == 3 and lv['course']['slug'] == card['slug'], 'یادآوری: جلسهٔ ۳ در ۹۰ دقیقهٔ آینده', up)
ms = [x['mobile'] for x in (lv or {}).get('to', [])]
ok(LEARN['mobile'] in ms and OTHER['mobile'] not in ms and TEACH_M not in ms, 'یادآوری فقط برای شرکت‌کنندهٔ همراه (نه بی‌دوره، نه کسی که از همراه نیامده)', ms)
ok(not any(x['id'] == lives[2] for x in requests.post(f'{B}/partner/upcoming', headers=H, json={'minutes': 30}).json()['lives']), 'یادآوری: در ۳۰ دقیقه نیست')
ok(requests.post(f'{B}/partner/upcoming', json={'minutes': 90}).status_code == 401, 'یادآوری بی کلید پذیرفته نیست')
r = P(f'lives/{lives[2]}/join', OTHER); ok(r.status_code == 403, 'کسی که دوره را ندارد وارد کلاس نمی‌شود', r.status_code)

print('۴. دفترچه')
w = P(f'workbooks/{wl["id"]}', LEARN).json()
ok(w['unlocked'] == 2 and w['role'] == 'LEARNER', 'دو جلسهٔ تمام‌شده باز است', {k: w.get(k) for k in ('unlocked', 'role')})
ok('master' not in w['data'] and 'locks' not in w['data'] and 'MASTERCODE' not in json.dumps(w, ensure_ascii=False), 'کد اصلی و کد قفل‌ها به شرکت‌کننده نرسید')
ok(w['state'] is None, 'هنوز جوابی نیست', w.get('state'))
st = {'done': {'1': True}, 'v': {'1-rewrite': 'جملهٔ من'}, 'five': ['نام محرمانه'], 'theme': 'light'}
r = P(f'workbooks/{wl["id"]}/state', LEARN, state=st); ok(r.status_code in (200, 201), 'جواب‌ها ذخیره شد', r.text[:200])
ok(P(f'workbooks/{wl["id"]}', LEARN).json()['state'] == st, 'بار دیگر همان جواب‌ها برگشت')
raw = psql(f"select data::text from lesson_progress where lesson_id='{wl['id']}' and user_id='{uid}'")
ok(raw and 'نام محرمانه' not in raw and 'جملهٔ من' not in raw, 'در پایگاه رمزشده است', raw[:120])
ok(P(f'workbooks/{wl["id"]}', OTHER).status_code == 403, 'کسی که دوره را ندارد دفترچه را نمی‌بیند')
r = P(f'workbooks/{wl["id"]}/state', LEARN, state={'big': 'x' * 210000}); ok(r.status_code in (400, 413), 'جواب بیش از اندازه پذیرفته نیست', r.status_code)

print('۵. استاد')
T = {'mobile': TEACH_M, 'firstName': 'استاد', 'lastName': 'شریکی'}
lst = P('courses', T).json(); cs = lst['courses']
tc = next((x for x in cs if x['id'] == cid), None); ok(tc and tc['role'] == 'TEACHER', 'استاد دوره را با نقش استاد می‌بیند', lst)
tw = P(f'workbooks/{wl["id"]}', T).json()
ok(tw['unlocked'] == 3 and tw['data'].get('master') == 'MASTERCODE', 'استاد همهٔ جلسه‌ها و کدها را دارد', {k: tw.get(k) for k in ('unlocked', 'role')})
r = P(f'lives/{lives[2]}/join', T); ok(r.status_code in (200, 201) and 'url' in r.json(), 'استاد وارد کلاس می‌شود', r.text[:200])

print('۶. درس دفترچه در مدرسه به شرکت‌کننده کد نمی‌دهد')
learner_s = login(LEARN['mobile'])
r = learner_s.get(f'{B}/courses/{full["slug"]}') if full.get('slug') else None
if r is not None and r.ok: ok('MASTERCODE' not in r.text, 'صفحهٔ دوره کد اصلی ندارد')

print('۷. امضای Ed25519 (بی کلید مشترک)')
import subprocess, time
PEM = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'partner_test_ed25519.pem')
def signed(path, body, name='qabas-signed', ts=None, tamper=False):
    ts = str(ts or int(time.time() * 1000)); raw = json.dumps(body, ensure_ascii=False, separators=(',', ':'))
    msg = ts + '\n' + path + '\n' + raw
    sig = subprocess.run(['node', '-e', "const c=require('crypto'),f=require('fs');process.stdout.write(c.sign(null,Buffer.from(process.argv[2]),f.readFileSync(process.argv[1])).toString('base64'))", PEM, msg], capture_output=True, text=True, check=True).stdout
    if tamper: raw = raw.replace('09', '08', 1)
    return requests.post(f'{B}/partner/{path}', data=raw.encode(), headers={'content-type': 'application/json', 'x-partner': name, 'x-partner-ts': ts, 'x-partner-sig': sig})
r = signed('ping', {}); ok(r.status_code == 200 and r.json().get('partner') == 'qabas-signed', 'ping با امضا', r.text[:200])
r = signed('me', {'user': LEARN}); ok(r.status_code == 200 and r.json().get('userId'), 'درخواست کاربر با امضا', r.text[:200])
r = signed('me', {'user': LEARN}, tamper=True); ok(r.status_code == 401, 'بدنهٔ دست‌خورده پذیرفته نیست', r.status_code)
r = signed('ping', {}, ts=int(time.time() * 1000) - 10 * 60_000); ok(r.status_code == 401, 'امضای کهنه پذیرفته نیست', r.status_code)
r = signed('ping', {}, name='qabas'); ok(r.status_code == 401, 'شریک بی کلید عمومی پذیرفته نیست', r.status_code)

for lid in lives: psql(f"delete from events where id='{lid}'")
psql(f"delete from courses where id='{cid}'"); psql(f"delete from publisher_admins where publisher_id='{p['id']}'"); psql(f"delete from publishers where id='{p['id']}'")
wipe_users("last_name='شریکی'")
done()
