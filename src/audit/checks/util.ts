import type { AuditCategoryId, AuditFinding, AuditFindingStatus } from '../types';

/** Creates a stable audit finding. */
export function finding(
  category: AuditCategoryId,
  id: string,
  status: AuditFindingStatus,
  title: string,
  details: Partial<Omit<AuditFinding, 'category' | 'id' | 'status' | 'title'>> = {}
): AuditFinding {
  return {
    category,
    id,
    status,
    title,
    weight: details.weight ?? (status === 'info' || status === 'skip' ? 0 : 1),
    ...details,
  };
}

/** Escapes a string for use inside a regular expression. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Returns a 1-based line number for a character index. */
export function lineOf(text: string, index: number): number {
  return text.slice(0, Math.max(0, index)).split('\n').length;
}

/** Returns true for JavaScript/TypeScript files that can affect runtime behaviour. */
export function isRuntimeSource(file: string): boolean {
  return (
    /\.(?:c|m)?[jt]s$/i.test(file) &&
    !file.startsWith('test/') &&
    !file.startsWith('tests/') &&
    !file.startsWith('scripts/')
  );
}
