// Reset (or create) a super admin login for IIM without losing any data.
// Usage (in the iim folder):  node reset-password.js your@email.com NewPassword123
const fs = require('fs'), path = require('path');
try { fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }); } catch (e) {}
const email = String(process.argv[2] || '').trim().toLowerCase(), pw = process.argv[3];
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !pw || pw.length < 8) { console.log('Usage: node reset-password.js your@email.com NewPassword (at least 8 characters)'); process.exit(1); }
const bcrypt = require('bcryptjs'), { DatabaseSync } = require('node:sqlite');
const dir = process.env.DATA_DIR || path.join(__dirname, 'data'), file = path.join(dir, 'inventory.db');
if (!fs.existsSync(file)) { console.log('No database found at ' + file + '. Start the app once first (start.bat), then run this again.'); process.exit(1); }
const db = new DatabaseSync(file), hash = bcrypt.hashSync(pw, 10), u = db.prepare('SELECT id FROM users WHERE email=?').get(email);
if (u) { db.prepare('UPDATE users SET hash=?, role=? WHERE id=?').run(hash, 'super', u.id); console.log('Password reset. ' + email + ' is a super admin. Sign in with the new password.'); }
else { db.prepare('INSERT INTO users(email,name,hash,role,created) VALUES(?,?,?,?,?)').run(email, 'Super Admin', hash, 'super', Date.now()); console.log('Created super admin ' + email + '. Sign in with the password you gave.'); }
