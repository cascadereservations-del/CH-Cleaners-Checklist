// Report e-mail v2 (ReportEmail.gs, Dec 2026): meter photos side by side, verifier findings, utilities, thumbnails, fallback.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import crypto from 'node:crypto'

const code = readFileSync(new URL('../Code.gs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')   // Windows checkouts have CRLF; pick() looks for LF
const pick = (name) => { const i = code.indexOf('function ' + name + '('); return code.slice(i, code.indexOf('\n}\n', i) + 3) }
const manila = (d, tz, pat) => {
  const q = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map(x => [x.type, x.value]))
  if (pat === 'yyyy-MM-dd') return `${q.year}-${q.month}-${q.day}`
  if (pat === 'HH:mm') return `${q.hour}:${q.minute}`
  return `${q.day}/${q.month}/${q.year}`
}
function load() {
  const ctx = {
    Utilities: { formatDate: manila, DigestAlgorithm: { MD5: 1 }, computeDigest: (a, b) => [...crypto.createHash('md5').update(Buffer.from(b)).digest()], base64Encode: (b) => Buffer.from(b).toString('base64') },
    DriveApp: { getFileById: () => { throw new Error('not in Drive') } },
  }
  vm.createContext(ctx)
  vm.runInContext(pick('_esc') + pick('_formatReadableDate') + readFileSync(new URL('../ReportEmail.gs', import.meta.url), 'utf8'), ctx)
  return ctx
}
const blob = (s) => ({ getBytes: () => [...Buffer.from(s)], copyBlob() { return { setName(n) { this.name = n; return this } } } })
const P = (section, index, bytes, takenAt, srcFileId) => ({ section, index, name: 'x', url: 'https://drive.google.com/file/d/' + bytes + '/view', fileId: 'f' + bytes, srcFileId, blob: blob(bytes), takenAt, flagged: false, folderUrl: 'https://drive.google.com/drive/folders/S' })
const d = { cleaningDate: '2026-12-16', cleanerName: 'Honey', unitName: 'Cascade Bria', startTime: '20:52', endTime: '21:04', elapsedTime: '12m',
  electricReading: '5006', waterReading: '96.636', deltaKwh: 18, deltaM3: 0.298, lastGuestName: 'Guest', numberOfNights: 1, rate: 100, done: 3, total: 3,
  urgentText: '', notesArr: [{ section: 'Stay Dates', text: '15 to 16 Dec' }], checklistDetails: [], reportFolderUrl: 'https://drive.google.com/drive/folders/R' }
const verified = (eStatus = 'match') => ({ v: 1, stay: { checkin: '2026-12-15', checkout: '2026-12-16', nights: 1 },
  electric: { typed: 5006, prev: 4988, delta: 18, photo: { status: eStatus, reading: eStatus === 'mismatch' ? 5060 : 5006 } },
  water: { typed: 96.636, prev: 96.338, delta: 0.298, photo: { status: 'match', reading: 96.636 } }, orderMsg: null,
  costs: { electric: { phpPerKwh: 12.0508, rateMonth: '2026-11', php: 216.91 }, water: { minPhp: 212, minM3: 10, daysInMonth: 31, nightMinPhp: 6.84, allowanceM3: 0.323, extraM3: 0, tierPhp: 23.05, php: 6.84 }, subtotal: 223.75, perNight: 223.75 } })
const photos = () => [P('section_meter', 0, 'W', null, 'fw'), P('section_meter', 1, 'E', null, 'fe'),
  P('section_bedroom', 0, 'B1', '2026-12-16T06:26:00Z'), P('section_kitchen', 0, 'K1', '2026-12-14T10:12:00Z'),
  P('section_afterclean', 0, 'A1', '2026-12-16T06:28:00Z'), P('section_afterclean', 1, 'B1', '2026-12-16T06:29:00Z')]
const meta = [{ fileId: 'fe', meter: 'electric', takenAt: '2026-12-16T12:56:00Z' }, { fileId: 'fw', meter: 'water' }]

test('two electric photos and no water photo: the second electric photo is not shown as water; unlabelled photos keep electric then water', () => {
  const r = load(), two = [P('section_meter', 0, 'E1', null, 'e1'), P('section_meter', 1, 'E2', null, 'e2')]
  const m = r._reMeterPhotos(two, { meterPhotoMeta: [{ fileId: 'e1', meter: 'electric' }, { fileId: 'e2', meter: 'electric' }] })
  assert.equal(m.electric, two[0]); assert.equal(m.water, null)
  const plain = r._reMeterPhotos(two, {})
  assert.equal(plain.electric, two[0]); assert.equal(plain.water, two[1])
})

test('meter cards sit side by side, electric found by meterPhotoMeta, both originals attached', () => {
  const r = load()._buildReportEmailV2(d, { verified: verified(), meterPhotoMeta: meta }, photos())
  const box = r.html.slice(r.html.indexOf('Meter Readings'), r.html.indexOf('Utilities this booking'))
  assert.equal((box.match(/<td width="48%"/g) || []).length, 2)
  assert.ok(box.indexOf('⚡ Electric') < box.indexOf('💧 Water'))
  assert.equal(r.inlineImages[box.match(/cid:(p\d+)/)[1]].getBytes().length, 1)   // the electric photo is 'E'
  assert.match(box, /✓ Verified/)
  assert.match(box, /typed by Honey · photo 20:56/)
  assert.match(box, /Last reading <strong[^>]*>4,988</)
  assert.match(box, />5,006 <span/)
  assert.match(box, />96\.636 <span/)
  assert.deepEqual(JSON.parse(JSON.stringify(r.attachments.map(a => a.name))), ['electric_meter_2026-12-16.jpg', 'water_meter_2026-12-16.jpg'])
})

