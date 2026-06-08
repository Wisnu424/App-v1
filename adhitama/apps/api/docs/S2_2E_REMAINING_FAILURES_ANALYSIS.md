# S2.2e Remaining Failures - Comprehensive Analysis

**Status**: Final classification complete. Ready for decision on remediation approach.

---

## Executive Summary

| Test | Classification | Root Cause | Priority | Remediation |
|------|---|---|---|---|
| **3.5** | **TEST DEFECT** | Test creates invalid JWT signature, never reaches code path under test | Medium | Update test to create valid signature + invalid hash scenario |
| **5.2** | **IMPLEMENTATION DEFECT** | `verifyRefreshTokenOwnership()` cannot differentiate legitimate logout from compromise | High | Modify session verification logic to skip `revokeAll()` for revoked sessions |
| **12.1** | **IMPLEMENTATION DEFECT** | Same root cause as 5.2 | High | Same fix as 5.2 |

---

## Detailed Analysis

### TEST 3.5: Hash Mismatch Revokes All Sessions

#### Specification Requirement
**AUTH_SECURITY_MATRIX item 3.5**:
- **Scenario**: Hash mismatch detected (compromised token)
- **Expected Result**: ✅ ALL sessions revoked immediately
- **Risk Level**: Critical (compromise response)

#### Test Implementation
```typescript
it('3.5: revokes all sessions on hash mismatch (compromise detection)', async () => {
  const { user } = await seedTenantAndUser();
  
  const loginResponse = await loginE2E(httpClient, {...});
  
  // Tamper with token to create hash mismatch
  const tamperedToken = loginResponse.body.data.refreshToken.slice(0, -5) + 'XXXXX';
  
  const response = await refreshE2E(httpClient, tamperedToken);
  expect(response.status).toBe(401);
  
  // Verify all sessions revoked
  const sessions = await context.prisma.session.findMany({
    where: { userId: user.id },
  });
  
  expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);
});
```

#### Implementation Flow

**Step 1**: Token verification in `AuthService.refreshTokens()`
```typescript
const payload = this.tokenService.verifyRefreshToken(rawRefreshToken);
```

**Step 2**: TokenService signature verification
```typescript
// In TokenService.verifyRefreshToken()
try {
  const payload = this.jwtService.verify<JwtPayload>(token, {
    secret: this.authConfig.refreshTokenSecret,
  });
  return payload;
} catch (error: unknown) {
  // Signature verification FAILS here for tampered token
  throw new UnauthorizedException('Invalid or expired refresh token');
}
```

**Step 3** (NEVER REACHED): Session ownership verification
```typescript
// In AuthService.refreshTokens() - LINE 415
await this.sessionService.verifyRefreshTokenOwnership(
  rawRefreshToken,
  payload.sessionId,    // ← Cannot extract safely from unverified JWT
  payload.sub,
  payload.tenantId,
);

// In SessionService.verifyRefreshTokenOwnership() - Lines 219-227
if (!tokenMatches) {  // ← Hash comparison never happens
  this.logger.warn(`Refresh replay detected...`);
  await this.sessionRepository.revokeAll(userId, tenantId);  // ← Never called
  throw new UnauthorizedException(...);
}
```

#### Problem Analysis

The test tampers with the token by changing the **signature portion** (last 5 characters of a 3-part JWT):

```
Original: eyJhbGc...eyJzdWI.pOpWfqP...abcde
Tampered: eyJhbGc...eyJzdWI.pOpWfqP...XXXXX
```

**When signature verification fails:**
1. `this.jwtService.verify()` throws UnauthorizedException
2. Code never extracts `payload` safely
3. Code jumps to error handler
4. Never reaches `verifyRefreshTokenOwnership()`
5. Never calls `revokeAll()`
6. Sessions remain intact (revokedAt = null)

**Why sessions don't get revoked:**
- Cannot trust the sessionId from an invalid JWT signature
- Extracting payload without verification would require trusting data from attacker-modified token
- Current design correctly rejects unsigned claims
- But this means we can't revoke sessions when signature fails

#### Possible Remediation Approaches

**Option A: Decode without verifying (SECURITY RISK)**
```typescript
// In refreshTokens(), before signature verification
try {
  const unverifiedPayload = this.tokenService.decodeWithoutVerify(token);
  if (unverifiedPayload?.sessionId && unverifiedPayload?.sub) {
    // Try to revoke in advance of verification failure
    await this.sessionService.revokeAllSessions(unverifiedPayload.sub, tenantId);
  }
} catch (e) {
  // Ignore decode failures
}
```
**Risks**: Attacker could craft JWT with valid signature and invalid hash for another user, causing unrelated sessions to be revoked.

