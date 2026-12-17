// IIM - IT Infra Manager: multi-tenant server (Express + SQLite)
const fs = require('fs'), path = require('path');
try { fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const ENVF = ['.env', 'IIM.env', '.env.txt'].map(f => path.join(__dirname, f)).find(f => fs.existsSync(f));
if (ENVF) try { fs.readFileSync(ENVF, 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
console.log(ENVF ? 'Settings loaded from ' + path.basename(ENVF) : 'No settings file found - using defaults (this is fine)');
const express = require('express'), { DatabaseSync } = require('node:sqlite'), bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'), crypto = require('crypto');
const PORT = process.env.PORT || 3000, DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const DOMAIN = (process.env.ALLOWED_EMAIL_DOMAIN || '').toLowerCase().replace(/^@/, ''), SECURE = String(process.env.COOKIE_SECURE) === 'true';
const { health } = require('./public/health.js');
fs.mkdirSync(DATA, { recursive: true });
let SECRET = process.env.JWT_SECRET;
if (!SECRET) { const f = path.join(DATA, '.secret'); SECRET = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : (() => { const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, s); return s; })(); }
const db = new DatabaseSync(path.join(DATA, 'inventory.db')); db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
const txn = fn => () => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', created INTEGER);
CREATE TABLE IF NOT EXISTS tenants(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, created INTEGER);
CREATE TABLE IF NOT EXISTS memberships(user_id INTEGER NOT NULL, tenant_id INTEGER NOT NULL, role TEXT NOT NULL, PRIMARY KEY(user_id, tenant_id));
CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT); INSERT OR IGNORE INTO meta VALUES('ver','1');
CREATE TABLE IF NOT EXISTS api_keys(id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, name TEXT, prefix TEXT, hash TEXT UNIQUE NOT NULL, scope TEXT NOT NULL DEFAULT 'read', created INTEGER, created_by TEXT, last_used INTEGER);
CREATE TABLE IF NOT EXISTS webhooks(id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, name TEXT, url TEXT NOT NULL, format TEXT DEFAULT 'json', events TEXT, secret TEXT, active INTEGER DEFAULT 1, last_status TEXT, last_at INTEGER);
CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL, title TEXT NOT NULL, username TEXT, url TEXT, asset_id TEXT, secret_enc TEXT NOT NULL, notes_enc TEXT, created_by INTEGER, created INTEGER, updated INTEGER, updated_by TEXT);
CREATE TABLE IF NOT EXISTS vault_access(vault_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(vault_id, user_id));
CREATE TABLE IF NOT EXISTS vault_log(id INTEGER PRIMARY KEY, vault_id INTEGER NOT NULL, user_name TEXT, action TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created INTEGER, last_seen INTEGER, expires INTEGER, ip TEXT, ua TEXT, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, actor TEXT, action TEXT NOT NULL, target TEXT, detail TEXT, ip TEXT);
CREATE TABLE IF NOT EXISTS notif_state(user_id INTEGER PRIMARY KEY, last_id INTEGER NOT NULL DEFAULT 0);`);
if (!db.prepare('PRAGMA table_info(assets)').all().some(c => c.name === 'tenant_id')) db.exec('ALTER TABLE assets ADD COLUMN tenant_id INTEGER');
{ const uc = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!uc.includes('monitor')) db.exec('ALTER TABLE users ADD COLUMN monitor INTEGER NOT NULL DEFAULT 0');
  if (!uc.includes('disabled')) db.exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0'); }
db.exec('CREATE INDEX IF NOT EXISTS ix_assets_tenant ON assets(tenant_id); CREATE INDEX IF NOT EXISTS ix_audit_action ON audit_log(action, target); CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id)');
if (db.prepare('SELECT COUNT(*) c FROM assets WHERE tenant_id IS NULL').get().c) { // upgrade from single-tenant version
  db.prepare("INSERT OR IGNORE INTO tenants(name,created) VALUES('Default client',?)").run(Date.now()); const tid = db.prepare("SELECT id FROM tenants WHERE name='Default client'").get().id;
  db.prepare('UPDATE assets SET tenant_id=? WHERE tenant_id IS NULL').run(tid);
  db.prepare("SELECT id FROM users WHERE role='user'").all().forEach(u => db.prepare('INSERT OR IGNORE INTO memberships VALUES(?,?,?)').run(u.id, tid, 'user'));
}
db.exec("UPDATE users SET role='super' WHERE role='admin'; UPDATE users SET role='member' WHERE role='user'");
const bump = () => db.prepare("UPDATE meta SET v=CAST(v AS INTEGER)+1 WHERE k='ver'").run();
const userCount = () => db.prepare('SELECT COUNT(*) c FROM users').get().c;
let SETUP_CODE = null;
if (!userCount()) {
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
    db.prepare('INSERT INTO users(email,name,hash,role,created) VALUES(?,?,?,?,?)').run(email, 'Super Admin', bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10), 'super', Date.now());
    console.log('First start: admin account created from your settings file -> ' + email);
  } else {
    SETUP_CODE = String(crypto.randomInt(100000, 1000000));
    console.log('\n==========================================================\n  FIRST-TIME SETUP\n  Open http://localhost:' + PORT + ' in your browser and create your admin account.\n  (Only if you open it from a DIFFERENT computer, enter this setup code: ' + SETUP_CODE + ')\n==========================================================\n');
  }
}
const T = ['Server', 'Endpoint', 'Firewall', 'Mobile', 'Storage / Other', 'License'];
const F = [['name', 'Name'], ['type', 'Type'], ['fqdn', 'FQDN / DNS'], ['ip', 'IP Address'], ['os', 'Operating System'], ['osVer', 'OS Version'], ['crit', 'Criticality'], ['avail', 'Availability'], ['role', 'Application / Services'], ['risk', 'OS Risk Status'], ['agent', 'Wazuh Agent'], ['location', 'Location'], ['model', 'Model'], ['serial', 'Serial No'], ['expiry', 'Support / Licence Expiry'], ['fw', 'Current Firmware'], ['fwAvail', 'Available Firmware'], ['owner', 'Users / Owners'], ['admin', 'Admins'], ['links', 'WAN Links'], ['lastSeen', 'Last Seen'], ['status', 'Status'], ['purchased', 'Purchase Date'], ['warranty', 'Warranty Expiry'], ['tags', 'Tags'], ['notes', 'Notes']];
const clean = o => { const r = {}; for (const [k] of F) if (o[k] !== undefined && o[k] !== null) r[k] = String(o[k]).trim().slice(0, 2000); if (r.type && !T.includes(r.type)) r.type = 'Server'; return r; };
const diff = (o, n) => F.filter(([k]) => String(o[k] || '') !== String(n[k] || '')).map(([k, l]) => `${l}: ${o[k] || '-'} \u2192 ${n[k] || '-'}`);
const put = (a, tid) => db.prepare('INSERT INTO assets(id,tenant_id,data,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated=excluded.updated').run(a.id, tid, JSON.stringify(a), Date.now());
const addHist = (a, by, c) => { a.hist = [...(a.hist || []), { t: Date.now(), by, c }].slice(-40); };
const who = u => u.name || u.email;
const cleanIp = ip => String(ip || '').replace(/^::ffff:/, '');
function audit(actor, action, target, detail, ip) { const r = db.prepare('INSERT INTO audit_log(ts,actor,action,target,detail,ip) VALUES(?,?,?,?,?,?)').run(Date.now(), String(actor || ''), action, String(target || '').slice(0, 160), String(detail || '').slice(0, 300), cleanIp(ip)); if (r.lastInsertRowid % 500 === 0) db.prepare('DELETE FROM audit_log WHERE id < ?').run(r.lastInsertRowid - 20000); }
const revokeUser = id => db.prepare('UPDATE sessions SET revoked=1 WHERE user_id=? AND revoked=0').run(id);
const memSummary = id => db.prepare('SELECT t.name,m.role FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=?').all(id).map(x => x.name + ': ' + x.role).join(', ') || 'no client access';
const tenantsFor = u => u.role === 'super' ? db.prepare('SELECT id,name FROM tenants ORDER BY name').all().map(t => ({ ...t, role: 'admin' })) : db.prepare('SELECT t.id,t.name,m.role FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? ORDER BY t.name').all(u.id);
const perm = (u, tid) => u.role === 'super' ? 'admin' : (db.prepare('SELECT role FROM memberships WHERE user_id=? AND tenant_id=?').get(u.id, tid) || {}).role || null;
const need = (u, tid, w) => { const p = perm(u, +tid); if (!p || (w && p !== 'admin')) { const e = new Error(p ? 'You have read-only access to this client' : 'No access to this client'); e.code = 403; throw e; } return +tid; };
const rowsFor = ids => ids.length ? db.prepare(`SELECT tenant_id,data FROM assets WHERE tenant_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map(r => ({ ...JSON.parse(r.data), tenantId: r.tenant_id })) : [];
const getAsset = id => { const r = db.prepare('SELECT tenant_id,data FROM assets WHERE id=?').get(id); if (!r) throw new Error('Asset not found'); return { a: JSON.parse(r.data), tid: r.tenant_id }; };

