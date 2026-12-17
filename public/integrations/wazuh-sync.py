#!/usr/bin/env python3
"""IIM <- Wazuh sync. Reads all agents from the Wazuh API and updates the IIM inventory
(agent installed, last seen, OS, IP). Agents that are not in IIM yet are created, so you can spot unmanaged systems.
Usage:  python3 wazuh-sync.py --iim https://iim.example.com --iim-key iim_xxx \
            --wazuh https://wazuh.example.com:55000 --user wazuh-wui --password '***' [--insecure] [--no-create]
Run it daily with cron / Task Scheduler. Uses only the Python standard library."""
import argparse, base64, json, ssl, sys, urllib.request

def call(url, method='GET', headers=None, body=None, ctx=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers or {})
    with urllib.request.urlopen(req, context=ctx, timeout=60) as r:
        return r.read().decode()

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--iim', required=True); p.add_argument('--iim-key', required=True)
    p.add_argument('--wazuh', required=True); p.add_argument('--user', required=True); p.add_argument('--password', required=True)
    p.add_argument('--insecure', action='store_true', help='accept the self-signed Wazuh certificate')
    p.add_argument('--no-create', action='store_true', help='only update systems already in IIM')
    a = p.parse_args()
    ctx = ssl._create_unverified_context() if a.insecure else None
    basic = base64.b64encode(f'{a.user}:{a.password}'.encode()).decode()
    token = call(a.wazuh.rstrip('/') + '/security/user/authenticate?raw=true', 'POST', {'Authorization': 'Basic ' + basic}, ctx=ctx).strip()
    agents, offset = [], 0
    while True:
        d = json.loads(call(f"{a.wazuh.rstrip('/')}/agents?limit=500&offset={offset}&select=name,ip,os,status,lastKeepAlive", headers={'Authorization': 'Bearer ' + token}, ctx=ctx))['data']
        agents += d['affected_items']; offset += 500
        if offset >= d['total_affected_items']: break
    assets = []
    for g in agents:
        if g.get('id') == '000' or g.get('name') is None: continue  # 000 = the Wazuh manager itself
        os_ = g.get('os') or {}; osn = os_.get('name') or os_.get('platform') or ''
        win = 'windows' in osn.lower()
        t = 'Endpoint' if win and 'server' not in osn.lower() else 'Server'
        o = {'name': g['name'], 'type': t, 'agent': 'No' if g.get('status') == 'never_connected' else 'Yes'}
        if g.get('ip') and g['ip'] != 'any': o['ip'] = g['ip']
        if osn: o['os'] = osn.replace('Microsoft ', '')
        if os_.get('version'): o['osVer'] = str(os_['version'])
        ka = g.get('lastKeepAlive') or ''
        o['lastSeen'] = ka[:10] if ka and not ka.startswith('9999') else ''  # never connected -> not 'seen today'
        assets.append(o)
    res = json.loads(call(a.iim.rstrip('/') + '/api/v1/ingest', 'POST', {'Authorization': 'Bearer ' + a.iim_key, 'Content-Type': 'application/json'},
                          {'match': 'name', 'createMissing': not a.no_create, 'assets': assets}))
    print(f"Wazuh agents read: {len(assets)} -> IIM added={res['added']} updated={res['updated']} unchanged={res['unchanged']} skipped={res['skipped']}")

if __name__ == '__main__':
    try: main()
    except Exception as e: print('ERROR:', e, file=sys.stderr); sys.exit(1)
