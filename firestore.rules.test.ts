/**
 * Verification specification for Firestore Security Rules ("Dirty Dozen" invariants).
 * Can be executed against @firebase/rules-unit-testing in an emulator environment.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actor: 'anonymous' | 'gvcn_10A1' | 'unverified_email' | 'admin';
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  { id: 1, name: 'Unauthenticated users list', collection: 'users', operation: 'list', actor: 'anonymous', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unauthenticated staff_invites read', collection: 'staff_invites', operation: 'list', actor: 'anonymous', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unauthenticated teachers read', collection: 'teachers', operation: 'get', actor: 'anonymous', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Unauthenticated violation write', collection: 'violations', operation: 'create', actor: 'anonymous', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Cross-class GVCN feedback spoof', collection: 'teacher_feedbacks', operation: 'create', actor: 'gvcn_10A1', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'GVCN write violation denied', collection: 'violations', operation: 'create', actor: 'gvcn_10A1', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Self-role escalation on users', collection: 'users', operation: 'create', actor: 'gvcn_10A1', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Unverified email admin spoof', collection: 'settings', operation: 'update', actor: 'unverified_email', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Shadow field injection on violations', collection: 'violations', operation: 'create', actor: 'admin', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'ID poisoning >128 chars', collection: 'students', operation: 'create', actor: 'admin', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Oversized feedback message', collection: 'teacher_feedbacks', operation: 'create', actor: 'gvcn_10A1', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Audit log modification', collection: 'audit_logs', operation: 'delete', actor: 'admin', expected: 'PERMISSION_DENIED' },
];
