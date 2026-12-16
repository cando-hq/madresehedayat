"""فرم بارگذاری دوره در موبایل (۱.۱۲): مدت با رقم فارسی و ثانیه، جملهٔ معرفی بی بیرون آمدن از کادر، درس‌گفتار.
عکس‌ها در tests/ui/out/course_form/"""
import asyncio, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.async_api import async_playwright
from common import BASE, login, out, psql
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from lib import B, ok, done, j, staff, login as api_login, wipe_users

O = out('course_form')
PUB = '09128800051'


async def main():
    psql("delete from publisher_admins where publisher_id in (select id from publishers where name='گروه فرم موبایل')")
    psql("delete from publishers where name='گروه فرم موبایل'")
    hq = staff()
    p = j(hq.post(f'{B}/v2/admin/publishers', json={'name': 'گروه فرم موبایل'}))
    api_login(PUB, 'فرم', 'موبایلی')
    ok(hq.patch(f'{B}/v2/admin/publishers/{p["id"]}', json={'adminMobile': PUB}).ok, 'مدیر گروه تعیین شد')
    async with async_playwright() as pw:
        b = await pw.chromium.launch()
        page = await login(b, PUB)
        await page.set_viewport_size({'width': 390, 'height': 844})
        errs = []; page.on('pageerror', lambda e: errs.append(str(e)))

        print('۱. درس‌گفتار تازه')
        await page.goto(f'{BASE}/pub'); await page.click('text=دوره یا درس‌گفتار تازه')
        await page.click('[role=radio]:has-text("درس‌گفتار")')
        await page.fill('label:has-text("عنوان") input', 'درس‌گفتار موبایلی')
        await page.click('button:has-text("بساز")')
        await page.wait_for_selector('input[aria-label="معرفی کوتاه دوره"]')
        cid = page.url.rstrip('/').split('/')[-1]
        ok(psql(f"select kind from courses where id='{cid}'").strip() == 'LECTURE', 'گونهٔ درس‌گفتار ذخیره شد')

        print('۲. جملهٔ معرفی بی بیرون آمدن از کادر')
        await page.fill('input[aria-label="معرفی کوتاه دوره"]', 'یک جملهٔ معرفی')
        await page.wait_for_timeout(2500)
        ok(psql(f"select subtitle from courses where id='{cid}'").strip() == 'یک جملهٔ معرفی', 'جمله با خود نوشتن ذخیره شد')
        await page.reload(); await page.wait_for_selector('input[aria-label="معرفی کوتاه دوره"]')
        ok(await page.input_value('input[aria-label="معرفی کوتاه دوره"]') == 'یک جملهٔ معرفی', 'پس از بارگذاری دوباره هم هست')

        print('۳. مدت با رقم فارسی: ۱ دقیقه و ۳۰ ثانیه')
        mid = psql(f"select id from modules where course_id='{cid}' limit 1").strip()
        s = api_login(PUB)
        l = j(s.post(f'{B}/admin/modules/{mid}/lessons', json={'title': 'جلسهٔ یک', 'type': 'VIDEO'}))
        await page.reload(); await page.click('text=جلسهٔ یک')
        await page.wait_for_selector('#lm')
        ok(await page.get_attribute('#lm', 'inputmode') == 'numeric', 'صفحه‌کلید عددی در موبایل')
        await page.fill('#lm', '۱'); await page.fill('#ls', '۳۰')
        ok(await page.input_value('#lm') == '۱' and await page.input_value('#ls') == '۳۰', 'رقم فارسی در کادر ماند')
        await page.screenshot(path=O + '1-duration.png', full_page=True)
        await page.click('button:has-text("ذخیره")')
        await page.wait_for_timeout(1500)
        ok(psql(f"select duration_sec from lessons where id='{l['id']}'").strip() == '90', 'مدت ۹۰ ثانیه ذخیره شد')

        print('۴. «بفرست برای بازبینی» در فهرست، برای درس‌گفتار ناقص')
        await page.goto(f'{BASE}/pub'); await page.wait_for_selector('text=درس‌گفتار موبایلی')
        row = page.locator('div.flex', has=page.locator('b:has-text("درس‌گفتار موبایلی")')).last
        await row.locator('button:has-text("بفرست برای بازبینی")').click()
        await page.wait_for_selector('text=هنوز نمی‌شود فرستاد')
        await page.wait_for_url(f'**/pub/courses/{cid}')
        ok(True, 'پیام کمبود آمد و ویرایشگر همان دوره باز شد')
        ok(not errs, 'خطای صفحه نبود', errs)
        await b.close()
    psql(f"delete from courses where id='{cid}'"); psql(f"delete from publisher_admins where publisher_id='{p['id']}'"); psql(f"delete from publishers where id='{p['id']}'")
    wipe_users("last_name='موبایلی'")
    done()

asyncio.run(main())
