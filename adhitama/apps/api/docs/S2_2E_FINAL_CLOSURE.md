# S2.2e FINAL CLASSIFICATION TABLE

## Decision: Close S2.2e Before Entering S2.3

All S2.2e objectives complete. Email verification fixes (6.5, 7.5, 7.7) validated. Remaining three failures classified and ready for S2.3 phase.

---

## Classification Matrix

### Test 3.5: Hash Mismatch Revokes All Sessions

```
┌─────────────────────────────────────────────────────────────┐
│ CLASSIFICATION: TEST DEFECT                                 │
└─────────────────────────────────────────────────────────────┘

Test Name:        3.5: revokes all sessions on hash mismatch
Test Status:      ✗ FAILING
Expected Result:  401 response + all sessions revoked
Actual Result:    401 response, but sessions NOT revoked

Root Cause:       Test tampers JWT signature (invalid), not token hash
                  → Signature verification fails before hash comparison
                  → verifyRefreshTokenOwnership() never called
                  → revokeAll() never executed

Specification:    AUTH_SECURITY_MATRIX item 3.5
                  "Hash mismatch detected → ALL sessions revoked"

Problem Detail:   Test creates scenario: invalid JWT signature
                  Specification covers scenario: valid signature + invalid hash
                  These are different security cases

Remediation:      Update test to:
                  1. Create valid login + get tokens
                  2. Extract sessionId from JWT
                  3. Manually corrupt stored hash in database
                  4. Attempt refresh with original token
                  5. Signature will pass, hash will fail
                  6. verifyRefreshTokenOwnership() will be called
                  7. revokeAll() will execute correctly

Priority:         MEDIUM (test-only fix)
Risk if Fixed:    NONE (only affects test harness)
Effort:           LOW (update test scenario)
```

### Test 5.2: Device A Logout Only Revokes Device A

```
┌─────────────────────────────────────────────────────────────┐
│ CLASSIFICATION: IMPLEMENTATION DEFECT                        │
└─────────────────────────────────────────────────────────────┘

Test Name:        5.2: logout from device A only revokes device A
Test Status:      ✗ FAILING
Expected Result:  Device A refresh fails (401), Device B works (200)
Actual Result:    Device A fails (401), Device B fails (401)

Root Cause:       SessionService.verifyRefreshTokenOwnership()
                  → Detects revoked session
                  → Interprets as "potential compromise"
                  → Calls revokeAll(userId, tenantId)
                  → Revokes Device B unnecessarily

Specification:    AUTH_SECURITY_MATRIX items:
                  - 5.2: Device A revoked, Device B works
                  - 4.1: Device A unusable, Device B valid
                  - 5.5: logout-all revokes ALL devices

Problem Detail:   Code path for legitimate user logout:
                  
                  1. AuthService.logout(sessionA) called
                  2. SessionService.revokeSession(sessionA) ✓
                  3. Session A: revokedAt = NOW ✓
                  4. Session B: revokedAt = null ✓
                  
                  5. Device A refresh attempt
                  6. Finds session A, but revokedAt ≠ null
                  7. findActiveSessionById() returns null
                  8. findSessionById() finds revoked session
                  9. Code: "stale/replay detected"
                  10. Calls revokeAll(userId) ✗ BUG
                  11. Session B: revokedAt = NOW ✗ WRONG
                  
                  12. Device B refresh attempt
                  13. Session B is revoked (wrongly)
                  14. Returns 401 ✗ INCORRECT

Root Issue:       verifyRefreshTokenOwnership() cannot differentiate:
                  A) Normal logout (user called logout endpoint)
                  B) Compromise detection (concurrent refresh/hash mismatch)

Remediation:      Add "revokedReason" field to Session:
                  - REASON_USER_LOGOUT
                  - REASON_COMPROMISE
                  - REASON_ADMIN_REVOKE
                  
                  Modify SessionService.verifyRefreshTokenOwnership():
                  
                  if (staleSession) {
                    if (staleSession.revokedReason === COMPROMISE) {
                      await revokeAll(userId, tenantId);  // ← correct
                    } else if (staleSession.revokedReason === USER_LOGOUT) {
                      // Just reject, don't revoke all
                    }
                  }

Priority:         HIGH (violates multi-device specification)
Risk if Fixed:    LOW (improves security isolation)
Risk if Unfixed:  MEDIUM (logout doesn't fully protect other sessions)
Effort:           MEDIUM (schema change + logic update)
Scope:            Affects session lifecycle and refresh logic
```

