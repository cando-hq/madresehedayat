#!/usr/bin/env bash
# مدرسهٔ هدایت — گزارش فقط‌خواندنی سرور برای ستاد و همراه قبس (۱.۱۳.۶)
# هر بار اجرای deploy/auto-update.sh (هر ۳ دقیقه) اگر گزارش کهنه‌تر از ۵ دقیقه بود، این را صدا می‌زند.
# فقط شمار و وضعیت می‌نویسد: هسته، حافظه، دیسک، بار، وضعیت کانتینرهای کلاس (BigBlueButton) و چند تنظیم بی‌خطر کلاس.
# هیچ رمز، کلید، نشانی یا دادهٔ کاربری خوانده یا نوشته نمی‌شود. خروجی: .auto-update/hostinfo/host.json (فقط‌خواندنی در API)
set -uo pipefail
export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
cd "$(dirname "$0")/.."
OUT=".auto-update/hostinfo"; mkdir -p "$OUT"
js() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\000-\037'; }
num() { printf '%s' "${1:-0}" | tr -cd '0-9.'; }

CORES="$(nproc 2>/dev/null || echo 0)"
MEM_T="$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo 2>/dev/null)"
MEM_A="$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo 2>/dev/null)"
LOAD="$(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null)"
UP="$(awk '{print int($1/3600)}' /proc/uptime 2>/dev/null)"
disk() { df -Pm "$1" 2>/dev/null | awk 'NR==2{print $2" "$4}'; }
read -r D_T D_F <<<"$(disk /)"
BBBDIR=""; for d in /var/bigbluebutton "$HOME/bbb-docker/data" /root/bbb-docker/data; do [ -d "$d" ] && BBBDIR="$d" && break; done
read -r R_T R_F <<<"$( [ -n "$BBBDIR" ] && disk "$BBBDIR" || echo "0 0")"

# کانتینرهای کلاس: فقط نام و وضعیت
CONT="$(docker ps -a --format '{{.Names}}|{{.Status}}' 2>/dev/null | grep -iE 'bbb|bigblue|greenlight|freeswitch|kurento|webrtc|etherpad|nginx' | head -30)"
CJ=""; while IFS='|' read -r n s; do [ -z "$n" ] && continue; CJ="$CJ{\"name\":\"$(js "$n")\",\"status\":\"$(js "$s")\"},"; done <<<"$CONT"
# تنظیم‌های بی‌خطر کلاس (فقط کلیدهای نام‌برده؛ رمز هرگز)
KEYS='defaultMaxUsers|webcamsOnlyForModerator|maxNumPages|defaultMeetingDuration|disableRecordingDefault|autoStartRecording|allowStartStopRecording|muteOnStart|defaultMaxUsers'
WEB="$(docker ps --format '{{.Names}}' 2>/dev/null | grep -iE 'bbb-web|bbb_web|bigbluebutton-web' | head -1)"
SET=""
if [ -n "$WEB" ]; then
  SET="$(docker exec "$WEB" sh -c 'cat /etc/bigbluebutton/bbb-web.properties /usr/share/bbb-web/WEB-INF/classes/bigbluebutton.properties 2>/dev/null' 2>/dev/null | grep -E "^($KEYS)=" | head -20)"
elif [ -f /usr/share/bbb-web/WEB-INF/classes/bigbluebutton.properties ]; then
  SET="$(cat /etc/bigbluebutton/bbb-web.properties /usr/share/bbb-web/WEB-INF/classes/bigbluebutton.properties 2>/dev/null | grep -E "^($KEYS)=" | head -20)"
fi
SJ=""; while IFS='=' read -r k v; do [ -z "$k" ] && continue; SJ="$SJ{\"key\":\"$(js "$k")\",\"value\":\"$(js "$v")\"},"; done <<<"$SET"
# ضبط‌های روی دیسک (فقط شمار)
RECN=0; for d in /var/bigbluebutton/published/presentation "$BBBDIR/bigbluebutton/published/presentation"; do [ -d "$d" ] && RECN="$(ls -1 "$d" 2>/dev/null | wc -l)" && break; done

cat > "$OUT/host.json.tmp" <<EOF
{"at":"$(date -u +%FT%TZ)","cores":$(num "$CORES"),"memMB":$(num "$MEM_T"),"memFreeMB":$(num "$MEM_A"),"load":"$(js "$LOAD")","uptimeH":$(num "$UP"),
"diskMB":$(num "$D_T"),"diskFreeMB":$(num "$D_F"),"bbbDir":"$(js "$BBBDIR")","bbbDiskMB":$(num "$R_T"),"bbbDiskFreeMB":$(num "$R_F"),"recordings":$(num "$RECN"),
"bbbWeb":"$(js "$WEB")","containers":[${CJ%,}],"settings":[${SJ%,}]}
EOF
mv "$OUT/host.json.tmp" "$OUT/host.json"