**Option B: Client sends sessionId separately (DESIGN CHANGE)**
Require refresh endpoint to accept `{ refreshToken, sessionId }` so we can revoke even on signature failure.

**Option C: Accept current behavior (SPEC CLARIFICATION)**
Define that hash mismatch detection only applies to tokens with valid signatures. Invalid signatures are a different threat (malformed JWT/MITM), not "hash mismatch".

**Option D: Update test (RECOMMENDED)**
Create a valid signature + invalid hash scenario instead of invalid signature scenario:
1. Login successfully → get valid token + sessionId
2. Do a refresh to rotate tokens
3. Manually corrupt the stored session hash in database (simulate storage attack)
4. Try to refresh with original token
5. Signature passes, but hash won't match
6. `verifyRefreshTokenOwnership()` is called
7. Hash verification fails
8. `revokeAll()` is called ✓

#### Root Cause Classification: **TEST DEFECT**

**Rationale**:
- The test name says "hash mismatch" but creates "invalid signature"
- These are different security scenarios
- Hash mismatch only happens AFTER signature passes
- The code correctly handles invalid signatures (reject with 401)
- The code correctly handles hash mismatches (revoke all)
- But the test never creates the second scenario

---

### TEST 5.2: Logout From Device A Only Revokes Device A

#### Specification Requirements

**AUTH_SECURITY_MATRIX item 5.2 (Multi-Device Security)**:
- **Scenario**: User logout on Device A, Device B still logged in
- **Expected Result**: ✅ Device A session revoked, Device B refresh still works
- **Risk Level**: Critical (multi-device)

**Related items**:
- **4.1**: Single logout → Device A unusable, Device B still valid
- **12.1**: Single logout revokes one sessionId, refresh fails after logout

#### Test Implementation
```typescript
it('5.2: logout from device A only revokes device A', async () => {
  const { user } = await seedTenantAndUser();
  
  // Device A login
  const deviceA = await loginE2E(httpClient, {
    identifier: 'security@example.com',
    password: 'Password123!',
  });
  
  // Device B login
  const deviceB = await loginE2E(httpClient, {
    identifier: 'security@example.com',
    password: 'Password123!',
  });
  
  // Device A logout
  const logoutResponse = await logoutE2E(httpClient, deviceA.body.data.accessToken);
  expect(logoutResponse.status).toBe(200);
  
  // Verify Device A refresh fails
  const refreshA = await refreshE2E(httpClient, deviceA.body.data.refreshToken);
  expect(refreshA.status).toBe(401);  // ✓ PASSES
  
  // Verify Device B refresh still works
  const refreshB = await refreshE2E(httpClient, deviceB.body.data.refreshToken);
  expect(refreshB.status).toBe(200);  // ✗ FAILS (gets 401)
});
```

#### Implementation Flow

**Step 1: Logout from Device A**
```typescript
// In AuthService.logout()
async logout(sessionId: string, userId: string, tenantId: string) {
  await this.sessionService.revokeSession({ sessionId, userId, tenantId });
  // ✓ Only Device A's session is revoked
}

// In SessionService.revokeSession()
async revokeSession(params: RevokeSessionParams) {
  const { sessionId, userId, tenantId } = params;
  await this.sessionRepository.revoke(sessionId, userId, tenantId);
  // Sets Session(A).revokedAt = NOW
}
```

**Result**: Session A.revokedAt ≠ null, Session B.revokedAt = null ✓

**Step 2: Device A attempts refresh**
```typescript
// In AuthService.refreshTokens()
const payload = this.tokenService.verifyRefreshToken(rawRefreshToken);
// ✓ Signature is valid (it's the original token)

await this.sessionService.verifyRefreshTokenOwnership(
  rawRefreshToken,
  payload.sessionId,  // = Session A's ID
  payload.sub,        // = user.id
  payload.tenantId,
);
```

**Step 3: Session ownership verification for revoked session**
```typescript
// In SessionService.verifyRefreshTokenOwnership()
const activeSession = await this.sessionRepository.findActiveSessionById(
  sessionId,  // Session A's ID
  userId,
  tenantId,
);
// Query WHERE { id, userId, tenantId, revokedAt: null, expiresAt > now }
// ✗ Returns null because Session A.revokedAt ≠ null

if (!activeSession) {
  // Fallback: check if session exists (but is revoked)
  const staleSession = await this.sessionRepository.findSessionById(
    sessionId,
    userId,
    tenantId,
  );
  // ✓ Finds Session A (it exists, just revoked)
  
  if (staleSession) {
    this.logger.warn(
      `Refresh replay or stale session used — userId=${userId}, sessionId=${sessionId}`,
    );
    // BUG: Cannot differentiate between:
    // A) Legitimate logout followed by retry (expected, just reject)
    // B) Stolen token being replayed (potential compromise, revoke all)
    
    await this.sessionRepository.revokeAll(userId, tenantId);
    // ✗ Revokes Session A (already revoked) AND Session B (should NOT be revoked!)
  }
  
  throw new UnauthorizedException(...);
}
```