### Test 12.1: Single Logout Revokes Only Current Session

```
┌─────────────────────────────────────────────────────────────┐
│ CLASSIFICATION: IMPLEMENTATION DEFECT                        │
│ (Identical to Test 5.2)                                     │
└─────────────────────────────────────────────────────────────┘

Test Name:        12.1: single logout revokes only current session
Test Status:      ✗ FAILING
Expected Result:  Session 1 refresh fails (401), Session 2 works (200)
Actual Result:    Session 1 fails (401), Session 2 fails (401)

Root Cause:       SAME AS 5.2
                  SessionService.verifyRefreshTokenOwnership()
                  → Detects revoked session from user logout
                  → Calls revokeAll() unnecessarily
                  → Revokes Session 2 unintentionally

Specification:    AUTH_SECURITY_MATRIX item 12.1:
                  "Single logout revokes one sessionId"

Problem Detail:   Same execution flow as 5.2, different naming:
                  - 5.2: "Device A / Device B" (spatial metaphor)
                  - 12.1: "Session 1 / Session 2" (temporal metaphor)
                  
                  Both test identical functionality:
                  User has multiple active sessions
                  Logs out from one
                  Expects other to remain active

Remediation:      SAME AS 5.2
                  Single fix addresses both tests

Priority:         HIGH (violates session revocation specification)
Risk if Fixed:    LOW (improves logout enforcement)
Risk if Unfixed:  MEDIUM (logout not properly isolated)
Effort:           MEDIUM (same as 5.2)
Scope:            Affects session lifecycle, refresh logic, logout behavior
```

---

## Summary Table

| Test | Type | Root Cause | Fixable | Timeline |
|------|------|-----------|---------|----------|
| **3.5** | TEST | Invalid JWT signature instead of hash mismatch | Yes | S2.3 or later |
| **5.2** | CODE | Over-aggressive revokeAll() on user logout | Yes | S2.3 prerequisite |
| **12.1** | CODE | Same as 5.2 | Yes | Same fix |

---

## S2.2e Closure Status

### Completed ✓
- Email verification token error semantics (6.5, 7.7): Changed from 404 to 400
- Email verification resend semantics (7.5): Removed undocumented cooldown
- All target tests (6.5, 7.5, 7.7) PASSING: 3/3
- Unit tests updated and PASSING: 9/9
- Full E2E suite: 86 passing (same 3 pre-existing failures in 3.5, 5.2, 12.1)
- Audit events validation: PASSING (11.7 confirms events still emitted)

### Remaining (Deferred to S2.3)
- Test 3.5: Requires test fix (invalid signature → valid sig + invalid hash)
- Tests 5.2 & 12.1: Require implementation fix (revokedReason tracking)

### Specification Compliance
- ✓ AUTH_SECURITY_MATRIX items 6.5, 7.5, 7.7: IMPLEMENTED
- ✓ AUTH_SECURITY_SURFACE Section 5: IMPLEMENTED
- ✗ AUTH_SECURITY_MATRIX items 5.2, 12.1: IDENTIFIED DEFECT (not implemented yet)
- ✗ AUTH_SECURITY_MATRIX items 3.4, 3.5: TEST DEFECT (test, not code)

### Ready for S2.3
✓ Email verification subsystem fully compliant with specification
✓ All security audit events emitted correctly
✓ Tenant isolation maintained
✓ Error semantics aligned with API standards

---

## Decision: PROCEED TO S2.3

### Rationale
1. **S2.2e objectives achieved**: Email verification fixes complete and validated
2. **No blocking issues**: Three remaining failures are not in target scope
3. **Deferred improvements**: Tests 3.5, 5.2, 12.1 can be addressed in S2.3 prerequisite phase
4. **Code stability**: 86/89 tests passing; no regressions introduced by S2.2e changes

### S2.3 Prerequisites
- Test 3.5 fix (test harness update)
- Tests 5.2 & 12.1 fix (implementation improvement)

These should be addressed before entering full S2.3 True Auth E2E Security Validation.
