/**
 *  REPORT E-MAIL v2 (Dec 2026, Lloyd Dec 17-18)
 *  The cleaning report e-mail, built from the figures submit-cleaning already checked (payload.verified):
 *  meter photos side by side with the typed reading under each, a verifier box (photo checks, photo dates,
 *  repeated photos), the stay's utility use and cost, and photo thumbnails with the time each was taken.
 *  Tap a photo to open it full size in Drive; the two meter photos are also attached at full size.
 *  Code.gs calls _buildReportEmailV2 inside try/catch and falls back to _buildEmailHtml on any error,
 *  so a problem here never stops the report.
 *  Inputs: d (the same object _buildEmailHtml gets), payload (as posted), reportPhotos (one entry per
 *  photo saved in this run: { section, index, name, url, fileId, srcFileId, blob, takenAt, flagged, folderUrl }).
 *  Returns { html, inlineImages, attachments }.
 */

var RE_INK = '#22333B', RE_BROWN = '#5E503F', RE_SAND = '#EAE0D5', RE_PAPER = '#f9f8f5', RE_GREEN = '#006B54',
    RE_RED = '#C1414D', RE_GREY = '#76695C', RE_LINE = '#DCD4CA', RE_TZ = 'Asia/Manila';
var RE_LBL = 'display:block;font-size:0.72em;font-weight:700;color:' + RE_BROWN + ';text-transform:uppercase;letter-spacing:1px;';
var RE_SECTION_DEFAULTS = {
  section_meter: 'Meter Readings', meterPhotos: 'Meter Readings', section_condition: 'Unit Condition',
  section_bedroom: 'Bedroom & Living Room', section_kitchen: 'Kitchen & Bathroom',
  section_preclean: 'Before Cleaning', precleanPhotos: 'Before Cleaning',
  section_afterclean: 'After Cleaning', aftercleanPhotos: 'After Cleaning'
};
var RE_THUMBS = 3;   // thumbnails per section before "+N more in Drive"

function _reIsMeter(section) { return section === 'section_meter' || section === 'meterPhotos'; }

function _reLabel(section, sectionNames) {
  var raw = (sectionNames && sectionNames[section]) || RE_SECTION_DEFAULTS[section]
    || (/^issue_/.test(section) ? 'Issue' : section);
  return String(raw).replace(/[⚡💧🔍🛏✨🧹👤📋⏳📂]\uFE0F?/gu, '').trim();
}

function _reNum(v) { var n = (typeof v === 'number') ? v : parseFloat(v); return isFinite(n) ? n : null; }

function _reFmt(n, dp) {
  if (n === null || n === undefined || !isFinite(n)) return 'n/a';
  var s = Number(n).toFixed(dp), parts = s.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return parts.join('.');
}

function _rePeso(n) { return (n === null || n === undefined || !isFinite(n)) ? 'n/a' : '₱' + _reFmt(n, 2); }

function _reDate(iso) {   // a takenAt ISO string to a Date, or null
  if (!iso) return null;
  var t = new Date(iso);
  return isNaN(t.getTime()) ? null : t;
}

function _reDay(t) { return Utilities.formatDate(t, RE_TZ, 'yyyy-MM-dd'); }
function _reHm(t) { return Utilities.formatDate(t, RE_TZ, 'HH:mm'); }
function _reDayShort(ymd) {   // 'YYYY-MM-DD' to '14 Dec'
  var p = String(ymd).split('-');
  var m = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(p[1]) - 1];
  return Number(p[2]) + ' ' + (m || '');
}
function _reDaysBetween(a, b) {   // whole days from ymd a to ymd b
  var pa = a.split('-'), pb = b.split('-');
  return Math.round((Date.UTC(+pb[0], +pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], +pa[1] - 1, +pa[2])) / 86400000);
}
function _reAddDays(ymd, n) {
  var p = ymd.split('-'), t = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return t.toISOString().slice(0, 10);
}
function _reMonthName(ym) {
  var p = String(ym).split('-');
  return ['January','February','March','April','May','June','July','August','September','October','November','December'][Number(p[1]) - 1] || ym;
}
function _reView(url) { return String(url || '').replace(/\/edit(\?.*)?$/, '/view'); }

/** The photo's bytes: kept from the upload, else read from Drive (a resend from the archive). null when neither works. */
function _reBlob(p) {
  if (p.blob) return p.blob;
  if (p.fileId) { try { p.blob = DriveApp.getFileById(p.fileId).getBlob(); return p.blob; } catch (e) { return null; } }
  return null;
}

