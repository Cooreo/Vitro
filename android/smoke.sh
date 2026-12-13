#!/bin/bash
set -euo pipefail
adb install -r Vitro-android.apk
adb shell am start -W -n com.vitro.shell/.MainActivity
sleep 6
adb shell pidof com.vitro.shell
mkdir -p docs/screenshots
python3 - <<'PY'
from xml.etree import ElementTree as ET
from subprocess import check_call, check_output
import re, time

def tree():
    check_call(['adb','shell','uiautomator','dump','/sdcard/vitro.xml'])
    return list(ET.fromstring(check_output(['adb','exec-out','cat','/sdcard/vitro.xml'])).iter('node'))

def tap(node):
    x,y,right,bottom = map(int,re.findall(r'\d+',node.get('bounds')))
    check_call(['adb','shell','input','tap',str((x+right)//2),str((y+bottom)//2)])

def capture(name):
    with open('docs/screenshots/android-' + name + '.png', 'wb') as image:
        check_call(['adb','exec-out','screencap','-p'], stdout=image)

nodes = tree()
assert any(n.get('class') == 'android.webkit.WebView' for n in nodes)
capture('header')
tap(next(n for n in nodes if n.get('content-desc') == 'Menu'))
menu = tree()
assert not any(n.get('text') == 'Check for updates' for n in menu)
capture('overflow')
tap(next(n for n in menu if n.get('text') == 'Search engine'))
options = tree()
assert any(n.get('text') == 'DuckDuckGo' and n.get('checked') == 'true' for n in options)
tap(next(n for n in options if n.get('text') == 'Wikipedia'))
time.sleep(1)
tap(next(n for n in nodes if n.get('class') == 'android.widget.EditText'))
PY
adb shell input text 'github.com'
adb shell input keyevent 66
sleep 6
adb shell pidof com.vitro.shell
adb shell uiautomator dump /sdcard/result.xml
adb pull /sdcard/result.xml .
grep -q 'https://github.com/' result.xml
