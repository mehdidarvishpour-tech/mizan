import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCreateDatabaseSql,
  buildStorageLocationMessage,
  extractWindowsDriveLetter,
  selectPreferredDataDirectory,
  validateCustomDataDirectory,
} from '../server/sqlStoragePath.ts';

test('extractWindowsDriveLetter normalizes Windows paths', () => {
  assert.equal(extractWindowsDriveLetter('d:\\MizanData\\Mizan.mdf'), 'D');
  assert.equal(extractWindowsDriveLetter('C:/Program Files/SQL/data.mdf'), 'C');
  assert.equal(extractWindowsDriveLetter('/var/opt/mssql/data/Mizan.mdf'), null);
  assert.equal(extractWindowsDriveLetter(null), null);
});

test('selectPreferredDataDirectory picks non-C drive with most free space', () => {
  const result = selectPreferredDataDirectory([
    { drive: 'C:', freeSpaceMb: 500_000 },
    { drive: 'D:', freeSpaceMb: 50_000 },
    { drive: 'E:', freeSpaceMb: 200_000 },
  ]);
  assert.equal(result.directory, 'E:\\MizanData');
  assert.equal(result.driveLetter, 'E');
  assert.equal(result.isNonSystemDrive, true);
  assert.equal(result.reason, 'non_system_drive');
});

test('selectPreferredDataDirectory chooses D: over C: even when C: has more space', () => {
  const result = selectPreferredDataDirectory([
    { drive: 'C:\\', freeSpaceMb: 900_000 },
    { drive: 'D:\\', freeSpaceMb: 10_000 },
  ]);
  assert.equal(result.directory, 'D:\\MizanData');
  assert.equal(result.driveLetter, 'D');
  assert.equal(result.isNonSystemDrive, true);
  assert.equal(result.reason, 'non_system_drive');
});

test('selectPreferredDataDirectory blocks C: when only C: exists (never falls back to C:)', () => {
  const withDefault = selectPreferredDataDirectory(
    [{ drive: 'C:', freeSpaceMb: 100_000 }],
    { instanceDefaultDataPath: 'C:\\SQLData\\' }
  );
  assert.equal(withDefault.directory, null);
  assert.equal(withDefault.driveLetter, 'C');
  assert.equal(withDefault.isNonSystemDrive, false);
  assert.equal(withDefault.reason, 'blocked_system_drive');
  assert.ok(withDefault.error && withDefault.error.includes('C:'));

  const withoutDefault = selectPreferredDataDirectory([{ drive: 'C:', freeSpaceMb: 100_000 }]);
  assert.equal(withoutDefault.directory, null);
  assert.equal(withoutDefault.driveLetter, 'C');
  assert.equal(withoutDefault.isNonSystemDrive, false);
  assert.equal(withoutDefault.reason, 'blocked_system_drive');
  assert.ok(withoutDefault.error && withoutDefault.error.includes('C:'));
});

test('validateCustomDataDirectory accepts safe Windows paths and rejects unsafe ones', () => {
  const ok1 = validateCustomDataDirectory('D:\\MizanData\\');
  assert.equal(ok1.ok, true);
  if (ok1.ok) assert.equal(ok1.path, 'D:\\MizanData');

  const ok2 = validateCustomDataDirectory('E:/Accounting/Data');
  assert.equal(ok2.ok, true);
  if (ok2.ok) assert.equal(ok2.path, 'E:\\Accounting\\Data');

  assert.equal(validateCustomDataDirectory('D:\\..\\Windows').ok, false);
  assert.equal(validateCustomDataDirectory("D:\\Mizan'Data").ok, false);
  assert.equal(validateCustomDataDirectory('D:\\Mizan;DROP TABLE x').ok, false);
  assert.equal(validateCustomDataDirectory('D:\\Mizan--comment').ok, false);
  assert.equal(validateCustomDataDirectory('/var/opt/mssql').ok, false);
});

test('buildCreateDatabaseSql generates safe ON PRIMARY / LOG ON SQL and validates database names', () => {
  const built = buildCreateDatabaseSql('Mizan_Co_MAIN_FY1405', 'D:\\MizanData');
  assert.equal(built.dataFilePath, 'D:\\MizanData\\Mizan_Co_MAIN_FY1405.mdf');
  assert.equal(built.logFilePath, 'D:\\MizanData\\Mizan_Co_MAIN_FY1405_log.ldf');
  assert.match(built.sqlText, /CREATE DATABASE \[Mizan_Co_MAIN_FY1405\]/);
  assert.match(built.sqlText, /ON PRIMARY/);
  assert.match(built.sqlText, /LOG ON/);
  assert.match(built.sqlText, /D:\\MizanData\\Mizan_Co_MAIN_FY1405\.mdf/);
  assert.match(built.sqlText, /D:\\MizanData\\Mizan_Co_MAIN_FY1405_log\.ldf/);

  const noDir = buildCreateDatabaseSql('Mizan_Co_MAIN_FY1405', null);
  assert.equal(noDir.sqlText, 'CREATE DATABASE [Mizan_Co_MAIN_FY1405];');
  assert.equal(noDir.dataFilePath, null);
  assert.equal(noDir.logFilePath, null);

  assert.throws(() => buildCreateDatabaseSql('Bad;Name', 'D:\\MizanData'));
});

test('buildStorageLocationMessage creates clear Persian notices for non-C and C drives', () => {
  const nonC = buildStorageLocationMessage(
    'D:\\MizanData\\Mizan_Co_MAIN_FY1405.mdf',
    true,
    'non_system_drive'
  );
  assert.equal(nonC.isNonSystemDrive, true);
  assert.equal(nonC.driveLetter, 'D');
  assert.equal(nonC.storageDirectory, 'D:\\MizanData');
  assert.match(nonC.message, /درایو غیر از ویندوز \(D:\)/);
  assert.match(nonC.message, /ایجاد و ذخیره شد/);

  const sysC = buildStorageLocationMessage(
    'C:\\MizanData\\Mizan_Co_MAIN_FY1405.mdf',
    true,
    'system_drive_fallback'
  );
  assert.equal(sysC.isNonSystemDrive, false);
  assert.equal(sysC.driveLetter, 'C');
  assert.match(sysC.message, /هشدار مهم:/);
  assert.match(sysC.message, /درایو ویندوز \(C:\)/);
  assert.match(sysC.message, /غیر از C:/);
});