/** Electric and water meter photos, by meterPhotoMeta's meter for the photo's fileId, else first = electric, second = water. */
function _reMeterPhotos(reportPhotos, payload) {
  var meters = reportPhotos.filter(function(p) { return _reIsMeter(p.section); })
    .sort(function(a, b) { return a.index - b.index; });
  var meta = Array.isArray(payload.meterPhotoMeta) ? payload.meterPhotoMeta : [];
  var out = { electric: null, water: null }, labelled = [];
  meters.forEach(function(p) {
    var m = null;
    meta.forEach(function(x) { if (x && p.srcFileId && x.fileId === p.srcFileId) m = x; });
    var which = (m && (m.meter === 'electric' || m.meter === 'water')) ? m.meter : null;
    if (which) labelled.push(p);
    if (which && !out[which]) { out[which] = p; if (!p.takenAt && m.takenAt) p.takenAt = m.takenAt; }
  });
  meters.forEach(function(p) {
    if (out.electric === p || out.water === p || labelled.indexOf(p) >= 0) return;   // a second electric photo is never the water photo
    if (!out.electric) out.electric = p; else if (!out.water) out.water = p;
  });
  return out;
}

/** What the verifier box says. Each finding: { warn: bool, text, section?, index? }. */
function _reFindings(d, payload, v, reportPhotos, meters) {
  var warn = [], ok = [];
  // 1. the meter photos against the typed numbers (the check the photo sweep made)
  if (v && v.electric && v.water) {
    var eDp = [v.electric.typed, v.electric.photo && v.electric.photo.reading].some(function(x) { var n = _reNum(x); return n !== null && Math.round(n) !== n; }) ? 2 : 0;
    var checks = [['Electric', v.electric, 'kWh', eDp], ['Water', v.water, 'm³', 3]];
    var matched = 0;
    checks.forEach(function(c) {
      var ph = c[1].photo || {};
      if (ph.status === 'match') matched++;
      else if (ph.status === 'mismatch') warn.push({ text: c[0] + ' photo reads ' + _reFmt(ph.reading, c[3]) + ' ' + c[2] + ', but ' + _reFmt(_reNum(c[1].typed), c[3]) + ' was typed.' });
      else if (ph.status === 'unreadable') warn.push({ text: 'The ' + c[0].toLowerCase() + ' meter photo could not be read. Check the number by eye.' });
    });
    if (matched === 2) ok.push('Both meter readings match their photos.');
    else if (matched === 1) ok.push((checks[0][1].photo || {}).status === 'match' ? 'The electric reading matches its photo.' : 'The water reading matches its photo.');
    if (v.orderMsg) warn.push({ text: 'Meter readings: ' + v.orderMsg + '. No utility cost worked out.' });
  }
  // 2. photo dates: checkout-1 to checkout+3 is this turnover (the Staff app's meter photo rule); outside it is flagged
  var midStay = String(payload.cleaningType || (payload.formData && payload.formData.cleaningType) || '') === 'mid_stay';
  var ref = midStay ? String(d.cleaningDate || '') : String((v && v.stay && v.stay.checkout) || payload.checkOutDate || (payload.formData && payload.formData.checkOutDate) || d.cleaningDate || '');
  var okRef = /^\d{4}-\d{2}-\d{2}$/.test(ref);
  var bySection = {}, timed = 0, dated = [];
  reportPhotos.forEach(function(p) {
    if (_reIsMeter(p.section)) return;
    var t = _reDate(p.takenAt);
    if (!t) return;
    timed++;
    var day = _reDay(t);
    if (!okRef || (day >= _reAddDays(ref, -1) && day <= _reAddDays(ref, 3))) return;
    p.oldDay = day; p.flagged = true;
    (bySection[p.section] = bySection[p.section] || []).push(p);
  });
  Object.keys(bySection).forEach(function(s) {
    var list = bySection[s], day = list[0].oldDay;
    list.forEach(function(p) { if (p.oldDay < day) day = p.oldDay; });
    var total = reportPhotos.filter(function(p) { return p.section === s; }).length;
    var label = _reLabel(s, payload.sectionNames);
    var gap = Math.abs(_reDaysBetween(day, ref));
    var when = (gap === 1 ? '1 day ' : gap + ' days ') + (day < ref ? 'before' : 'after') + ' checkout';
    var who = list.length === total ? label + ' photos were' : list.length + ' of ' + total + ' ' + label + ' photos were';
    warn.push({ text: who + ' taken on ' + _reDayShort(day) + ', ' + when + '.', section: s, note: 'Taken ' + _reDayShort(day) + ', ' + when });
  });
  if (timed && !Object.keys(bySection).length) ok.push('Every photo was taken around checkout.');
  // 3. the same photo twice (same bytes)
  var seen = {}, repeats = 0;
  reportPhotos.forEach(function(p) {
    if (_reIsMeter(p.section)) return;
    var blob = _reBlob(p);
    if (!blob) return;
    var key;
    try { key = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, blob.getBytes())); } catch (e) { return; }
    var first = seen[key];
    if (!first) { seen[key] = p; return; }
    repeats++;
    p.flagged = true;
    p.sameAs = _reLabel(first.section, payload.sectionNames) + ' ' + (first.index + 1);
    var mine = _reLabel(p.section, payload.sectionNames);
    var text = mine + ' photo ' + (p.index + 1) + ' is the same photo as ' + _reLabel(first.section, payload.sectionNames) + ' photo ' + (first.index + 1) + '.';
    warn.push({ text: text, section: p.section, note: 'Photo ' + (p.index + 1) + ' is the same photo as ' + p.sameAs.replace(/ (\d+)$/, ' photo $1') });
  });
  if (!repeats && Object.keys(seen).length > 1) ok.push('No photo is used twice.');
  return { warn: warn, ok: ok };
}