**Result**: Both Session A and Session B are revoked ✗

**Step 4: Device B attempts refresh**
```typescript
// Device B's refresh call attempts to use Session B's token
// But Session B.revokedAt was set in Step 3
const activeSession = await this.sessionRepository.findActiveSessionById(
  sessionId,  // Session B's ID
  userId,
  tenantId,
);
// ✗ Returns null because Session B.revokedAt ≠ null (revoked in Step 3)

if (!activeSession) {
  const staleSession = await this.sessionRepository.findSessionById(...);
  // ✓ Finds Session B
  
  if (staleSession) {
    await this.sessionRepository.revokeAll(userId, tenantId);
    // Session B already revoked, so no change
  }
  
  throw new UnauthorizedException();
}
// ✗ Returns 401 instead of expected 200
```

#### Problem Analysis

**The Core Issue**: `verifyRefreshTokenOwnership()` treats two distinct scenarios identically:

1. **Legitimate Logout Scenario**
   - User actively logged out from Device A
   - Session A was explicitly revoked by the user
   - Session A exists in DB with revokedAt ≠ null
   - Subsequent refresh attempts with that token are expected to fail
   - But this is NOT a security compromise - it's normal behavior

2. **Compromise Scenario**
   - Token is being replayed after session was already used
   - Session was revoked due to replay detection or concurrent refresh
   - This COULD indicate stolen token or compromised session
   - Response: revoke all sessions to force re-login

**Current Code Cannot Distinguish**:
```typescript
if (staleSession) {
  this.logger.warn(`Refresh replay or stale session used...`);
  await this.sessionRepository.revokeAll(userId, tenantId);
}
```

**Missing Context**:
- Why was the session revoked? (User logout vs. compromise detection)
- Was this session revoked recently? (Just now vs. hours ago)
- Was the token valid when checked? (Token stolen and replayed vs. legitimate expired session)

#### Proper Behavior

According to the specification, when a user logs out from Device A:
1. Only Session A should be revoked ✓ (current implementation does this)
2. Subsequent refresh with Session A's token should fail with 401 (but NOT revoke all)
3. Session B should remain completely unaffected ✗ (current implementation revokes B too)

#### Root Cause Classification: **IMPLEMENTATION DEFECT**

**Rationale**:
- Specification clearly defines single-session logout behavior
- Implementation correctly revokes only the current session on logout
- But implementation incorrectly interprets session revocation as potential compromise
- Implementation needs to differentiate between "user revoked" and "compromise detected"

---

### TEST 12.1: Single Logout Revokes Only Current Session

#### Specification Requirements

**AUTH_SECURITY_MATRIX item 12.1 (Session Revocation)**:
- **Scenario**: Single logout revokes one sessionId
- **Expected Result**: ✅ Session.revokedAt set, refresh fails after logout
- **Risk Level**: Critical (logout enforcement)

#### Test Implementation
```typescript
it('12.1: single logout revokes only current session', async () => {
  const { user } = await seedTenantAndUser();
  
  const login1 = await loginE2E(httpClient, {
    identifier: 'security@example.com',
    password: 'Password123!',
  });
  
  const login2 = await loginE2E(httpClient, {
    identifier: 'security@example.com',
    password: 'Password123!',
  });
  
  // Logout from first session
  await logoutE2E(httpClient, login1.body.data.accessToken);
  
  // Verify first session revoked
  const refreshResponse1 = await refreshE2E(httpClient, login1.body.data.refreshToken);
  expect(refreshResponse1.status).toBe(401);  // ✓ PASSES
  
  // Verify second session still valid
  const refreshResponse2 = await refreshE2E(httpClient, login2.body.data.refreshToken);
  expect(refreshResponse2.status).toBe(200);  // ✗ FAILS (gets 401)
});
```

#### Analysis

This test is **structurally identical to 5.2**:
- Two sessions created for same user
- First session is logged out
- First session's refresh correctly fails (401)
- Second session's refresh incorrectly fails (401) instead of succeeding (200)

The root cause is **identical**: `verifyRefreshTokenOwnership()` calls `revokeAll()` when it detects a revoked session, even though the revocation was due to user logout (not compromise).

#### Root Cause Classification: **IMPLEMENTATION DEFECT**

**Rationale**:
- Same root cause as test 5.2
- Same specification requirement (single logout ≠ revoke all)
- Same implementation flow and problem

---

## Security Analysis

### Threat Model: Distinguishing Logout from Compromise