test('verifier: old photos, a repeated photo, and the meter check', () => {
  const { html } = load()._buildReportEmailV2(d, { verified: verified(), meterPhotoMeta: meta }, photos())
  assert.match(html, /Verifier · 2 things to look at/)
  assert.match(html, /Kitchen &amp; Bathroom photos were taken on 14 Dec, 2 days before checkout\./)
  assert.match(html, /After Cleaning photo 2 is the same photo as Bedroom &amp; Living Room photo 1\./)
  assert.match(html, /Both meter readings match their photos\./)
  assert.match(html, />Same as Bedroom &amp; Living Room 1</)
})

test('a meter photo that reads another number is a finding and the badge says Check', () => {
  const { html } = load()._buildReportEmailV2(d, { verified: verified('mismatch'), meterPhotoMeta: meta }, photos())
  assert.match(html, /Electric photo reads 5,060 kWh, but 5,006 was typed\./)
  assert.match(html, /⚠ Check/)
  assert.doesNotMatch(html, /✓ Verified/)
})

test('utilities: costs, the rate month, the water split per night; the stay dates note is dropped', () => {
  const { html } = load()._buildReportEmailV2(d, { verified: verified(), meterPhotoMeta: meta }, photos())
  assert.match(html, /15 Dec → 16 Dec · 1 night/)
  assert.match(html, /₱216\.91/); assert.match(html, /₱6\.84/); assert.match(html, /₱223\.75/)
  assert.match(html, /November rate \(December not posted yet\)/)
  assert.match(html, /₱212 monthly minimum ÷ 31 days = ₱6\.84 a night/)
  assert.doesNotMatch(html, /Stay Dates/)
  assert.match(html, /Manila time</)
  assert.match(html, /\(estimate\)/)
  assert.doesNotMatch(html, /—|NaN|undefined/)
})

test('no verified block: no costs, still the use, no meter photo check', () => {
  const { html } = load()._buildReportEmailV2(d, {}, photos().filter(p => p.section !== 'section_kitchen' && p.index === 0))
  assert.match(html, /18\.00 kWh/)
  assert.match(html, /No cost worked out for this report\./)
  assert.doesNotMatch(html, /₱/)
  assert.doesNotMatch(html, /match their photos|✓ Verified|⚠ Check/)
  assert.match(html, /Every photo was taken around checkout\./)
})

test('more than three photos in a section: three thumbnails and a "+N more in Drive" tile', () => {
  const many = [0, 1, 2, 3, 4].map(i => P('section_preclean', i, 'Q' + i, '2026-12-16T04:2' + i + ':00Z'))
  const { html, inlineImages } = load()._buildReportEmailV2(d, {}, many)
  assert.equal(Object.keys(inlineImages).length, 3)
  assert.match(html, /Before Cleaning <span[^>]*>· 5 photos/)
  assert.match(html, />\+2 more<br>/)
})

test('Code.gs sends v2 with its images and falls back to the classic e-mail on any error', () => {
  assert.match(code, /try \{ emailV2 = _buildReportEmailV2\(emailArgs, payload, reportPhotos\); \}/)
  assert.match(code, /const htmlEmail = emailV2 \? emailV2\.html : _buildEmailHtml\(emailArgs\);/)
  assert.match(code, /mail\.inlineImages = emailV2\.inlineImages; mail\.attachments = emailV2\.attachments;/)
  assert.match(code, /reportPhotos\.push\(\{ section: sectionId, index: i,/)
})

test('mid-stay clean: photo dates are checked against the cleaning day, not the stay checkout', () => {
  const v = verified(); v.stay = { checkin: '2026-12-15', checkout: '2026-12-20', nights: 0 }
  const ph = [P('section_bedroom', 0, 'B1', '2026-12-16T06:26:00Z')]
  const { html } = load()._buildReportEmailV2(d, { verified: v, cleaningType: 'mid_stay' }, ph)
  assert.doesNotMatch(html, /days before checkout/)
})

test('section names keep their other emoji intact', () => {
  const { html } = load()._buildReportEmailV2(d, { sectionNames: { section_x: '🚿 Bathroom' } }, [P('section_x', 0, 'X', null)])
  assert.match(html, /🚿 Bathroom/)
  assert.doesNotMatch(html, /\uFFFD/)
})

test('the card checklist writes the e-mail: its photos become the Drive copies, the checks and the cost go in at the mark; any other report keeps this e-mail', () => {
  const src = 'https://x.supabase.co/storage/v1/object/sign/cleaning-photos/p/u/s/a1.jpg?token=t&amp;x=1'
  const ph = [...photos().slice(0, 2), P('section_afterclean', 0, 'A1', null, 'p/u/s/a1.jpg')]
  const page = '<table><tr><td>Bed <a href="' + src + '"><img src="' + src + '" alt="Bed"></a></td></tr><!--C8:COSTS--></table>'
  const r = load()._buildReportEmailV2(d, { verified: verified(), meterPhotoMeta: meta, emailHtml: page }, ph)
  assert.ok(!r.html.includes('supabase.co') && !r.html.includes('C8:COSTS'))
  assert.match(r.html, /<a href="https:\/\/drive\.google\.com\/file\/d\/A1\/view"><img src="cid:p1" alt="Bed">/)
  assert.deepEqual(Object.keys(r.inlineImages), ['p1'])
  assert.match(r.html, /Stay subtotal/); assert.match(r.html, /₱216\.91/); assert.match(r.html, /Verifier/)
  assert.equal(r.attachments.length, 2)
  assert.match(load()._buildReportEmailV2(d, { verified: verified(), emailHtml: '<p>old page</p>' }, ph).html, /CASCADE HIDEAWAY/)
})
