// Shared health rules (used by the server and the browser). red = outdated, amber = needs attention, gray = retired.
(function (r, f) { if (typeof module === 'object' && module.exports) module.exports = f(); else r.IIMHealth = f(); })(typeof self !== 'undefined' ? self : this, function () {
  const LC = [[/server 2003/i, '2015-07-14'], [/server 2008/i, '2020-01-14'], [/server 2012/i, '2023-10-10'], [/server 2016/i, '2027-01-12'], [/server 2019/i, '2029-01-09'], [/server 2022/i, '2031-10-14'], [/server 2025/i, '2034-10-10'], [/windows (7|vista|xp)/i, '2020-01-14'], [/windows 8/i, '2023-01-10'], [/windows 10/i, '2025-10-14'], [/windows 11/i, '2031-10-14']];
  const days = d => { if (!d) return null; const n = Math.ceil((new Date(d) - new Date()) / 864e5); return isNaN(n) ? null : n; };
  function health(a) {
    if (/^retired$/i.test(a.status || '')) return { l: 'gray', why: ['Retired - not monitored'] };
    const r = [], w = []; let eos = null;
    for (const [x, d] of LC) if (x.test(a.os || '')) { eos = d; break; }
    if (eos) { const n = days(eos); if (n < 0) r.push('OS out of support since ' + eos.slice(0, 7) + ' (' + a.os + ')'); else if (n <= 180) w.push('OS support ends in ' + n + ' days (' + eos + ')'); }
    if (!r.length && /end of support/i.test(a.risk || '')) r.push(a.risk);
    const e = days(a.expiry); if (e !== null) { if (e < 0) r.push('Support / licence expired ' + a.expiry); else if (e <= 90) w.push('Support / licence expires in ' + e + ' days'); }
    if (a.fw && a.fwAvail && a.fw.trim() !== a.fwAvail.trim()) r.push('Firmware outdated: ' + a.fw + ' \u2192 ' + a.fwAvail);
    const wd = days(a.warranty); if (wd !== null) { if (wd < 0) w.push('Warranty expired ' + a.warranty); else if (wd <= 90) w.push('Warranty ends in ' + wd + ' days'); }
    if ((a.type === 'Server' || a.type === 'Endpoint') && /^no$/i.test(a.agent || '')) w.push('No Wazuh agent installed');
    if ((a.type === 'Server' || a.type === 'Endpoint') && /^\d{4}-\d\d-\d\d/.test(a.lastSeen || '')) { const n = -days(a.lastSeen.slice(0, 10)); if (n > 30) w.push('Not seen for ' + n + ' days'); }
    if (a.type === 'Firewall' && (!a.serial || !a.fw)) w.push('Serial / firmware / licence not recorded');
    return { l: r.length ? 'red' : w.length ? 'amber' : 'green', why: [...r, ...w] };
  }
  return { health, days, LC };
});