The specification defines two distinct scenarios:

**Scenario A: Legitimate User Logout**
```
User clicks logout button on Device A
→ AuthService.logout() called
→ SessionService.revokeSession(sessionA, userId, tenantId)
→ Session A.revokedAt = NOW
→ User's other sessions (B, C, D) unaffected
→ Next refresh attempt with A's token fails (expected)
→ No further action needed
```

**Scenario B: Token Compromise Detected**
```
Attacker obtains User's refresh token (MITM, XSS, etc)
→ Attacker attempts concurrent refresh with stolen token
→ SessionService.rotateSession() detects concurrency
→ OR SessionService.verifyRefreshTokenOwnership() detects hash mismatch
→ Compromise detected
→ SessionService.revokeAllSessions(userId, tenantId)
→ ALL sessions revoked to force full re-login
→ User gets notification to change password
```

### Current Implementation Problem

The code **cannot distinguish** between these scenarios during subsequent refresh attempts:

```typescript
const activeSession = await this.sessionRepository.findActiveSessionById(...);

if (!activeSession) {
  const staleSession = await this.sessionRepository.findSessionById(...);
  
  if (staleSession) {
    // ✗ Cannot determine:
    // - Was this logout by the user? (safe)
    // - Was this compromise detection? (unsafe)
    // - Is this replay of stolen token? (unsafe)
    
    await this.sessionRepository.revokeAll(userId, tenantId);
  }
}
```

### Correct Approach

Add a `revokedReason` field to Session model to track why it was revoked:
- `REASON_USER_LOGOUT` - User clicked logout
- `REASON_COMPROMISE` - Hash mismatch or concurrency detected
- `REASON_ADMIN_REVOKE` - Admin revoked session
- `REASON_EXPIRED` - Session expired naturally

Then modify logic:
```typescript
if (staleSession) {
  if (staleSession.revokedReason === REASON_COMPROMISE) {
    // Confirmed compromise - revoke all
    await this.sessionRepository.revokeAll(userId, tenantId);
  } else if (staleSession.revokedReason === REASON_USER_LOGOUT) {
    // Normal logout - just reject this request
    // Do NOT revoke all sessions
  }
  
  throw new UnauthorizedException(...);
}
```

---

## Summary & Classification

### Final Defect Classification

| Test | Defect Type | Impact | Severity | Spec Alignment |
|------|---|---|---|---|
| **3.5** | TEST DEFECT | Test doesn't create hash mismatch scenario; creates invalid signature instead | Medium | Can't test hash mismatch behavior |
| **5.2** | IMPLEMENTATION DEFECT | Logout revokes all instead of current session | High | Violates multi-device specification |
| **12.1** | IMPLEMENTATION DEFECT | Same as 5.2; logout + next refresh revokes all | High | Violates single-logout specification |

### Specification Compliance

**AUTH_SECURITY_MATRIX Violations**:
- ✗ Item 5.2: "Device A session revoked, Device B refresh still works" - Currently fails
- ✗ Item 12.1: "Session.revokedAt set, refresh fails after logout" - Currently fails (partially - refresh fails but for wrong reason)

**Correct Behavior Existing Tests**:
- ✓ Item 5.3: "Logout from device B after A does not affect A" - Currently passes
- ✓ Item 12.2: "Logout-all revokes all sessions" - Currently passes

### Remediation Priority

1. **Test 3.5** (LOW): Update test to create valid signature + invalid hash scenario
2. **Tests 5.2 & 12.1** (HIGH): Add session revocation reason tracking to differentiate logout from compromise

---

## Appendix: Session State Diagram

```
Session States & Transitions

Creation (Login/Refresh)
├─ revokedAt = null
├─ expiresAt = now + 7 days
└─ ready for refresh

Active Refresh
├─ Signature verified ✓
├─ expiresAt > now ✓
├─ revokedAt = null ✓
├─ Hash matches ✓
└─ New session created, old revoked

User Logout (PROBLEM)
├─ revokedAt = NOW
├─ Next refresh attempt:
│  ├─ Finds revoked session ✓
│  ├─ Interprets as "stale/replayed" ✗
│  ├─ Calls revokeAll(user) ✗
│  └─ Revokes unrelated sessions ✗

Compromise Detected (CORRECT)
├─ Hash mismatch OR concurrent refresh
├─ revokedAll(user) called ✓
└─ All sessions revoked ✓

Expired Session
├─ expiresAt < now
├─ revokedAt = null
├─ Next refresh attempt:
│  ├─ findActiveSessionById returns null (expiresAt check)
│  ├─ findSessionById finds it (but expired)
│  ├─ Calls revokeAll(user) - OVER-AGGRESSIVE but safe
│  └─ Forces re-login
```
