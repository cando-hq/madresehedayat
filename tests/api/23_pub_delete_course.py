"""برگزارکننده دورهٔ خودش را پاک می‌کند (۱.۱۴.۰)؛ نه دورهٔ دیگری را، نه دوره‌ای که کنشگر دارد"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from lib import B, ok, done, j, psql, login, staff, wipe_users

PUB = '09125550141'
psql("delete from publishers where name='ناشر آزمون حذف'")
hq = staff()
p = j(hq.post(f'{B}/v2/admin/publishers', json={'name': 'ناشر آزمون حذف'}))
login(PUB, 'حذف', 'آزمایشی')
ok(hq.patch(f'{B}/v2/admin/publishers/{p["id"]}', json={'adminMobile': PUB}).ok, 'مدیر ناشر تعیین شد')
pub_s = login(PUB)

a = j(pub_s.post(f'{B}/v2/pub/courses', json={'title': 'دورهٔ پاک‌شدنی'}))
other = login('09125550142', 'دیگر', 'آزمایشی')
r = other.delete(f'{B}/v2/pub/courses/{a["id"]}'); ok(r.status_code in (401, 403), 'کاربر دیگر نمی‌تواند پاک کند', r.status_code)
r = pub_s.delete(f'{B}/v2/pub/courses/{a["id"]}'); ok(r.ok, 'دورهٔ خالی پاک شد', r.text)
ok(psql(f"select count(*) from courses where id='{a['id']}'") == '0', 'در پایگاه داده هم نیست')

b = j(pub_s.post(f'{B}/v2/pub/courses', json={'title': 'دورهٔ با کنشگر'}))
psql(f"update courses set status='PUBLISHED' where id='{b['id']}'")
uid = other.get(f'{B}/auth/me').json()['id']
psql(f"insert into enrollments (user_id, course_id) values ('{uid}', '{b['id']}')")
r = pub_s.delete(f'{B}/v2/pub/courses/{b["id"]}')
ok(r.status_code == 400 and 'کنشگر' in r.json().get('message', ''), 'دورهٔ کنشگردار پاک نمی‌شود', r.text)

psql(f"delete from courses where id='{b['id']}'"); psql(f"delete from publisher_admins where publisher_id='{p['id']}'"); psql(f"delete from publishers where id='{p['id']}'")
wipe_users(f"id in ('{uid}', '{pub_s.get(f'{B}/auth/me').json()['id']}')")
done()