function _reCell(label, value, extra) {
  return '<td style="padding:12px 14px;border-bottom:1px solid ' + RE_SAND + ';width:50%;vertical-align:top;">'
    + '<span style="' + RE_LBL + '">' + label + '</span><strong style="color:' + RE_INK + ';">' + value + '</strong>' + (extra || '') + '</td>';
}

function _reLine(warn, text) {
  return '<tr><td style="padding:3px 6px 3px 0;font-size:0.85em;color:' + (warn ? RE_BROWN : RE_GREEN) + ';font-weight:700;width:18px;vertical-align:top;">'
    + (warn ? '⚠' : '✓') + '</td><td style="padding:3px 0;font-size:0.85em;color:' + RE_INK + ';font-weight:400;vertical-align:top;">'
    + _esc(text) + '</td></tr>';
}

function _reMeterCard(p, cid, icon, name, fact, typedRaw, unit, dp, cleaner) {
  var typed = _reNum(fact ? fact.typed : typedRaw);
  var raw = (typedRaw && typedRaw !== 'Not recorded') ? String(typedRaw).trim() : '';
  var dec = /\.(\d+)$/.test(raw) ? raw.split('.').pop().length : (raw ? 0 : dp);
  var shown = typed === null ? (raw || 'Not recorded') : _reFmt(typed, dec);
  var missing = shown === 'Not recorded';
  var t = p ? _reDate(p.takenAt) : null;
  var ph = fact && fact.photo ? fact.photo.status : null;
  var check = '';
  if (ph === 'match') check = '<span style="display:block;margin-top:4px;font-size:0.78em;color:' + RE_GREEN + ';font-weight:700;">✓ Matches the photo</span>';
  else if (ph === 'mismatch') check = '<span style="display:block;margin-top:4px;font-size:0.78em;color:' + RE_BROWN + ';font-weight:700;">⚠ Photo reads ' + _esc(_reFmt(fact.photo.reading, dp)) + '</span>';
  else if (ph === 'unreadable') check = '<span style="display:block;margin-top:4px;font-size:0.78em;color:' + RE_BROWN + ';font-weight:700;">⚠ Photo not readable</span>';
  var img = (p && cid)
    ? '<a href="' + _esc(_reView(p.url)) + '" style="display:block;text-decoration:none;"><img src="cid:' + cid + '" width="100%" alt="'
      + _esc(name + ' meter photo' + (t ? ', ' + _reDayShort(_reDay(t)) + ' ' + _reHm(t) : '') + '. Tap to zoom.')
      + '" style="display:block;width:100%;max-width:200px;height:auto;margin:0 auto;border:1px solid ' + RE_SAND + ';border-radius:4px;"></a>'
    : '<div style="padding:22px 4px;background:' + RE_PAPER + ';border:1px dashed ' + RE_LINE + ';border-radius:4px;font-size:0.8em;color:' + RE_GREY + ';">No photo</div>';
  return '<td width="48%" style="background:#ffffff;border-radius:8px;padding:10px;text-align:center;vertical-align:top;">'
    + img
    + '<span style="' + RE_LBL + 'margin-top:8px;">' + icon + ' ' + name + '</span>'
    + '<span style="display:block;font-size:1.4em;font-weight:700;color:' + (missing ? RE_RED : RE_INK) + ';margin-top:2px;line-height:1.2;">'
    + _esc(shown) + (missing ? '' : ' <span style="font-size:0.55em;color:' + RE_GREY + ';font-weight:400;">' + unit + '</span>') + '</span>'
    + '<span style="display:block;font-size:0.75em;color:' + RE_GREY + ';">typed by ' + _esc(cleaner) + (t ? ' · photo ' + _reHm(t) : '') + '</span>'
    + (fact && fact.prev !== null && fact.prev !== undefined
      ? '<span style="display:block;margin-top:4px;font-size:0.78em;color:' + RE_BROWN + ';">Last reading <strong style="color:' + RE_INK + ';">' + _esc(_reFmt(_reNum(fact.prev), dp)) + '</strong></span>' : '')
    + check
    + '</td>';
}