const EVENTS = ['asset.created', 'asset.updated', 'asset.deleted', 'asset.outdated', 'inventory.synced'];
async function sendHook(h, event, a, extra) {
  const t = db.prepare('SELECT name FROM tenants WHERE id=?').get(h.tenant_id) || {}, hh = a ? health(a) : null;
  const payload = { event, client: t.name, time: new Date().toISOString(), ...(a ? { asset: { id: a.id, name: a.name, type: a.type, ip: a.ip, os: a.os, osVer: a.osVer, health: hh.l, reasons: hh.why } } : {}), ...(extra || {}) };
  const text = `[IIM] ${t.name}: ` + (event === 'inventory.synced' ? `inventory synced (${extra.added} added, ${extra.updated} updated, ${extra.newly_outdated} newly outdated${extra.newly_outdated_names && extra.newly_outdated_names.length ? ': ' + extra.newly_outdated_names.join(', ') : ''})` : event === 'test' ? 'test message from IIM' : `${event.replace('asset.', 'asset ')} - ${a.name} (${a.type})` + (hh && hh.why.length ? ' - ' + hh.why.join('; ') : ''));
  const body = JSON.stringify(h.format === 'slack' ? { text } : payload), headers = { 'Content-Type': 'application/json' };
  if (h.secret) headers['X-IIM-Signature'] = 'sha256=' + crypto.createHmac('sha256', h.secret).update(body).digest('hex');
  let st; try { const r = await fetch(h.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(8000) }); st = 'HTTP ' + r.status; } catch (e) { st = 'Error: ' + ((e.cause && e.cause.code) || e.message); }
  db.prepare('UPDATE webhooks SET last_status=?, last_at=? WHERE id=?').run(st, Date.now(), h.id); return st;
}
function emit(tid, event, a, extra) { try { db.prepare('SELECT * FROM webhooks WHERE tenant_id=? AND active=1').all(tid).filter(h => (h.events || '').split(',').includes(event)).forEach(h => sendHook(h, event, a, extra).catch(() => {})); } catch (e) {} }
function emitChange(tid, old, nn) { emit(tid, 'asset.updated', nn); if (health(old).l !== 'red' && health(nn).l === 'red') emit(tid, 'asset.outdated', nn); }

const app = express(); app.disable('x-powered-by'); if (String(process.env.TRUST_PROXY) === 'true') app.set('trust proxy', 1); app.use(express.json({ limit: '25mb' }));
const cookie = (req, n) => ((req.headers.cookie || '').split(/;\s*/).find(x => x.startsWith(n + '=')) || '').slice(n.length + 1);
const fails = new Map();
const lastTouch = new Map();
const auth = (req, res, next) => {
  try {
    const p = jwt.verify(cookie(req, 'tok'), SECRET); if (!p.sid) throw 0;
    const sn = db.prepare('SELECT user_id,revoked,expires FROM sessions WHERE id=?').get(p.sid); if (!sn || sn.revoked || sn.expires < Date.now() || sn.user_id !== p.id) throw 0;
    const u = db.prepare('SELECT id,email,name,role,monitor,disabled FROM users WHERE id=?').get(p.id); if (!u || u.disabled) throw 0;
    const now = Date.now(); if (now - (lastTouch.get(p.sid) || 0) > 20000) { lastTouch.set(p.sid, now); db.prepare('UPDATE sessions SET last_seen=? WHERE id=?').run(now, p.sid); }
    req.user = u; req.sid = p.sid; next();
  } catch (e) { res.status(401).json({ error: 'Not signed in' }); }
};
const sup = (req, res, next) => req.user.role === 'super' ? next() : res.status(403).json({ error: 'Super admin access required' });
const wrap = f => (req, res) => { try { f(req, res); } catch (e) { if (e.code !== 403) console.error(e.message); res.status(e.code === 403 ? 403 : (e.status || 400)).json({ error: e.message || 'Request failed' }); } };

