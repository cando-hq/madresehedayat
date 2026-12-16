"""آزمون (۱.۱۳.۵): تا قبولی، پاسخ درست و توضیح پرسش‌های غلط برنمی‌گردد؛ پس از قبولی همه نشان داده می‌شود"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from lib import B, ok, done, j, psql, login, wipe_users

s = login('09125550131', 'آزمون', 'پاسخ‌پنهان')
ok(s.post(f'{B}/courses/nojavan-1/enroll').ok, 'ثبت‌نام در دوره')
lid, content = psql("select l.id || '|' || l.content::text from lessons l join modules m on m.id=l.module_id join courses c on c.id=m.course_id where c.slug='nojavan-1' and l.type='QUIZ' order by l.is_final_quiz desc limit 1").split('|', 1)
qs = json.loads(content)['questions']
wrong = {q['id']: [next(o['id'] for o in q['options'] if o['id'] not in q['correct'])] for q in qs}
r = j(s.post(f'{B}/lessons/{lid}/quiz', json={'answers': wrong}))
ok(r.get('passed') is False, 'با پاسخ غلط قبول نشد', r)
ok(all(x['correct'] == [] and x['explain'] == '' for x in r['results']), 'پاسخ درست و توضیح پنهان ماند', r['results'])
right = {q['id']: q['correct'] for q in qs}
r = j(s.post(f'{B}/lessons/{lid}/quiz', json={'answers': right}))
ok(r.get('passed') is True and all(x['correct'] for x in r['results']), 'پس از قبولی پاسخ‌ها نشان داده شد', r)
wipe_users(f"id='{s.get(f'{B}/auth/me').json()['id']}'")
done()