function _reUtilities(d, v) {
  var e = v && v.electric, w = v && v.water, c = v && v.costs;
  var kwh = e && e.delta !== null && e.delta !== undefined ? _reNum(e.delta) : (typeof d.deltaKwh === 'number' ? d.deltaKwh : null);
  var m3 = w && w.delta !== null && w.delta !== undefined ? _reNum(w.delta) : (typeof d.deltaM3 === 'number' ? d.deltaM3 : null);
  var nights = v && v.stay ? v.stay.nights : (d.numberOfNights || 0);
  if ((kwh === null && m3 === null) || !(nights > 0)) return '';
  var TD = 'padding:7px 8px;border-bottom:1px solid ' + RE_SAND + ';', R = 'text-align:right;white-space:nowrap;';
  var stay = v && v.stay && v.stay.checkin && v.stay.checkout
    && /^\d{4}-\d{2}-\d{2}$/.test(String(v.stay.checkin)) && /^\d{4}-\d{2}-\d{2}$/.test(String(v.stay.checkout))
    ? _reDayShort(v.stay.checkin) + ' → ' + _reDayShort(v.stay.checkout) + ' · ' : '';
  var ec = c && c.electric ? c.electric.php : null, wc = c && c.water ? c.water.php : null;
  var rows = ''
    + '<tr style="font-size:0.72em;font-weight:700;color:' + RE_BROWN + ';text-transform:uppercase;letter-spacing:0.5px;"><td style="' + TD + '"></td><td style="' + TD + R + '">Used</td><td style="' + TD + R + '">Cost</td></tr>'
    + '<tr style="font-size:0.88em;color:' + RE_INK + ';"><td style="' + TD + '">⚡ Electric</td><td style="' + TD + R + '">' + (kwh === null ? 'n/a' : _reFmt(kwh, 2) + ' kWh') + '</td><td style="' + TD + R + '">' + _rePeso(ec) + '</td></tr>'
    + '<tr style="font-size:0.88em;color:' + RE_INK + ';"><td style="' + TD + '">💧 Water</td><td style="' + TD + R + '">' + (m3 === null ? 'n/a' : _reFmt(m3, 3) + ' m³') + '</td><td style="' + TD + R + '">' + _rePeso(wc) + '</td></tr>';
  if (c && c.subtotal !== null && c.subtotal !== undefined) {
    rows += '<tr style="font-size:0.92em;color:' + RE_INK + ';font-weight:700;"><td style="padding:8px;">Stay subtotal</td><td></td><td style="padding:8px;' + R + 'color:' + RE_GREEN + ';">' + _rePeso(c.subtotal) + '</td></tr>';
  }
  if (nights > 1) {
    rows += '<tr style="font-size:0.82em;color:' + RE_BROWN + ';"><td style="padding:0 8px 8px;vertical-align:top;">Per night</td><td style="padding:0 8px 8px;text-align:right;">'
      + (kwh === null ? 'n/a' : _reFmt(kwh / nights, 2) + ' kWh') + '<br>' + (m3 === null ? 'n/a' : _reFmt(m3 / nights, 3) + ' m³') + '</td><td style="padding:0 8px 8px;' + R + 'vertical-align:top;">'
      + _rePeso(c && c.perNight) + '</td></tr>';
  }
  var notes = [];
  if (c && c.electric) {
    var rm = String(c.electric.rateMonth || ''), ck = String((v.stay && v.stay.checkout) || '').slice(0, 7);
    notes.push('Electric: kWh × ₱' + _reFmt(c.electric.phpPerKwh, 4) + ', SOCOTECO II\'s ' + _reMonthName(rm) + ' rate'
      + (ck && rm && rm !== ck ? ' (' + _reMonthName(ck) + ' not posted yet).' : '.'));
  } else if (c && kwh !== null) notes.push('Electric: no rate on file yet, so no cost.');
  if (c && c.water) {
    notes.push('Water: ₱' + _reFmt(c.water.minPhp, 0) + ' monthly minimum ÷ ' + c.water.daysInMonth + ' days = ' + _rePeso(c.water.nightMinPhp)
      + ' a night. Use above ' + _reFmt(c.water.minM3 / c.water.daysInMonth, 2) + ' m³ a night adds ₱' + _reFmt(c.water.tierPhp, 2) + ' per m³.');
  }
  if (!c && v && v.orderMsg) notes.push('No cost: a meter reading is lower than the last one.');
  else if (!c) notes.push('No cost worked out for this report.');
  return '<table width="100%" cellpadding="0" cellspacing="0" style="background:' + RE_PAPER + ';border:1px solid ' + RE_SAND + ';border-radius:10px;margin-bottom:20px;">'
    + '<tr><td colspan="3" style="padding:10px 12px 6px;font-weight:700;color:' + RE_INK + ';font-size:0.92em;">💡 Utilities this booking <span style="font-weight:400;color:' + RE_GREY + ';">(estimate)</span>'
    + '<span style="display:block;font-weight:400;font-size:0.82em;color:' + RE_BROWN + ';margin-top:2px;">' + stay + nights + ' night' + (nights === 1 ? '' : 's') + '</span></td></tr>'
    + rows
    + '<tr><td colspan="3" style="padding:8px 12px 10px;font-size:0.75em;color:' + RE_BROWN + ';border-top:1px solid ' + RE_SAND + ';">' + notes.map(_esc).join('<br>') + '</td></tr>'
    + '</table>';
}