function startSession(req, res, u) {
  const ip = req.ip, ua = String(req.headers['user-agent'] || '').slice(0, 200), sid = crypto.randomBytes(16).toString('hex'), now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(now - 7 * 864e5);
  db.prepare('INSERT INTO sessions(id,user_id,created,last_seen,expires,ip,ua,revoked) VALUES(?,?,?,?,?,?,?,0)').run(sid, u.id, now, now, now + 12 * 36e5, cleanIp(ip), ua);
  audit(u.email, 'login', u.email, '', ip);
  res.setHeader('Set-Cookie', `tok=${jwt.sign({ id: u.id, sid }, SECRET, { expiresIn: '12h' })}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${SECURE ? '; Secure' : ''}`);
}
app.post('/api/login', wrap((req, res) => {
  const ip = req.ip, ua = String(req.headers['user-agent'] || '').slice(0, 200), email = String(req.body.email || '').trim().toLowerCase().slice(0, 120);
  const f = fails.get(ip) || { n: 0, t: Date.now() }; if (Date.now() - f.t > 9e5) { f.n = 0; f.t = Date.now(); }
  if (f.n >= 10) { audit('', 'login_failed', email, 'blocked: too many attempts', ip); return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' }); }
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.hash)) { f.n++; fails.set(ip, f); audit('', 'login_failed', email, u ? 'wrong password' : 'unknown email', ip); return res.status(401).json({ error: 'Wrong email or password' }); }
  if (u.disabled) { audit('', 'login_failed', email, 'account suspended', ip); return res.status(403).json({ error: 'This account is suspended. Please contact your administrator.' }); }
  fails.delete(ip); startSession(req, res, u);
  res.json({ email: u.email, name: u.name, role: u.role, monitor: u.monitor });
}));
app.post('/api/logout', (req, res) => { try { const p = jwt.verify(cookie(req, 'tok'), SECRET), u = db.prepare('SELECT email FROM users WHERE id=?').get(p.id); db.prepare('UPDATE sessions SET revoked=1 WHERE id=?').run(p.sid); if (u) audit(u.email, 'logout', u.email, '', req.ip); } catch (e) {} res.setHeader('Set-Cookie', 'tok=; HttpOnly; Path=/; Max-Age=0'); res.json({ ok: 1 }); });
// ---- First-time setup (only works while there are no users): create the first super admin from the browser
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['x-forwarded-for'] && !req.headers.forwarded;
const setupFails = new Map();
app.get('/api/setup/status', (req, res) => res.json({ needsSetup: userCount() === 0, needsCode: !isLocal(req) }));
app.post('/api/setup', wrap((req, res) => {
  const deny = m => { const e = new Error(m); e.code = 403; return e; };
  if (userCount() > 0) throw deny('Setup is already complete. Please sign in.');
  const f = setupFails.get(req.ip) || 0; if (f >= 10) throw deny('Too many wrong attempts. Restart the server and try again.');
  if (!isLocal(req)) { const g = String(req.body.code || ''); if (!SETUP_CODE || g.length !== SETUP_CODE.length || !crypto.timingSafeEqual(Buffer.from(g), Buffer.from(SETUP_CODE))) { setupFails.set(req.ip, f + 1); throw deny('Wrong setup code. Look for the 6-digit code in the black server window.'); } }
  const email = String(req.body.email || '').trim().toLowerCase(), name = String(req.body.name || '').trim().slice(0, 100) || 'Super Admin', pw = String(req.body.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Enter a valid email address'); if (pw.length < 8) throw new Error('The password must be at least 8 characters');
  let u; txn(() => { if (userCount() > 0) throw deny('Setup is already complete. Please sign in.'); const r = db.prepare('INSERT INTO users(email,name,hash,role,created) VALUES(?,?,?,?,?)').run(email, name, bcrypt.hashSync(pw, 10), 'super', Date.now()); u = { id: Number(r.lastInsertRowid), email, name }; })();
  SETUP_CODE = null; audit('setup', 'user_created', email, 'first super admin (setup screen)', req.ip); startSession(req, res, u);
  res.json({ email, name, role: 'super', monitor: 0 });
}));
app.get('/api/me', auth, (req, res) => res.json(req.user));
app.get('/api/version', auth, (req, res) => res.json({ v: db.prepare("SELECT v FROM meta WHERE k='ver'").get().v }));
app.get('/api/tenants', auth, (req, res) => res.json(tenantsFor(req.user)));
app.get('/api/assets', auth, (req, res) => res.json(rowsFor(tenantsFor(req.user).map(t => t.id))));
// clients (tenants)
app.post('/api/tenants', auth, sup, wrap((req, res) => { const n = String(req.body.name || '').trim().slice(0, 80); if (!n) throw new Error('Client name is required'); if (db.prepare('SELECT 1 FROM tenants WHERE name=?').get(n)) throw new Error('This client already exists'); const r = db.prepare('INSERT INTO tenants(name,created) VALUES(?,?)').run(n, Date.now()); audit(req.user.email, 'client_created', n, '', req.ip); bump(); res.json({ id: r.lastInsertRowid, name: n }); }));
app.put('/api/tenants/:id', auth, sup, wrap((req, res) => { const n = String(req.body.name || '').trim().slice(0, 80); if (!n) throw new Error('Client name is required'); db.prepare('UPDATE tenants SET name=? WHERE id=?').run(n, +req.params.id); bump(); res.json({ ok: 1 }); }));
app.delete('/api/tenants/:id', auth, sup, wrap((req, res) => { const id = +req.params.id; audit(req.user.email, 'client_deleted', (db.prepare('SELECT name FROM tenants WHERE id=?').get(id) || {}).name || String(id), '', req.ip); txn(() => { db.prepare('DELETE FROM assets WHERE tenant_id=?').run(id); db.prepare('DELETE FROM memberships WHERE tenant_id=?').run(id); db.prepare('DELETE FROM vault_log WHERE vault_id IN (SELECT id FROM vault WHERE tenant_id=?)').run(id); db.prepare('DELETE FROM vault_access WHERE vault_id IN (SELECT id FROM vault WHERE tenant_id=?)').run(id); db.prepare('DELETE FROM vault WHERE tenant_id=?').run(id); db.prepare('DELETE FROM api_keys WHERE tenant_id=?').run(id); db.prepare('DELETE FROM webhooks WHERE tenant_id=?').run(id); db.prepare('DELETE FROM tenants WHERE id=?').run(id); })(); bump(); res.json({ ok: 1 }); }));
// assets (always scoped to a client)
app.post('/api/assets', auth, wrap((req, res) => {
  const tid = need(req.user, req.body.tenantId, true), a = clean(req.body); if (!a.name) throw new Error('Name is required'); a.type = a.type || 'Server'; a.id = crypto.randomUUID();
  addHist(a, who(req.user), ['Created' + (req.body.why ? ': ' + req.body.why : '')]); put(a, tid); bump(); emit(tid, 'asset.created', a); res.json(a);
}));
app.put('/api/assets/:id', auth, wrap((req, res) => {
  const { a: old, tid } = getAsset(req.params.id); need(req.user, tid, true); const nn = { ...old, ...clean(req.body) }; if (!nn.name) throw new Error('Name is required');
  const c = diff(old, nn); if (req.body.why) c.push('Note: ' + String(req.body.why).slice(0, 500)); if (c.length) { addHist(nn, who(req.user), c); put(nn, tid); bump(); emitChange(tid, old, nn); } res.json(nn);
}));
app.delete('/api/assets/:id', auth, wrap((req, res) => { const { a, tid } = getAsset(req.params.id); need(req.user, tid, true); db.prepare('DELETE FROM assets WHERE id=?').run(req.params.id); bump(); emit(tid, 'asset.deleted', a); res.json({ ok: 1 }); }));
app.post('/api/import', auth, wrap((req, res) => {
  const tid = need(req.user, req.body.tenantId, true), items = Array.isArray(req.body.items) ? req.body.items : [], fn = String(req.body.filename || 'Excel').slice(0, 200), by = who(req.user);
  const idx = new Map(rowsFor([tid]).map(a => { const { tenantId, ...x } = a; return [x.type + '|' + x.name.toLowerCase(), x]; })); let add = 0, upd = 0; const nr = [];
  txn(() => items.forEach(it => {
    const o = clean(it); if (!o.name) return; o.type = o.type || 'Server'; const k = o.type + '|' + o.name.toLowerCase(), a = idx.get(k);
    if (a) { const nn = { ...a, ...o }, c = diff(a, nn); if (c.length) { addHist(nn, by, ['Excel import: ' + fn, ...c]); put(nn, tid); idx.set(k, nn); upd++; if (health(a).l !== 'red' && health(nn).l === 'red') nr.push(nn.name); } }
    else { o.id = crypto.randomUUID(); addHist(o, by, ['Imported from ' + fn + (o.os ? ' (' + o.os + (o.osVer ? ' ' + o.osVer : '') + ')' : '')]); put(o, tid); idx.set(k, o); add++; if (health(o).l === 'red') nr.push(o.name); }
  }))(); bump(); emit(tid, 'inventory.synced', null, { source: 'excel', added: add, updated: upd, newly_outdated: nr.length, newly_outdated_names: nr.slice(0, 20) }); res.json({ add, upd, unchanged: items.length - add - upd });
}));
app.post('/api/bulk', auth, wrap((req, res) => {
  const { ids, field, value } = req.body; if (!['admin', 'owner'].includes(field) || !Array.isArray(ids)) throw new Error('Bad request');
  const add = String(value || '').split(',').map(x => x.trim()).filter(Boolean); if (!add.length) throw new Error('Nothing to add');
  txn(() => ids.forEach(id => { const r = db.prepare('SELECT tenant_id,data FROM assets WHERE id=?').get(id); if (!r) return; need(req.user, r.tenant_id, true); const a = JSON.parse(r.data);
    const cur = (a[field] || '').split(',').map(x => x.trim()).filter(Boolean), nw = [...new Set([...cur, ...add])].join(', ');
    if (nw !== (a[field] || '')) { addHist(a, who(req.user), [`${field === 'admin' ? 'Admins' : 'Users'}: ${a[field] || '-'} \u2192 ${nw}`]); a[field] = nw; put(a, r.tenant_id); } }))(); bump(); res.json({ ok: 1 });
}));
app.post('/api/wipe', auth, sup, wrap((req, res) => { db.prepare('DELETE FROM assets WHERE tenant_id=?').run(+req.body.tenantId); bump(); res.json({ ok: 1 }); }));
app.get('/api/backup', auth, sup, (req, res) => { res.setHeader('Content-Disposition', 'attachment; filename="iim-backup-' + new Date().toISOString().slice(0, 10) + '.json"'); res.json({ tenants: db.prepare('SELECT * FROM tenants').all(), assets: rowsFor(db.prepare('SELECT id FROM tenants').all().map(t => t.id)) }); });
// users and per-client permissions (super admin only)
const okEmail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && (!DOMAIN || e.endsWith('@' + DOMAIN)), okPw = p => typeof p === 'string' && p.length >= 8;
const setMem = (uid, list) => { db.prepare('DELETE FROM memberships WHERE user_id=?').run(uid); (Array.isArray(list) ? list : []).forEach(m => { if (['admin', 'user'].includes(m.role) && db.prepare('SELECT 1 FROM tenants WHERE id=?').get(+m.tenantId)) db.prepare('INSERT OR REPLACE INTO memberships VALUES(?,?,?)').run(uid, +m.tenantId, m.role); }); };
app.get('/api/users', auth, sup, (req, res) => res.json(db.prepare('SELECT id,email,name,role,monitor,disabled FROM users ORDER BY email').all().map(u => ({ ...u, memberships: db.prepare('SELECT tenant_id tenantId, role FROM memberships WHERE user_id=?').all(u.id) }))));
app.post('/api/users', auth, sup, wrap((req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase(); if (!okEmail(email)) throw new Error(DOMAIN ? 'Use a @' + DOMAIN + ' email address' : 'Enter a valid email'); if (!okPw(req.body.password)) throw new Error('Password must be at least 8 characters');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new Error('This email already exists');
  const r = db.prepare('INSERT INTO users(email,name,hash,role,created) VALUES(?,?,?,?,?)').run(email, String(req.body.name || '').slice(0, 100), bcrypt.hashSync(req.body.password, 10), req.body.role === 'super' ? 'super' : 'member', Date.now());
  setMem(r.lastInsertRowid, req.body.memberships); if (req.body.monitor) db.prepare('UPDATE users SET monitor=1 WHERE id=?').run(r.lastInsertRowid); audit(req.user.email, 'user_created', email, (req.body.role === 'super' ? 'super admin' : 'client access') + (req.body.monitor ? ', access monitor' : ''), req.ip); res.json({ id: r.lastInsertRowid });
}));
app.put('/api/users/:id', auth, sup, wrap((req, res) => {
  const id = +req.params.id, u = db.prepare('SELECT * FROM users WHERE id=?').get(id); if (!u) throw new Error('User not found');
  if (req.body.disabled && !u.disabled) { if (id === req.user.id) throw new Error('You cannot suspend yourself'); if (u.role === 'super' && db.prepare("SELECT COUNT(*) c FROM users WHERE role='super' AND disabled=0").get().c < 2) throw new Error('Keep at least one active super admin'); }
  if (req.body.password !== undefined) { if (!okPw(req.body.password)) throw new Error('Password must be at least 8 characters'); db.prepare('UPDATE users SET hash=? WHERE id=?').run(bcrypt.hashSync(req.body.password, 10), id); }
  if (req.body.role && req.body.role !== u.role) { if (u.role === 'super' && db.prepare("SELECT COUNT(*) c FROM users WHERE role='super'").get().c < 2) throw new Error('Keep at least one super admin'); db.prepare('UPDATE users SET role=? WHERE id=?').run(req.body.role === 'super' ? 'super' : 'member', id); }
  const AC = req.user.email, ip = req.ip;
  if (req.body.password !== undefined) { revokeUser(id); audit(AC, 'password_reset', u.email, 'sessions ended', ip); }
  if (req.body.role && req.body.role !== u.role) audit(AC, 'user_updated', u.email, 'role: ' + (u.role === 'super' ? 'super admin' : 'client access') + ' -> ' + (req.body.role === 'super' ? 'super admin' : 'client access'), ip);
  if (req.body.monitor !== undefined && !!req.body.monitor !== !!u.monitor) { db.prepare('UPDATE users SET monitor=? WHERE id=?').run(req.body.monitor ? 1 : 0, id); audit(AC, 'user_updated', u.email, 'access monitor: ' + (req.body.monitor ? 'granted' : 'removed'), ip); }
  if (req.body.disabled !== undefined && !!req.body.disabled !== !!u.disabled) { db.prepare('UPDATE users SET disabled=? WHERE id=?').run(req.body.disabled ? 1 : 0, id); if (req.body.disabled) revokeUser(id); audit(AC, req.body.disabled ? 'user_suspended' : 'user_enabled', u.email, '', ip); }
  if (req.body.memberships) { setMem(id, req.body.memberships); audit(AC, 'access_changed', u.email, memSummary(id), ip); }
  res.json({ ok: 1 });
}));
app.delete('/api/users/:id', auth, sup, wrap((req, res) => { const id = +req.params.id; if (id === req.user.id) throw new Error('You cannot remove yourself'); db.prepare('DELETE FROM memberships WHERE user_id=?').run(id); db.prepare('DELETE FROM vault_access WHERE user_id=?').run(id); const du = db.prepare('SELECT email FROM users WHERE id=?').get(id); db.prepare('DELETE FROM sessions WHERE user_id=?').run(id); db.prepare('DELETE FROM notif_state WHERE user_id=?').run(id); db.prepare('DELETE FROM users WHERE id=?').run(id); audit(req.user.email, 'user_deleted', du ? du.email : String(id), '', req.ip); res.json({ ok: 1 }); }));
app.post('/api/password', auth, wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id); if (!bcrypt.compareSync(String(req.body.old || ''), u.hash)) throw new Error('Current password is wrong'); if (!okPw(req.body.new)) throw new Error('New password must be at least 8 characters');
  db.prepare('UPDATE users SET hash=? WHERE id=?').run(bcrypt.hashSync(req.body.new, 10), u.id); db.prepare('UPDATE sessions SET revoked=1 WHERE user_id=? AND id<>? AND revoked=0').run(u.id, req.sid); audit(u.email, 'password_changed', u.email, 'other sessions ended', req.ip); res.json({ ok: 1 });
}));

