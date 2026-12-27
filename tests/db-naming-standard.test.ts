import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFiscalDatabaseName,
  parseFiscalYear,
  parseMizanDatabaseName,
  pickRecommendedMizanDatabase,
  sortDiscoveredDatabases,
} from '../shared/dbNamingStandard.ts';

test('buildFiscalDatabaseName نام استاندارد شرکت و سال مالی را تولید و ورودی نامعتبر را رد می‌کند', () => {
  const real = buildFiscalDatabaseName({
    companyCode: 'main-shop',
    fiscalYear: '۱۴۰۵',
    isSandbox: false,
  });
  assert.equal(real.ok, true);
  if (real.ok) {
    assert.equal(real.databaseName, 'Mizan_Co_MAIN_SHOP_FY1405');
    assert.equal(real.fiscalYear, 1405);
    assert.equal(real.companyCode, 'MAIN_SHOP');
    assert.equal(real.isSandbox, false);
  }

  const sandbox = buildFiscalDatabaseName({
    companyCode: 'demo',
    fiscalYear: 1404,
    isSandbox: true,
  });
  assert.equal(sandbox.ok, true);
  if (sandbox.ok) {
    assert.equal(sandbox.databaseName, 'Mizan_Sandbox_DEMO_FY1404');
    assert.equal(sandbox.isSandbox, true);
  }

  const badCode = buildFiscalDatabaseName({ companyCode: 'a', fiscalYear: 1405 });
  assert.equal(badCode.ok, false);

  const badYear = buildFiscalDatabaseName({ companyCode: 'MAIN', fiscalYear: '12' });
  assert.equal(badYear.ok, false);
});

test('parseFiscalYear اعداد فارسی و انگلیسی سال شمسی و میلادی معتبر را می‌پذیرد', () => {
  assert.equal(parseFiscalYear('۱۴۰۴'), 1404);
  assert.equal(parseFiscalYear('1405'), 1405);
  assert.equal(parseFiscalYear(2026), 2026);
  assert.equal(parseFiscalYear('999'), null);
  assert.equal(parseFiscalYear('1600'), null);
});

test('parseMizanDatabaseName دیتابیس‌های استاندارد، قدیمی، مرکزی و غیراستاندارد را تفکیک می‌کند', () => {
  const std = parseMizanDatabaseName('Mizan_Co_MAIN_FY1405');
  assert.equal(std.kind, 'standard_fiscal');
  assert.equal(std.companyCode, 'MAIN');
  assert.equal(std.fiscalYear, 1405);
  assert.equal(std.followsStandard, true);

  const sb = parseMizanDatabaseName('Mizan_Sandbox_QA_FY1404');
  assert.equal(sb.kind, 'standard_fiscal');
  assert.equal(sb.isSandbox, true);
  assert.equal(sb.fiscalYear, 1404);

  const legacy = parseMizanDatabaseName('MizanDB');
  assert.equal(legacy.kind, 'legacy_mizan');
  assert.equal(legacy.isMizanNaming, true);
  assert.equal(legacy.followsStandard, false);

  const master = parseMizanDatabaseName('Mizan_MasterDB');
  assert.equal(master.kind, 'master');
  assert.equal(master.followsStandard, true);

  const other = parseMizanDatabaseName('Payroll_Legacy');
  assert.equal(other.kind, 'other');
  assert.equal(other.isMizanNaming, false);
});

test('sortDiscoveredDatabases و pickRecommendedMizanDatabase جدیدترین سال مالی استاندارد را در اولویت قرار می‌دهند', () => {
  const items = [
    { name: 'OtherAppDB', isMizanDb: false },
    { name: 'MizanDB', isMizanDb: true },
    { name: 'Mizan_MasterDB', isMizanDb: true },
    { name: 'Mizan_Co_MAIN_FY1403', isMizanDb: true },
    { name: 'Mizan_Co_MAIN_FY1405', isMizanDb: true },
    { name: 'Mizan_Co_MAIN_FY1404', isMizanDb: true },
  ];

  const sorted = sortDiscoveredDatabases(items);
  assert.deepEqual(
    sorted.map((d) => d.name),
    [
      'Mizan_Co_MAIN_FY1405',
      'Mizan_Co_MAIN_FY1404',
      'Mizan_Co_MAIN_FY1403',
      'MizanDB',
      'Mizan_MasterDB',
      'OtherAppDB',
    ]
  );
  assert.equal(pickRecommendedMizanDatabase(items), 'Mizan_Co_MAIN_FY1405');
});