function _reThumb(p, cid, cleanDay) {
  var t = _reDate(p.takenAt);
  var cap = p.sameAs ? 'Same as ' + p.sameAs
    : t ? (_reDay(t) === cleanDay ? _reHm(t) : _reDayShort(_reDay(t)) + ' ' + _reHm(t)) : 'Photo ' + (p.index + 1);
  var bd = p.flagged ? '2px solid ' + RE_BROWN : '1px solid ' + RE_SAND;
  return '<td width="33%" style="padding:4px;vertical-align:top;text-align:center;">'
    + '<a href="' + _esc(_reView(p.url)) + '" style="text-decoration:none;"><img src="cid:' + cid + '" width="100%" alt="' + _esc(cap + '. Tap to zoom.')
    + '" style="display:block;width:100%;height:auto;border:' + bd + ';"></a>'
    + '<span style="display:block;font-size:0.75em;color:' + (p.flagged ? RE_INK : RE_GREY) + ';font-weight:400;margin-top:3px;">'
    + _esc(cap) + '</span></td>';
}

function _reMore(n, url) {
  return '<td width="33%" style="padding:4px;vertical-align:middle;text-align:center;"><a href="' + _esc(url) + '" style="display:block;background:' + RE_PAPER
    + ';border:1px dashed ' + RE_LINE + ';border-radius:6px;padding:26px 4px;color:' + RE_INK + ';font-weight:700;font-size:0.85em;text-decoration:none;">+' + n
    + ' more<br><span style="font-weight:400;color:' + RE_GREY + ';">in Drive</span></a></td>';
}

/* The card checklist (Dec 31 2026) writes the e-mail itself and marks where the cost goes. Here its photo links, which stop working after
   15 minutes, become the Drive copies (shown inline), and the checks and the cost worked out by submit-cleaning go in at the mark. */
