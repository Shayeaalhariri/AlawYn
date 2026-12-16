/**
 * Security Rules Specification Verification Matrix for Ala Wayn (Phase 1)
 * Maps each of the Dirty Dozen payloads in security_spec.md to the enforcing
 * rule gate in firestore.rules.
 */

export interface SecurityTestCase {
  id: string;
  title: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expectedOutcome: 'PERMISSION_DENIED';
  enforcedByGate: string;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    title: 'Unauthenticated user PII read',
    collectionPath: '/users/victimUid',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'isVerifiedUser() && (isOwner(userId) || isStaffUsersReader())',
  },
  {
    id: 'DD-02',
    title: 'Self role escalation during user registration',
    collectionPath: '/users/attackerUid',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: "incoming().role == 'passenger' || isBootstrapSuperAdmin()",
  },
  {
    id: 'DD-03',
    title: 'Self role escalation during profile update',
    collectionPath: '/users/attackerUid',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: "affectedKeys().hasOnly(['fullName', 'phone', 'email', 'address', 'phoneVerified', 'policyAcceptedVersion', 'policyAcceptedAt', 'updatedAt'])",
  },
  {
    id: 'DD-04',
    title: 'Suspended user trying to reactivate own account',
    collectionPath: '/users/suspendedUid',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'existing().status == "active" && immutable status field check',
  },
  {
    id: 'DD-05',
    title: 'Shadow ghost field injection on user write',
    collectionPath: '/users/attackerUid',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'data.keys().hasAll([...]) && data.keys().hasOnly([...])',
  },
  {
    id: 'DD-06',
    title: 'Unverified email spoofing Super Admin email',
    collectionPath: '/users/spoofUid',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'request.auth.token.email_verified == true',
  },
  {
    id: 'DD-07',
    title: 'Cross-user PII collection scraping via list',
    collectionPath: '/users',
    operation: 'list',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'allow list: if isStaffUsersReader()',
  },
  {
    id: 'DD-08',
    title: 'Non-Super-Admin attempting to create moderator',
    collectionPath: '/moderators/friendUid',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'allow create, update, delete: if isSuperAdmin()',
  },
  {
    id: 'DD-09',
    title: 'Audit log mutation or deletion',
    collectionPath: '/audit_logs/log1',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'allow update, delete: if false',
  },
  {
    id: 'DD-10',
    title: 'Audit log actorUid impersonation',
    collectionPath: '/audit_logs/log2',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'incoming().actorUid == request.auth.uid',
  },
  {
    id: 'DD-11',
    title: 'Oversized document ID poisoning',
    collectionPath: '/users/' + 'a'.repeat(200),
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'isValidId(userId) -> id.size() <= 128',
  },
  {
    id: 'DD-12',
    title: 'Client timestamp forgery on createdAt',
    collectionPath: '/users/u1',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByGate: 'incoming().createdAt == request.time',
  },
];