// ---- API keys and webhooks (managed by client admins / super admin from the Integrations tab)
const hashKey = k => crypto.createHash('sha256').update(k).digest('hex');
app.get('/api/keys', auth, wrap((req, res) => { const tid = need(req.user, req.query.tenantId, true); res.json(db.prepare('SELECT id,name,prefix,scope,created,created_by createdBy,last_used lastUsed FROM api_keys WHERE tenant_id=? ORDER BY id DESC').all(tid)); }));
app.post('/api/keys', auth, wrap((req, res) => {
  const tid = need(req.user, req.body.tenantId, true), name = String(req.body.name || '').trim().slice(0, 60); if (!name) throw new Error('Give the key a name');
  const scope = req.body.scope === 'write' ? 'write' : 'read', key = 'iim_' + crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO api_keys(tenant_id,name,prefix,hash,scope,created,created_by) VALUES(?,?,?,?,?,?,?)').run(tid, name, key.slice(0, 10), hashKey(key), scope, Date.now(), who(req.user)); audit(req.user.email, 'key_created', name, scope + ' key for client #' + tid, req.ip); res.json({ key, name, scope });
}));
app.delete('/api/keys/:id', auth, wrap((req, res) => { const k = db.prepare('SELECT tenant_id FROM api_keys WHERE id=?').get(+req.params.id); if (!k) throw new Error('Key not found'); need(req.user, k.tenant_id, true); db.prepare('DELETE FROM api_keys WHERE id=?').run(+req.params.id); audit(req.user.email, 'key_revoked', String(+req.params.id), 'API key revoked', req.ip); res.json({ ok: 1 }); }));
app.get('/api/webhooks', auth, wrap((req, res) => { const tid = need(req.user, req.query.tenantId, true); res.json(db.prepare('SELECT id,name,url,format,events,last_status lastStatus,last_at lastAt, (secret IS NOT NULL AND secret<>\'\') hasSecret FROM webhooks WHERE tenant_id=? ORDER BY id DESC').all(tid)); }));
app.post('/api/webhooks', auth, wrap((req, res) => {
  const tid = need(req.user, req.body.tenantId, true), url = String(req.body.url || '').trim(), ev = (Array.isArray(req.body.events) ? req.body.events : []).filter(e => EVENTS.includes(e));
  if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('Enter a valid http(s) URL'); if (!ev.length) throw new Error('Pick at least one event');
  db.prepare('INSERT INTO webhooks(tenant_id,name,url,format,events,secret) VALUES(?,?,?,?,?,?)').run(tid, String(req.body.name || 'Webhook').slice(0, 60), url, req.body.format === 'slack' ? 'slack' : 'json', ev.join(','), String(req.body.secret || '').slice(0, 100)); res.json({ ok: 1 });
}));
app.delete('/api/webhooks/:id', auth, wrap((req, res) => { const h = db.prepare('SELECT tenant_id FROM webhooks WHERE id=?').get(+req.params.id); if (!h) throw new Error('Webhook not found'); need(req.user, h.tenant_id, true); db.prepare('DELETE FROM webhooks WHERE id=?').run(+req.params.id); res.json({ ok: 1 }); }));
app.post('/api/webhooks/:id/test', auth, (req, res) => { try { const h = db.prepare('SELECT * FROM webhooks WHERE id=?').get(+req.params.id); if (!h) throw new Error('Webhook not found'); need(req.user, h.tenant_id, true); sendHook(h, 'test', null, {}).then(st => res.json({ status: st })); } catch (e) { res.status(e.code === 403 ? 403 : 400).json({ error: e.message }); } });