var RE_COSTS = '<!--C8:COSTS-->';
function _rePageEmail(pageHtml, middle, reportPhotos, cidFor) {
  var html = pageHtml.split(RE_COSTS).join(middle ? '<tr><td style="padding:18px 24px 0;border-top:1px solid #E6E0D9">' + middle + '</td></tr>' : '');
  reportPhotos.forEach(function(p) {
    if (!p.srcFileId) return;
    var at = '="[^"]*' + String(p.srcFileId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^"]*"', src = new RegExp('src' + at, 'g');
    if (src.test(html)) { var cid = cidFor(p); if (cid) html = html.replace(src, 'src="cid:' + cid + '"'); }
    html = html.replace(new RegExp('href' + at, 'g'), function() { return 'href="' + _esc(_reView(p.url)) + '"'; });
  });
  return html;
}

function _buildReportEmailV2(d, payload, reportPhotos) {
  payload = payload || {};
  reportPhotos = (reportPhotos || []).filter(function(p) { return p && p.url; });
  var v = (payload.verified && payload.verified.v === 1) ? payload.verified : null;
  var meters = _reMeterPhotos(reportPhotos, payload);
  var found = _reFindings(d, payload, v, reportPhotos, meters);
  var inline = {}, n = 0;
  function cidFor(p) {
    var blob = _reBlob(p);
    if (!blob) return null;
    var cid = 'p' + (++n);
    inline[cid] = blob;
    return cid;
  }
  var rate = Number(d.rate) || 0;
  var rateColor = rate === 100 ? RE_GREEN : rate >= 80 ? RE_BROWN : RE_RED;
  var cleanDay = String(d.cleaningDate || '');

  // summary: photo times under Time
  var times = [];
  reportPhotos.forEach(function(p) { if (!_reIsMeter(p.section)) { var t = _reDate(p.takenAt); if (t) times.push(t); } });
  times.sort(function(a, b) { return a - b; });
  var mt = meters.electric ? _reDate(meters.electric.takenAt) : null;
  var span = [];
  if (times.length) {
    var a = times[0], b = times[times.length - 1];
    var sameDay = _reDay(a) === _reDay(b) && _reDay(a) === cleanDay;
    span.push('Photos ' + (sameDay ? _reHm(a) + ' to ' + _reHm(b)
      : _reDayShort(_reDay(a)) + ' ' + _reHm(a) + ' to ' + _reDayShort(_reDay(b)) + ' ' + _reHm(b)));
  }
  if (mt) span.push('meters ' + (_reDay(mt) === cleanDay ? '' : _reDayShort(_reDay(mt)) + ' ') + _reHm(mt));
  var nightsLabel = d.numberOfNights > 0 ? d.numberOfNights + ' night' + (d.numberOfNights !== 1 ? 's' : '') : 'n/a';

  var summary = '<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;background:' + RE_PAPER + ';border-radius:10px;overflow:hidden;border:1px solid ' + RE_SAND + ';">'
    + '<tr>' + _reCell('Property', _esc(d.unitName)) + _reCell('Cleaning Date', _esc(/^\d{4}-\d{2}-\d{2}$/.test(String(d.cleaningDate)) ? _reDayShort(d.cleaningDate) + ' ' + String(d.cleaningDate).slice(0, 4) : (d.cleaningDate ? _formatReadableDate(d.cleaningDate) : 'n/a'))) + '</tr>'
    + '<tr>' + _reCell('Cleaner', _esc(d.cleanerName))
    + _reCell('Time', _esc(d.startTime) + ' → ' + _esc(d.endTime) + (d.elapsedTime && d.elapsedTime !== '—' ? ' (' + _esc(d.elapsedTime) + ')' : ''),
        span.length ? '<span style="display:block;font-size:0.8em;color:' + RE_GREY + ';margin-top:3px;">' + _esc(span.join(' · ')) + '</span>' : '') + '</tr>'
    + '<tr>' + _reCell('Last Guest', _esc(d.lastGuestName || 'n/a')) + _reCell('Nights Stayed', _esc(nightsLabel)) + '</tr>'
    + '<tr><td style="padding:12px 14px;" colspan="2"><span style="' + RE_LBL + 'margin-bottom:4px;">Completion</span>'
    + '<strong style="color:' + rateColor + ';font-size:1.3em;">' + rate + '%</strong>'
    + '<span style="color:' + RE_GREY + ';font-size:0.85em;margin-left:6px;">(' + d.done + ' / ' + d.total + ' items)</span></td></tr></table>';

  var urgent = '';
  if (d.urgentText) {
    var ul = String(d.urgentText).split('\n').filter(function(l) { return l.trim(); });
    urgent = '<div style="background:#fef0f1;border:2px solid ' + RE_RED + ';border-radius:12px;padding:1rem 1.25rem;margin-bottom:20px;">'
      + '<p style="font-weight:700;color:' + RE_RED + ';font-size:1.05em;margin:0 0 0.75rem;">🚨 Urgent: action required</p>'
      + ul.map(function(l) { return '<div style="padding:0.35rem 0;border-bottom:1px solid #fde2e4;color:' + RE_BROWN + ';">' + _esc(l) + '</div>'; }).join('')
      + '</div>';
  }

  var verifier = '';
  if (found.warn.length || found.ok.length) {
    var k = found.warn.length;
    verifier = '<div style="background:' + RE_PAPER + ';border:1px solid ' + (k ? RE_BROWN : RE_LINE) + ';border-radius:12px;padding:14px 18px;margin-bottom:20px;">'
      + '<p style="font-weight:700;color:' + RE_INK + ';margin:0 0 8px;font-size:1em;">🔎 Verifier · '
      + (k ? k + (k === 1 ? ' thing' : ' things') + ' to look at' : 'all clear') + '</p>'
      + '<table cellpadding="0" cellspacing="0" width="100%">'
      + found.warn.map(function(f) { return _reLine(true, f.text); }).join('')
      + found.ok.map(function(t) { return _reLine(false, t); }).join('')
      + '</table></div>';
  }

  // meter readings: two smaller cards side by side
  var e = v && v.electric, w = v && v.water;
  var both = e && w && e.photo && w.photo && e.photo.status === 'match' && w.photo.status === 'match';
  var anyBad = [e, w].some(function(f) { return f && f.photo && (f.photo.status === 'mismatch' || f.photo.status === 'unreadable'); });
  var badge = both ? '✓ Verified' : anyBad ? '⚠ Check' : '';
  var eCid = meters.electric ? cidFor(meters.electric) : null, wCid = meters.water ? cidFor(meters.water) : null;
  var meterBox = '<div style="background-color:#eaf4f0;background:linear-gradient(135deg,#eaf4f0,#e4f2ea);border:1px solid ' + RE_GREEN + ';border-radius:12px;padding:14px 16px;margin-bottom:20px;">'
    + '<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px;"><tr><td style="font-weight:700;color:' + RE_GREEN + ';font-size:1em;">⚡💧 Meter Readings</td>'
    + '<td style="text-align:right;font-size:0.8em;font-weight:700;color:' + (anyBad ? RE_BROWN : RE_GREEN) + ';white-space:nowrap;">' + badge + '</td></tr></table>'
    + '<table width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>'
    + _reMeterCard(meters.electric, eCid, '⚡', 'Electric', e, d.electricReading, 'kWh', 0, d.cleanerName)
    + '<td width="4%"></td>'
    + _reMeterCard(meters.water, wCid, '💧', 'Water', w, d.waterReading, 'm³', 3, d.cleanerName)
    + '</tr></table>'
    + ((eCid || wCid) ? '<p style="margin:10px 0 0;font-size:0.75em;color:' + RE_BROWN + ';text-align:center;">🔍 Tap a photo to open it full size and zoom. The meter photos are also attached.</p>' : '')
    + '</div>';

  var util = _reUtilities(d, v);

  // critical items (as today)
  var crit = '';
  var critItems = [];
  (d.checklistDetails || []).forEach(function(s) { (s.items || []).forEach(function(i) { if (i.critical) critItems.push(i); }); });
  if (critItems.length) {
    var allOk = critItems.every(function(i) { return i.checked; });
    crit = '<div style="margin-bottom:20px;"><p style="font-weight:700;color:' + (allOk ? RE_GREEN : RE_RED) + ';font-size:1em;margin:0 0 8px;">'
      + (allOk ? '✅' : '⚠️') + ' Critical Items Summary</p>'
      + '<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid ' + RE_SAND + ';font-size:0.88em;">'
      + '<tr style="background:' + (allOk ? '#e6f4ee' : '#fef0f1') + ';"><th style="padding:8px 12px;text-align:left;font-size:0.75em;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:' + RE_BROWN + ';width:70%;">Item</th>'
      + '<th style="padding:8px 12px;text-align:center;font-size:0.75em;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;color:' + RE_BROWN + ';width:30%;">Status</th></tr>'
      + critItems.map(function(it, i) {
          return '<tr style="background:' + (i % 2 ? RE_PAPER : '#ffffff') + ';border-top:1px solid ' + RE_SAND + ';"><td style="padding:9px 12px;color:' + RE_INK + ';">' + _esc(it.text) + '</td>'
            + '<td style="padding:9px 12px;text-align:center;">' + (it.checked ? '<span style="color:' + RE_GREEN + ';font-weight:700;">✅ All Good</span>' : '<span style="color:' + RE_RED + ';font-weight:700;">⚠️ Issue</span>') + '</td></tr>';
        }).join('')
      + '</table></div>';
  }

  // notes: the stay dates note is left out when the utilities table shows the dates
  var notesBlock = '';
  var regular = (d.notesArr || []).filter(function(x) {
    return !x.isUrgent && !(util && /^stay dates$/i.test(String(x.section || '').trim()));
  });
  if (regular.length) {
    notesBlock = '<div style="background:' + RE_PAPER + ';border:1px solid ' + RE_LINE + ';border-radius:10px;padding:1rem 1.25rem;margin-bottom:20px;">'
      + '<p style="font-weight:700;color:' + RE_INK + ';margin:0 0 0.6rem;">📝 Notes</p>'
      + regular.map(function(x) {
          return '<div style="padding:0.35rem 0;border-bottom:1px solid ' + RE_SAND + ';"><strong style="color:' + RE_INK + ';">' + _esc(x.section || 'Note') + ':</strong> '
            + '<span style="color:' + RE_BROWN + ';">' + _esc(x.text || '') + '</span></div>';
        }).join('')
      + '</div>';
  }

  // photos by section, meters left out (shown above)
  var order = [], groups = {};
  reportPhotos.forEach(function(p) {
    if (_reIsMeter(p.section)) return;
    if (!groups[p.section]) { groups[p.section] = []; order.push(p.section); }
    groups[p.section].push(p);
  });
  var sectionNotes = {};
  found.warn.forEach(function(f) { if (f.section) (sectionNotes[f.section] = sectionNotes[f.section] || []).push(f.note); });
  var photosBlock = '';
  order.forEach(function(s) {
    var list = groups[s].slice().sort(function(a, b) { return a.index - b.index; });
    var pick = list.filter(function(p) { return p.flagged; }).concat(list.filter(function(p) { return !p.flagged; })).slice(0, RE_THUMBS)
      .sort(function(a, b) { return a.index - b.index; });
    var cells = [];
    pick.forEach(function(p) { var cid = cidFor(p); if (cid) cells.push(_reThumb(p, cid, cleanDay)); });
    var rest = list.length - cells.length;
    if (rest > 0) cells.push(_reMore(rest, list[0].folderUrl || d.reportFolderUrl || '#'));
    while (cells.length % 3) cells.push('<td width="33%"></td>');
    var rows = '';
    for (var i = 0; i < cells.length; i += 3) rows += '<tr>' + cells.slice(i, i + 3).join('') + '</tr>';
    var note = (sectionNotes[s] || []).map(function(t) {
      return '<p style="margin:0 0 6px;font-size:0.82em;color:' + RE_INK + ';">⚠ ' + _esc(t) + '</p>';
    }).join('');
    photosBlock += '<div style="margin-bottom:1.25rem;"><p style="font-weight:700;color:' + RE_INK + ';font-size:0.82em;text-transform:uppercase;letter-spacing:1px;margin:0 0 0.4rem;border-bottom:2px solid ' + RE_SAND + ';padding-bottom:0.3rem;">'
      + _esc(_reLabel(s, payload.sectionNames)) + ' <span style="font-weight:400;color:' + RE_GREY + ';text-transform:none;letter-spacing:0;">· ' + list.length + (list.length === 1 ? ' photo' : ' photos') + '</span></p>'
      + note + '<table width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;">' + rows + '</table></div>';
  });
  if (!photosBlock) photosBlock = '<p style="color:' + RE_GREY + ';font-size:0.9em;">No photos were attached.</p>';

  var checklist = '';
  (d.checklistDetails || []).forEach(function(section) {
    checklist += '<h4 style="margin:1.2rem 0 0.4rem;color:' + RE_GREEN + ';font-size:0.95em;border-bottom:1px solid ' + RE_SAND + ';padding-bottom:3px;">'
      + _esc(section.icon || '') + ' ' + _esc(section.title) + '</h4><ul style="list-style:none;padding-left:8px;margin:0;">';
    (section.items || []).forEach(function(item) {
      var urg = (item.text || '').indexOf('[URGENT]') !== -1;
      checklist += '<li style="margin-bottom:4px;' + (urg ? 'background:#fff5f5;padding:2px 6px;border-radius:4px;' : '') + '">'
        + (item.checked ? '✅' : '<span style="color:' + RE_RED + ';">☐</span>') + ' <span style="color:' + RE_INK + ';">' + _esc(item.text || '') + '</span></li>';
    });
    checklist += '</ul>';
  });

  var now = new Date();
  var html = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>'
    + '<body style="font-family:Arial,Helvetica,sans-serif;background:#f5f4f0;margin:0;padding:16px;">'
    + '<div style="max-width:660px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 4px 18px rgba(0,0,0,0.1);">'
    + '<div style="background-color:' + RE_INK + ';background:linear-gradient(135deg,' + RE_INK + ' 0%,' + RE_BROWN + ' 100%);padding:28px 24px;text-align:center;">'
    + '<h1 style="font-family:Georgia,serif;color:#ffffff;margin:0;font-size:1.7rem;letter-spacing:1px;">CASCADE HIDEAWAY</h1>'
    + '<p style="color:' + RE_SAND + ';margin:6px 0 0;font-size:0.82rem;text-transform:uppercase;letter-spacing:2px;">Cleaning &amp; Turn-over Report</p></div>'
    + '<div style="padding:24px 20px;">'
    + summary + urgent + verifier + meterBox + util + crit + notesBlock
    + '<h3 style="color:' + RE_INK + ';border-top:1px solid ' + RE_SAND + ';padding-top:16px;margin:20px 0 12px;font-size:1.05em;">📸 Photos by Section</h3>'
    + photosBlock
    + '<p style="margin-top:20px;font-size:0.82em;color:' + RE_GREY + ';"><a href="' + _esc(d.reportFolderUrl || '#') + '" style="color:' + RE_INK + ';">📁 View All Photos in Drive</a></p>'
    + '<h3 style="color:' + RE_INK + ';border-top:1px solid ' + RE_SAND + ';padding-top:16px;margin:20px 0 6px;font-size:1.05em;">📋 Full Checklist Details</h3>'
    + checklist
    + '</div>'
    + '<div style="background:' + RE_INK + ';padding:16px;text-align:center;">'
    + '<p style="color:rgba(255,255,255,0.7);margin:0;font-size:0.8em;">Cascade Hideaway automated report</p>'
    + '<p style="color:rgba(255,255,255,0.55);margin:6px 0 0;font-size:0.72em;">Generated: '
    + _reDayShort(_reDay(now)) + ' ' + _reDay(now).slice(0, 4) + ', ' + _reHm(now) + ' Manila time</p></div>'
    + '</div></body></html>';

  var page = String(payload.emailHtml || '');
  if (page.indexOf(RE_COSTS) >= 0) { inline = {}; n = 0; html = _rePageEmail(page, verifier + util, reportPhotos, cidFor); }

  var attachments = [];
  [['electric', meters.electric], ['water', meters.water]].forEach(function(x) {
    var blob = x[1] ? _reBlob(x[1]) : null;
    var ext = (/\.(jpe?g|png|webp|heic)$/i.exec(String(x[1] && x[1].name || '')) || [0, 'jpg'])[1].toLowerCase();
    if (blob) attachments.push(blob.copyBlob().setName(x[0] + '_meter_' + cleanDay + '.' + ext));
  });
  var bytes = 0;
  Object.keys(inline).forEach(function(k) { bytes += inline[k].getBytes().length; });
  attachments.forEach(function(b) { bytes += b.getBytes ? b.getBytes().length : 0; });
  if (bytes > 15 * 1024 * 1024) throw new Error('report e-mail too large: ' + bytes + ' bytes');
  return { html: html, inlineImages: inline, attachments: attachments };
}
