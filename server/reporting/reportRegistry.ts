import {
  ReportEngineError,
  type ServerReportDefinition,
  type ServerReportPublicMeta,
} from './reportTypes.ts';

/**
 * Extensible Report Registry.
 * Each report is registered under a unique ID so new reports can be plugged in
 * cleanly without modifying the Report Engine itself.
 */
export class ReportRegistry {
  private definitions = new Map<string, ServerReportDefinition>();

  register(def: ServerReportDefinition): this {
    const id = def.id.trim();
    if (!/^[a-z0-9_]{2,64}$/.test(id)) {
      throw new ReportEngineError(400, 'INVALID_REPORT_ID', `شناسه گزارش «${id}» نامعتبر است.`);
    }
    if (this.definitions.has(id)) {
      throw new Error(`گزارش با شناسه تکراری «${id}» قبلاً در رجیستری ثبت شده است.`);
    }
    this.definitions.set(id, { ...def, id });
    return this;
  }

  registerAll(defs: ReadonlyArray<ServerReportDefinition>): this {
    for (const def of defs) this.register(def);
    return this;
  }

  get(id: string): ServerReportDefinition | undefined {
    return this.definitions.get(id);
  }

  has(id: string): boolean {
    return this.definitions.has(id);
  }

  list(): ServerReportDefinition[] {
    return Array.from(this.definitions.values());
  }

  toPublicMeta(def: ServerReportDefinition): ServerReportPublicMeta {
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      domain: def.domain,
      exclusionPolicy: def.exclusionPolicy,
      dateColumnKey: def.dateColumnKey,
      columns: def.columns.map(({ sqlColumn: _hidden, ...rest }) => rest),
      kpis: def.kpis ? [...def.kpis] : [],
      isHeavy: Boolean(def.heavy?.isHeavy),
      maxDateSpanDays: def.heavy?.maxDateSpanDays,
      requiresSql: def.requiresSql !== false,
    };
  }
}
