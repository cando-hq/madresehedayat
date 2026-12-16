"""بازخورد برگزارکننده‌ها (۱.۱۲.۰): مدت با ثانیه، درس‌گفتار، و دورهٔ گواهی‌دار که آزمون دارد ولی «آزمون پایانی» نخورده"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from lib import B, ok, done, j, psql, login, staff, wipe_users

PUB_MOBILE = '09125550111'
psql("delete from publishers where name='ناشر آزمون فرم'")
hq = staff()
p = j(hq.post(f'{B}/v2/admin/publishers', json={'name': 'ناشر آزمون فرم'}))
login(PUB_MOBILE, 'فرم', 'آزمایشی')
r = hq.patch(f'{B}/v2/admin/publishers/{p["id"]}', json={'adminMobile': PUB_MOBILE}); ok(r.ok, 'مدیر ناشر تعیین شد', r.text)
pub_s = login(PUB_MOBILE)

def course(title):
    c = j(pub_s.post(f'{B}/v2/pub/courses', json={'title': title}))
    j(pub_s.patch(f'{B}/admin/courses/{c["id"]}', json={'about': 'توضیح کافی برای دورهٔ آزمون فرم بارگذاری.', 'hasCertificate': True, 'subtitle': 'در یک جمله'}))
    full = j(pub_s.get(f'{B}/admin/courses/{c["id"]}'))
    mid = full['modules'][0]['id']
    v = j(pub_s.post(f'{B}/admin/modules/{mid}/lessons', json={'title': 'ویدیو', 'type': 'VIDEO'}))
    j(pub_s.patch(f'{B}/admin/lessons/{v["id"]}', json={'content': {'provider': 'aparat', 'aparatHash': 'abc12'}, 'durationSec': 90}))
    return c['id'], mid, v['id']

# مدت ۱ دقیقه و ۳۰ ثانیه ذخیره می‌شود
cid, mid, vid = course('دورهٔ فرم یک')
full = j(pub_s.get(f'{B}/admin/courses/{cid}'))
ok(full['modules'][0]['lessons'][0]['durationSec'] == 90, 'مدت با ثانیه (۹۰) ذخیره شد', full['modules'][0]['lessons'][0]['durationSec'])
ok(full['subtitle'] == 'در یک جمله', 'جملهٔ معرفی ذخیره شد', full['subtitle'])

# گواهی‌دار بی آزمون: پیام روشن
r = pub_s.post(f'{B}/v2/pub/courses/{cid}/submit')
ok(r.status_code == 400 and any('یک «آزمون» به آخر دوره اضافه کن' in x for x in r.json().get('problems', [])), 'بی آزمون: راهنمای افزودن آزمون', r.text)

# دو آزمون، هیچ‌کدام «پایانی» نخورده: فرستادن پذیرفته و آخرین آزمون پایانی می‌شود
quiz = {'questions': [{'id': 'q1', 'kind': 'single', 'text': 'پرسش؟', 'options': [{'id': 'a', 'text': 'یک'}, {'id': 'b', 'text': 'دو'}], 'correct': ['a'], 'explain': 'چون'}]}
q1 = j(pub_s.post(f'{B}/admin/modules/{mid}/lessons', json={'title': 'آزمون میانه', 'type': 'QUIZ'}))
j(pub_s.patch(f'{B}/admin/lessons/{q1["id"]}', json={'content': quiz}))
q2 = j(pub_s.post(f'{B}/admin/modules/{mid}/lessons', json={'title': 'آزمون آخر', 'type': 'QUIZ'}))
j(pub_s.patch(f'{B}/admin/lessons/{q2["id"]}', json={'content': quiz}))
r = pub_s.post(f'{B}/v2/pub/courses/{cid}/submit'); ok(r.ok, 'آزمون دارد، پس برای بازبینی رفت', r.text)
full = j(pub_s.get(f'{B}/admin/courses/{cid}'))
fin = {l['title']: l['isFinalQuiz'] for l in full['modules'][0]['lessons'] if l['type'] == 'QUIZ'}
ok(fin == {'آزمون میانه': False, 'آزمون آخر': True}, 'آخرین آزمون خودش آزمون پایانی شد', fin)

# آزمون جزو «تعداد درس» نیست و جدا شمرده می‌شود (۱.۱۳.۳)
row = next(c for c in j(pub_s.get(f'{B}/v2/pub'))['courses'] if c['id'] == cid)
ok(row['lessonCount'] == 1 and row['quizCount'] == 2, 'محتوای ما: ۱ درس + ۲ آزمون', row)
row = next(c for c in j(hq.get(f'{B}/admin/courses')) if c['id'] == cid)
ok(row['lessonCount'] == 1 and row['quizCount'] == 2, 'فهرست ستاد: ۱ درس + ۲ آزمون', row)

# درس‌گفتار: برچسب روی همان دوره
lc = j(pub_s.post(f'{B}/v2/pub/courses', json={'title': 'درس‌گفتار آزمون', 'kind': 'LECTURE'}))
ok(j(pub_s.get(f'{B}/admin/courses/{lc["id"]}')).get('kind') == 'LECTURE', 'درس‌گفتار ساخته شد', lc)
mine = {c['id']: c.get('kind') for c in j(pub_s.get(f'{B}/v2/pub')).get('courses', [])}
ok(mine.get(lc['id']) == 'LECTURE' and mine.get(cid) == 'COURSE', 'گونه در فهرست «محتوای ما» آمد', mine)
r = pub_s.patch(f'{B}/admin/courses/{cid}', json={'kind': 'LECTURE'}); ok(r.ok and j(pub_s.get(f'{B}/admin/courses/{cid}'))['kind'] == 'LECTURE', 'گونه در تنظیمات عوض می‌شود', r.text)
r = pub_s.patch(f'{B}/admin/courses/{cid}', json={'kind': 'X'}); ok(r.status_code == 400, 'گونهٔ نامعتبر پذیرفته نمی‌شود', r.status_code)
psql(f"delete from courses where id='{lc['id']}'")
psql(f"delete from courses where id='{cid}'"); psql(f"delete from publisher_admins where publisher_id='{p['id']}'"); psql(f"delete from publishers where id='{p['id']}'")
wipe_users(f"id='{pub_s.get(f'{B}/auth/me').json()['id']}'")
done()
