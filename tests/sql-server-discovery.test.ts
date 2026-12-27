import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSqlBrowserResponse } from '../server/sqlServerDiscovery.ts';

test('parseSqlBrowserResponse پاسخ رسمی MC-SQLR را برای چندین Instance به‌درستی تجزیه می‌کند', () => {
  const payloadText =
    'ServerName;WIN-SRV01;InstanceName;MSSQLSERVER;IsClustered;No;Version;16.0.1000.6;tcp;1433;;' +
    'ServerName;WIN-SRV01;InstanceName;SQLEXPRESS;IsClustered;No;Version;16.0.4105.2;tcp;50412;;';
  const body = Buffer.from(payloadText, 'utf8');
  const frame = Buffer.alloc(3 + body.length);
  frame[0] = 0x05;
  frame.writeUInt16LE(body.length, 1);
  body.copy(frame, 3);

  const parsed = parseSqlBrowserResponse(frame, '192.168.1.10');
  assert.equal(parsed.length, 2);

  assert.equal(parsed[0]?.serverAddress, '192.168.1.10');
  assert.equal(parsed[0]?.instanceName, undefined);
  assert.equal(parsed[0]?.port, 1433);
  assert.equal(parsed[0]?.version, '16.0.1000.6');

  assert.equal(parsed[1]?.serverAddress, '192.168.1.10\\SQLEXPRESS');
  assert.equal(parsed[1]?.instanceName, 'SQLEXPRESS');
  assert.equal(parsed[1]?.port, 50412);
});

test('parseSqlBrowserResponse بسته‌های نامعتبر یا خالی را ایمن رد می‌کند', () => {
  assert.deepEqual(parseSqlBrowserResponse(Buffer.alloc(0)), []);
  assert.deepEqual(parseSqlBrowserResponse(Buffer.from([0x04, 0x00, 0x00, 0x00])), []);
});
