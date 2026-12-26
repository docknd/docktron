#!/usr/bin/env python3
"""Fail CI if any HUD invoke / Kotlin @Command is not registered in
android/src-tauri/build.rs and allowed in capabilities/default.json.
v1.1.0 shipped with docktronextra + new voice commands unregistered:
'Plugin not found' in Settings and a fake mic-permission-denied loop."""
import json, re, sys
from pathlib import Path
R = Path(__file__).resolve().parent.parent
build = (R / 'android/src-tauri/build.rs').read_text()
caps = json.loads((R / 'android/src-tauri/capabilities/default.json').read_text())['permissions']
registered = {}
for chunk in build.split('.plugin(')[1:]:
    m = re.match(r'\s*"([a-z]+)"', chunk)
    if m: registered[m.group(1)] = set(re.findall(r'"([A-Za-z]+)"', chunk.split(']))')[0])) - {m.group(1)}
errors = []
for name in registered:
    if f'{name}:default' not in caps:
        errors.append(f'capability missing {name}:default')
# Kotlin commands -> plugin by file name
for kt in (R / 'android/src-tauri/gen/android/app/src/main/java/com/ultron/phone').glob('*Plugin.kt'):
    plugin = 'docktron' + kt.stem.replace('Plugin', '').lower()
    plugin = {'docktronnotification': 'docktronnotify'}.get(plugin, plugin)
    for cmd in re.findall(r'@Command\s*\n\s*fun (\w+)', kt.read_text()):
        if cmd not in registered.get(plugin, set()):
            errors.append(f'{kt.name}: {plugin}|{cmd} not in build.rs')
# HUD invokes
for src in list((R / 'frontend/src/hud').glob('*.tsx')) + [R / 'frontend/src/main.tsx']:
    for plugin, cmd in re.findall(r'plugin:([a-z]+)\|([A-Za-z]+)', src.read_text()):
        if cmd not in registered.get(plugin, set()):
            errors.append(f'{src.name}: {plugin}|{cmd} invoked but not registered')
if errors:
    print('PLUGIN AUDIT FAILED:'); [print(' -', e) for e in sorted(set(errors))]; sys.exit(1)
print(f'Plugin audit OK: {sum(len(v) for v in registered.values())} commands across {len(registered)} plugins, all allowed.')
