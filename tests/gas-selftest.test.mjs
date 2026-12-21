import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../Code.gs', import.meta.url), 'utf8');
function run({ drive = () => {}, sheet = () => {}, quota = 100 } = {}) {
  const ctx = {
    Logger: { log() {} },
    DriveApp: { getFolderById: () => ({ getName: drive }) },
    SpreadsheetApp: { openById: () => ({ getName: sheet }) },
    MailApp: { getRemainingDailyQuota: () => quota },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  };
  const doGet = new Function(...Object.keys(ctx), src + '\nreturn doGet;')(...Object.values(ctx));
  return JSON.parse(doGet({ parameter: { action: 'selftest' } }));
}

test('selftest passes when Drive, the sheet and mail answer', () => {
  assert.deepEqual(run(), { ok: true, checks: { drive: true, sheet: true, mail: true } });
});
test('refused Drive access fails, without exposing the error', () => {
  const r = run({ drive: () => { throw new Error('Access denied: DriveApp.'); } });
  assert.deepEqual(r, { ok: false, checks: { drive: false, sheet: true, mail: true } });
});
test('no mail quota fails', () => assert.equal(run({ quota: 0 }).ok, false));