// ---- Public REST API v1 (Authorization: Bearer <key>  or  X-API-Key: <key>); a key only ever sees its own client
const apiRate = new Map();
app.use('/api/v1', (req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Authorization, X-API-Key, Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS'); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
function apiAuth(req, res, next) {
  const h = req.headers.authorization || '', k = h.startsWith('Bearer ') ? h.slice(7).trim() : String(req.headers['x-api-key'] || '');
  const row = k && db.prepare('SELECT * FROM api_keys WHERE hash=?').get(hashKey(k)); if (!row) return res.status(401).json({ error: 'Invalid or missing API key' });
  const m = Math.floor(Date.now() / 6e4), r = apiRate.get(row.id) || { m, n: 0 }; if (r.m !== m) { r.m = m; r.n = 0; } apiRate.set(row.id, r); if (++r.n > 600) return res.status(429).json({ error: 'Rate limit: 600 requests per minute per key' });
  db.prepare('UPDATE api_keys SET last_used=? WHERE id=?').run(Date.now(), row.id); req.key = row; req.by = 'API: ' + row.name; next();
}
const apiW = (req, res, next) => req.key.scope === 'write' ? next() : res.status(403).json({ error: 'This API key is read-only' });
const pub = (a, upd) => { const h = health(a), { hist, ...x } = a; return { ...x, health: h.l, reasons: h.why, ...(upd ? { updatedAt: new Date(upd).toISOString() } : {}) }; };
const mine = req => { const r = db.prepare('SELECT data,tenant_id,updated FROM assets WHERE id=?').get(req.params.id); if (!r || r.tenant_id !== req.key.tenant_id) { const e = new Error('Asset not found'); e.status = 404; throw e; } return { a: JSON.parse(r.data), upd: r.updated }; };
app.get('/api/v1/me', apiAuth, (req, res) => res.json({ client: (db.prepare('SELECT name FROM tenants WHERE id=?').get(req.key.tenant_id) || {}).name, key: req.key.name, scope: req.key.scope }));
app.get('/api/v1/summary', apiAuth, wrap((req, res) => { const s = { total: 0, outdated: 0, attention: 0, healthy: 0, retired: 0, byType: {} }; rowsFor([req.key.tenant_id]).forEach(a => { s.total++; const l = health(a).l; if (l === 'red') s.outdated++; else if (l === 'amber') s.attention++; else if (l === 'green') s.healthy++; else s.retired++; s.byType[a.type] = (s.byType[a.type] || 0) + 1; }); res.json(s); }));
app.get('/api/v1/assets', apiAuth, wrap((req, res) => {
  const q = String(req.query.q || '').toLowerCase(), since = req.query.updated_since ? Date.parse(req.query.updated_since) || 0 : 0;
  let L = db.prepare('SELECT data,updated FROM assets WHERE tenant_id=? AND updated>=?').all(req.key.tenant_id, since).map(r => pub(JSON.parse(r.data), r.updated));
  if (req.query.type) L = L.filter(a => a.type === req.query.type); if (req.query.health) L = L.filter(a => a.health === req.query.health); if (q) L = L.filter(a => JSON.stringify(a).toLowerCase().includes(q));
  const lim = Math.min(+req.query.limit || 1000, 5000), off = +req.query.offset || 0; res.json({ total: L.length, assets: L.slice(off, off + lim) });
}));
app.get('/api/v1/assets/:id', apiAuth, wrap((req, res) => { const { a, upd } = mine(req); res.json({ ...pub(a, upd), history: a.hist || [] }); }));
app.post('/api/v1/assets', apiAuth, apiW, wrap((req, res) => { const a = clean(req.body); if (!a.name) throw new Error('name is required'); a.type = a.type || 'Server'; a.id = crypto.randomUUID(); addHist(a, req.by, ['Created via API']); put(a, req.key.tenant_id); bump(); emit(req.key.tenant_id, 'asset.created', a); res.status(201).json(pub(a)); }));
const patchAsset = wrap((req, res) => { const { a: old } = mine(req), nn = { ...old, ...clean(req.body) }, c = diff(old, nn); if (c.length) { addHist(nn, req.by, c); put(nn, req.key.tenant_id); bump(); emitChange(req.key.tenant_id, old, nn); } res.json(pub(nn)); });
app.put('/api/v1/assets/:id', apiAuth, apiW, patchAsset); app.patch('/api/v1/assets/:id', apiAuth, apiW, patchAsset);
app.delete('/api/v1/assets/:id', apiAuth, apiW, wrap((req, res) => { const { a } = mine(req); db.prepare('DELETE FROM assets WHERE id=?').run(req.params.id); bump(); emit(req.key.tenant_id, 'asset.deleted', a); res.json({ ok: 1 }); }));
// Bulk upsert used by agents and other tools. Body: { assets:[{name,type,ip,os,...}], match:"name|serial|ip|fqdn", createMissing:true }
app.post('/api/v1/ingest', apiAuth, apiW, wrap((req, res) => {
  const tid = req.key.tenant_id, list = Array.isArray(req.body.assets) ? req.body.assets : [], mode = ['name', 'serial', 'ip', 'fqdn'].includes(req.body.match) ? req.body.match : 'name', create = req.body.createMissing !== false, today = new Date().toISOString().slice(0, 10);
  const idx = new Map(); rowsFor([tid]).forEach(r => { const { tenantId, ...a } = r, k = String(a[mode] || '').toLowerCase(); if (k && !idx.has(k)) idx.set(k, a); });
  let add = 0, upd = 0, skip = 0; const nr = [];
  txn(() => list.forEach(it => {
    const o = clean(it); if (!o.name) { skip++; return; } if (!('lastSeen' in it)) o.lastSeen = today;
    const k = String(o[mode] || '').toLowerCase(), a = k && idx.get(k);
    if (a) { const nn = { ...a, ...o, ...(mode === 'name' ? { name: a.name } : {}) }, c = diff(a, nn).filter(x => !x.startsWith('Last Seen:')); if (c.length) { addHist(nn, req.by, ['Ingest', ...c]); upd++; if (health(a).l !== 'red' && health(nn).l === 'red') nr.push(nn.name); } if (c.length || nn.lastSeen !== a.lastSeen) { put(nn, tid); idx.set(k, nn); } }
    else if (create) { o.type = o.type || 'Server'; o.id = crypto.randomUUID(); addHist(o, req.by, ['Created via API ingest']); put(o, tid); if (k) idx.set(k, o); add++; if (health(o).l === 'red') nr.push(o.name); }
    else skip++;
  }))(); bump(); emit(tid, 'inventory.synced', null, { source: 'api', added: add, updated: upd, newly_outdated: nr.length, newly_outdated_names: nr.slice(0, 20) });
  res.json({ added: add, updated: upd, unchanged: list.length - add - upd - skip, skipped: skip });
}));

// ---- Password vault: AES-256-GCM encrypted at rest. Secrets are only returned by /reveal, and every reveal is logged.
let VKEY;
function vkey() {
  if (VKEY) return VKEY;
  if (process.env.VAULT_KEY) VKEY = crypto.scryptSync(String(process.env.VAULT_KEY), 'iim-vault-v1', 32);
  else { const f = path.join(DATA, '.vaultkey'); if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 }); VKEY = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex'); }
  return VKEY;
}
const enc = t => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', vkey(), iv), ct = Buffer.concat([c.update(String(t), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
const dec = s => { const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', vkey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
const nf404 = () => { const e = new Error('Credential not found'); e.status = 404; return e; }, forbid = () => { const e = new Error('You cannot manage this credential'); e.code = 403; return e; };
const vrow = id => db.prepare('SELECT * FROM vault WHERE id=?').get(+id) || (() => { throw nf404(); })();
const vView = (u, r) => !!perm(u, r.tenant_id) && (u.role === 'super' || r.created_by === u.id || !!db.prepare('SELECT 1 FROM vault_access WHERE vault_id=? AND user_id=?').get(r.id, u.id));
const vManage = (u, r) => u.role === 'super' || (r.created_by === u.id && perm(u, r.tenant_id) === 'admin');
const vlog = (id, u, a) => db.prepare('INSERT INTO vault_log(vault_id,user_name,action,ts) VALUES(?,?,?,?)').run(id, who(u), a, Date.now());
const setVA = (id, tid, list) => { db.prepare('DELETE FROM vault_access WHERE vault_id=?').run(id); (Array.isArray(list) ? list : []).forEach(x => { x = +x; const u = db.prepare('SELECT id,role FROM users WHERE id=?').get(x); if (u && (u.role === 'super' || db.prepare('SELECT 1 FROM memberships WHERE user_id=? AND tenant_id=?').get(x, tid))) db.prepare('INSERT OR IGNORE INTO vault_access VALUES(?,?)').run(id, x); }); };
app.use('/api/vault', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
app.get('/api/vault', auth, wrap((req, res) => {
  const ids = tenantsFor(req.user).map(t => t.id); if (!ids.length) return res.json([]);
  const rows = db.prepare(`SELECT v.*, u.name cname, u.email cemail FROM vault v LEFT JOIN users u ON u.id=v.created_by WHERE v.tenant_id IN (${ids.map(() => '?').join(',')}) ORDER BY v.title COLLATE NOCASE`).all(...ids);
  res.json(rows.filter(r => vView(req.user, r)).map(r => ({ id: r.id, tenantId: r.tenant_id, title: r.title, username: r.username, url: r.url, assetId: r.asset_id, createdBy: r.cname || r.cemail || '(removed user)', created: r.created, updated: r.updated, updatedBy: r.updated_by, hasNotes: !!r.notes_enc, canManage: vManage(req.user, r), sharedWith: db.prepare('SELECT u.id,u.email,u.name FROM vault_access a JOIN users u ON u.id=a.user_id WHERE a.vault_id=?').all(r.id) })));
}));
app.get('/api/vault/people', auth, wrap((req, res) => { const tid = need(req.user, req.query.tenantId, true); res.json(db.prepare('SELECT u.id,u.email,u.name,m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=? ORDER BY u.email').all(tid)); }));
app.post('/api/vault', auth, wrap((req, res) => {
  const tid = need(req.user, req.body.tenantId, true), b = req.body, title = String(b.title || '').trim().slice(0, 120); if (!title) throw new Error('Title is required'); if (!b.secret) throw new Error('Enter the password');
  const r = db.prepare('INSERT INTO vault(tenant_id,title,username,url,asset_id,secret_enc,notes_enc,created_by,created,updated,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(tid, title, String(b.username || '').slice(0, 200), String(b.url || '').slice(0, 300), b.assetId ? String(b.assetId) : null, enc(String(b.secret).slice(0, 2000)), b.notes ? enc(String(b.notes).slice(0, 4000)) : null, req.user.id, Date.now(), Date.now(), who(req.user));
  setVA(r.lastInsertRowid, tid, b.users); vlog(r.lastInsertRowid, req.user, 'created'); bump(); res.json({ id: r.lastInsertRowid });
}));
app.put('/api/vault/:id', auth, wrap((req, res) => {
  const r = vrow(req.params.id); if (!vView(req.user, r)) throw nf404(); if (!vManage(req.user, r)) throw forbid(); const b = req.body, title = String(b.title === undefined ? r.title : b.title).trim().slice(0, 120); if (!title) throw new Error('Title is required');
  db.prepare('UPDATE vault SET title=?, username=?, url=?, asset_id=?, updated=?, updated_by=? WHERE id=?').run(title, String(b.username === undefined ? r.username : b.username).slice(0, 200), String(b.url === undefined ? r.url : b.url).slice(0, 300), b.assetId === undefined ? r.asset_id : (b.assetId ? String(b.assetId) : null), Date.now(), who(req.user), r.id);
  if (b.secret) { db.prepare('UPDATE vault SET secret_enc=? WHERE id=?').run(enc(String(b.secret).slice(0, 2000)), r.id); vlog(r.id, req.user, 'password changed'); }
  if (b.notes) db.prepare('UPDATE vault SET notes_enc=? WHERE id=?').run(enc(String(b.notes).slice(0, 4000)), r.id);
  if (Array.isArray(b.users)) { setVA(r.id, r.tenant_id, b.users); vlog(r.id, req.user, 'sharing changed'); } vlog(r.id, req.user, 'edited'); bump(); res.json({ ok: 1 });
}));
app.delete('/api/vault/:id', auth, wrap((req, res) => { const r = vrow(req.params.id); if (!vView(req.user, r)) throw nf404(); if (!vManage(req.user, r)) throw forbid(); db.prepare('DELETE FROM vault_log WHERE vault_id=?').run(r.id); db.prepare('DELETE FROM vault_access WHERE vault_id=?').run(r.id); db.prepare('DELETE FROM vault WHERE id=?').run(r.id); bump(); res.json({ ok: 1 }); }));
app.post('/api/vault/:id/reveal', auth, wrap((req, res) => {
  const r = vrow(req.params.id); if (!vView(req.user, r)) throw nf404(); let secret, notes = '';
  try { secret = dec(r.secret_enc); notes = r.notes_enc ? dec(r.notes_enc) : ''; } catch (e) { throw new Error('Cannot decrypt: the vault key has changed or is missing'); }
  vlog(r.id, req.user, 'revealed'); res.json({ secret, notes });
}));
app.get('/api/vault/:id/log', auth, wrap((req, res) => { const r = vrow(req.params.id); if (!vView(req.user, r)) throw nf404(); if (!vManage(req.user, r)) throw forbid(); res.json(db.prepare('SELECT user_name userName, action, ts FROM vault_log WHERE vault_id=? ORDER BY id DESC LIMIT 100').all(r.id)); }));

// ---- Access monitor: who has access, who is online, sign-in and admin activity (super admins, and people granted "monitor")
const ONLINE_MS = 5 * 60 * 1000, ATT = ['login_failed', 'user_created', 'user_deleted', 'user_updated', 'access_changed', 'user_suspended', 'user_enabled', 'password_reset', 'session_revoked', 'key_created', 'key_revoked', 'client_created', 'client_deleted'], attIn = ATT.map(() => '?').join(',');
const mon = (req, res, next) => (req.user.role === 'super' || req.user.monitor) ? next() : res.status(403).json({ error: 'Access monitor permission required' });
app.get('/api/access/summary', auth, mon, wrap((req, res) => {
  const now = Date.now(), users = db.prepare('SELECT role,monitor,disabled FROM users').all();
  const online = db.prepare('SELECT u.id,u.email,u.name,MAX(s.last_seen) lastSeen FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked=0 AND s.expires>? AND s.last_seen>? GROUP BY u.id ORDER BY lastSeen DESC').all(now, now - ONLINE_MS);
  const lastRead = (db.prepare('SELECT last_id FROM notif_state WHERE user_id=?').get(req.user.id) || { last_id: 0 }).last_id;
  const unread = db.prepare(`SELECT COUNT(*) c FROM audit_log WHERE id>? AND actor<>? AND action IN (${attIn})`).get(lastRead, req.user.email, ...ATT).c;
  const events = db.prepare(`SELECT id,ts,actor,action,target,detail FROM audit_log WHERE action IN (${attIn}) ORDER BY id DESC LIMIT 8`).all(...ATT).map(e => ({ ...e, unread: e.id > lastRead && e.actor !== req.user.email }));
  res.json({ total: users.length, supers: users.filter(u => u.role === 'super').length, monitors: users.filter(u => u.monitor).length, suspended: users.filter(u => u.disabled).length, online: online.length, onlineUsers: online,
    signedIn24h: db.prepare("SELECT COUNT(DISTINCT target) c FROM audit_log WHERE action='login' AND ts>?").get(now - 864e5).c, failed24h: db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='login_failed' AND ts>?").get(now - 864e5).c, unread, events });
}));
app.get('/api/access/users', auth, mon, wrap((req, res) => {
  const now = Date.now();
  res.json(db.prepare(`SELECT u.id,u.email,u.name,u.role,u.monitor,u.disabled,u.created,
    (SELECT MAX(ts) FROM audit_log WHERE action='login' AND target=u.email) lastLogin,
    (SELECT MAX(last_seen) FROM sessions WHERE user_id=u.id AND revoked=0 AND expires>?) lastSeen,
    (SELECT COUNT(*) FROM sessions WHERE user_id=u.id AND revoked=0 AND expires>?) sessions FROM users u ORDER BY u.email`).all(now, now)
    .map(u => ({ ...u, online: !!u.lastSeen && u.lastSeen > now - ONLINE_MS, memberships: db.prepare('SELECT t.id tenantId, t.name tenantName, m.role FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? ORDER BY t.name').all(u.id) })));
}));
app.get('/api/access/sessions', auth, mon, wrap((req, res) => {
  const now = Date.now(), su = req.user.role === 'super';
  res.json(db.prepare('SELECT s.id,s.created,s.last_seen lastSeen,s.ip,s.ua,u.email,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked=0 AND s.expires>? ORDER BY s.last_seen DESC').all(now).map(s => ({ ...s, id: su ? s.id : undefined, current: s.id === req.sid, online: s.lastSeen > now - ONLINE_MS })));
}));
app.get('/api/access/audit', auth, mon, wrap((req, res) => {
  const f = req.query.filter, q = String(req.query.q || '').toLowerCase(); let acts = null;
  if (f === 'login') acts = ['login', 'logout']; else if (f === 'failed') acts = ['login_failed']; else if (f === 'changes') acts = ATT.filter(a => a !== 'login_failed');
  let L = db.prepare(`SELECT id,ts,actor,action,target,detail,ip FROM audit_log ${acts ? `WHERE action IN (${acts.map(() => '?').join(',')})` : ''} ORDER BY id DESC LIMIT 1000`).all(...(acts || []));
  if (q) L = L.filter(e => (e.actor + ' ' + e.action + ' ' + e.target + ' ' + e.detail + ' ' + e.ip).toLowerCase().includes(q)); res.json(L.slice(0, 300));
}));
app.post('/api/access/read', auth, mon, wrap((req, res) => { const m = db.prepare('SELECT MAX(id) m FROM audit_log').get().m || 0; db.prepare('INSERT INTO notif_state(user_id,last_id) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET last_id=excluded.last_id').run(req.user.id, m); res.json({ ok: 1 }); }));
app.post('/api/access/sessions/:id/revoke', auth, sup, wrap((req, res) => { const s = db.prepare('SELECT s.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?').get(String(req.params.id)); if (!s) throw new Error('Session not found'); db.prepare('UPDATE sessions SET revoked=1 WHERE id=?').run(s.id); audit(req.user.email, 'session_revoked', s.email, 'signed out by admin', req.ip); res.json({ ok: 1 }); }));
app.post('/api/access/users/:id/signout', auth, sup, wrap((req, res) => { const u = db.prepare('SELECT email FROM users WHERE id=?').get(+req.params.id); if (!u) throw new Error('User not found'); revokeUser(+req.params.id); audit(req.user.email, 'session_revoked', u.email, 'all sessions ended', req.ip); res.json({ ok: 1 }); }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.listen(PORT, () => console.log(`IIM - IT Infra Manager running on http://localhost:${PORT}`));
