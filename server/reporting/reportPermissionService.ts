import { hasPermission, type PublicUserDto } from '../authService.ts';
import {
  ReportEngineError,
  type ServerReportDefinition,
} from './reportTypes.ts';

/**
 * Server-side Report Permission Service (RBAC).
 * Always enforces permissions on the backend before any query runs.
 */
export class ReportPermissionService {
  canAccess(user: PublicUserDto | null | undefined, def: ServerReportDefinition): boolean {
    if (!user || !user.isActive) return false;
    const allowAdmin = def.allowAdminOverride !== false;
    if (allowAdmin && user.isAdmin) return true;
    if (!def.requiredAnyPermissions || def.requiredAnyPermissions.length === 0) {
      return true;
    }
    return def.requiredAnyPermissions.some((perm) => hasPermission(user, perm));
  }

  assertCanAccess(user: PublicUserDto | null | undefined, def: ServerReportDefinition): void {
    if (!user) {
      throw new ReportEngineError(
        401,
        'UNAUTHENTICATED',
        'برای اجرای گزارش ابتدا باید وارد حساب کاربری شوید.',
        'PERMISSION_DENIED'
      );
    }
    if (!this.canAccess(user, def)) {
      throw new ReportEngineError(
        403,
        'FORBIDDEN',
        `شما مجوز دسترسی به گزارش «${def.title}» را ندارید.`,
        'PERMISSION_DENIED'
      );
    }
  }

  filterAccessible(
    user: PublicUserDto | null | undefined,
    defs: ReadonlyArray<ServerReportDefinition>
  ): ServerReportDefinition[] {
    if (!user) return [];
    return defs.filter((def) => this.canAccess(user, def));
  }
}
