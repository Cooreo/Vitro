#!/bin/bash
set -euo pipefail
adb install -r Vitro-android.apk
adb shell am start -W -n com.vitro.shell/.MainActivity
sleep 6
adb shell pidof com.vitro.shell
adb shell uiautomator dump /sdcard/vitro.xml
adb pull /sdcard/vitro.xml .
adb exec-out screencap -p > phone.png
python3 - <<'PY'
from xml.etree import ElementTree as ET
from subprocess import check_call
import re
nodes = list(ET.parse('vitro.xml').iter('node'))
for n in nodes:
    print(n.get('class'),n.get('text'),n.get('content-desc'))
assert any(n.get('class') == 'android.webkit.WebView' for n in nodes)
address = next(n for n in nodes if n.get('class') == 'android.widget.EditText')
x,y,right,bottom = map(int,re.findall(r'\d+',address.get('bounds')))
check_call(['adb','shell','input','tap',str((x+right)//2),str((y+bottom)//2)])
PY
adb shell input text 'github.com'
adb shell input keyevent 66
sleep 6
adb shell pidof com.vitro.shell
adb shell uiautomator dump /sdcard/result.xml
adb pull /sdcard/result.xml .
grep -q 'https://github.com/' result.xml
