import { bootstrapE2EContext, teardownE2EContext } from './src/test-utils/e2e/e2e-test.bootstrap';
import { createE2EHttpClient, loginE2E, refreshE2E, requestPasswordResetE2E, resetPasswordE2E, verifyEmailE2E, logoutE2E, logoutAllE2E } from './src/test-utils/e2e/e2e-http.helper';
import { seedAuthFixture, seedVerificationToken } from './src/test-utils/e2e/e2e-fixtures.helper';

async function dumpSessionState(prisma: any, userId: string) {
  const sessions = await prisma.session.findMany({ where: { userId } });
  return sessions.map((s: any) => ({ id: s.id, revokedAt: s.revokedAt?.toISOString() ?? null, tenantId: s.tenantId, refreshTokenHash: s.refreshTokenHash?.slice(0, 20) ?? null }));
}

async function uniqueAuth(prisma: any, suffix: string) {
  return seedAuthFixture(prisma, {
    tenantSlug: `adhitama-${suffix}-${Date.now()}`,
    tenantName: `Adhitama ${suffix}`,
    email: 'security@example.com',
    password: 'Password123!',
    nip: `9000000${Math.floor(Math.random() * 1000)}`,
    userName: `Security Tester ${suffix}`,
  });
}

async function run() {
  const context = await bootstrapE2EContext();
  const client = createE2EHttpClient(context.app);
  try {
    console.log('--- 3.5 ---');
    const auth35 = await uniqueAuth(context.prisma, '3-5');
    const loginResponse = await loginE2E(client, { identifier: 'security@example.com', password: 'Password123!' });
    console.log('login status', loginResponse.status, JSON.stringify(loginResponse.body));
    const rawRefresh = loginResponse.body.data.refreshToken;
    const tampered = rawRefresh.slice(0, -5) + 'XXXXX';
    const refreshResponse = await refreshE2E(client, tampered);
    console.log('tampered refresh status', refreshResponse.status, JSON.stringify(refreshResponse.body));
    const sessions35 = await dumpSessionState(context.prisma, auth35.user.id);
    console.log('sessions', JSON.stringify(sessions35, null, 2));

    console.log('--- 7.7 ---');
    const auth77 = await uniqueAuth(context.prisma, '7-7');
    const secondTenantSlug = `tenant-two-${Date.now()}`;
    const secondTenant = await context.prisma.tenant.create({ data: { name: 'Tenant Two', slug: secondTenantSlug } });
    const secondRole = await context.prisma.role.create({ data: { name: 'OWNER', tenantId: secondTenant.id } });
    await context.prisma.user.create({ data: { tenantId: secondTenant.id, roleId: secondRole.id, email: `tenant-two-${Date.now()}@example.com`, passwordHash: auth77.user.passwordHash, name: 'Tenant Two User', nip: `9000000${Math.floor(Math.random() * 1000)}` } });
    const rawToken7 = 'a'.repeat(96);
    await seedVerificationToken(context.prisma, auth77.user.id, auth77.tenant.id, rawToken7);
    const response7 = await client.post('/api/v1/auth/verify-email').set('host', `${secondTenant.slug}.localhost`).send({ token: rawToken7 });
    console.log('7.7 status', response7.status, JSON.stringify(response7.body));
    const tokenRecords7 = await context.prisma.emailVerificationToken.findMany({ where: { userId: auth77.user.id } });
    console.log('emailVerificationTokens', JSON.stringify(tokenRecords7.map((t: any) => ({ id: t.id, tenantId: t.tenantId, usedAt: t.usedAt?.toISOString() ?? null, expiresAt: t.expiresAt.toISOString() })), null, 2));

    console.log('--- 8.8 ---');
    const auth88 = await uniqueAuth(context.prisma, '8-8');
    const request1 = await requestPasswordResetE2E(client, auth88.user.email);
    console.log('8.8 request1 status', request1.status, JSON.stringify(request1.body));
    const token1 = context.mailProvider.extractTokenFromLatestMessage();
    const request2 = await requestPasswordResetE2E(client, auth88.user.email);
    console.log('8.8 request2 status', request2.status, JSON.stringify(request2.body));
    const token2 = context.mailProvider.extractTokenFromLatestMessage();
    console.log('token1', token1, 'token2', token2);
    const resetResp1 = await resetPasswordE2E(client, token1 ?? '', 'NewPassword123!');
    console.log('8.8 reset1 status', resetResp1.status, JSON.stringify(resetResp1.body));
    const resetResp2 = await resetPasswordE2E(client, token2 ?? '', 'NewPassword123!');
    console.log('8.8 reset2 status', resetResp2.status, JSON.stringify(resetResp2.body));
    const tokens88 = await context.prisma.passwordResetToken.findMany({ where: { userId: auth88.user.id } });
    console.log('passwordResetTokens', JSON.stringify(tokens88.map((t: any) => ({ id: t.id, usedAt: t.usedAt?.toISOString() ?? null, expiresAt: t.expiresAt.toISOString(), tenantId: t.tenantId })), null, 2));

    console.log('--- 11.5 ---');
    const auth115 = await uniqueAuth(context.prisma, '11-5');
    const login115 = await loginE2E(client, { identifier: auth115.user.email, password: 'Password123!' });
    const logoutResp = await logoutE2E(client, login115.body.data.accessToken);
    console.log('11.5 logout status', logoutResp.status, JSON.stringify(logoutResp.body));
    const audit115 = await context.prisma.auditLog.findMany({ where: { tenantId: auth115.tenant.id } });
    console.log('11.5 audit logs', JSON.stringify(audit115.map((a: any) => ({ action: a.action, actorUserId: a.actorUserId, entityId: a.entityId })), null, 2));

    console.log('--- 11.6 ---');
    const auth116 = await uniqueAuth(context.prisma, '11-6');
    const login116 = await loginE2E(client, { identifier: auth116.user.email, password: 'Password123!' });
    const logoutAllResp = await logoutAllE2E(client, login116.body.data.accessToken);
    console.log('11.6 logout-all status', logoutAllResp.status, JSON.stringify(logoutAllResp.body));
    const audit116 = await context.prisma.auditLog.findMany({ where: { tenantId: auth116.tenant.id } });
    console.log('11.6 audit logs', JSON.stringify(audit116.map((a: any) => ({ action: a.action, actorUserId: a.actorUserId, entityId: a.entityId })), null, 2));

    console.log('--- 11.7 ---');
    const auth117 = await uniqueAuth(context.prisma, '11-7');
    const rawEmailToken = 'a'.repeat(96);
    await seedVerificationToken(context.prisma, auth117.user.id, auth117.tenant.id, rawEmailToken);
    const verifyResp = await verifyEmailE2E(client, rawEmailToken);
    console.log('11.7 verify status', verifyResp.status, JSON.stringify(verifyResp.body));
    const audit117 = await context.prisma.auditLog.findMany({ where: { tenantId: auth117.tenant.id } });
    console.log('11.7 audit logs', JSON.stringify(audit117.map((a: any) => ({ action: a.action, actorUserId: a.actorUserId, entityId: a.entityId })), null, 2));

    console.log('--- 12.1 ---');
    const auth121 = await uniqueAuth(context.prisma, '12-1');
    const loginA = await loginE2E(client, { identifier: auth121.user.email, password: 'Password123!' });
    const loginB = await loginE2E(client, { identifier: auth121.user.email, password: 'Password123!' });
    const logoutA = await logoutE2E(client, loginA.body.data.accessToken);
    console.log('12.1 logoutA status', logoutA.status, JSON.stringify(logoutA.body));
    const refreshA = await refreshE2E(client, loginA.body.data.refreshToken);
    console.log('12.1 refreshA status', refreshA.status, JSON.stringify(refreshA.body));
    const refreshB = await refreshE2E(client, loginB.body.data.refreshToken);
    console.log('12.1 refreshB status', refreshB.status, JSON.stringify(refreshB.body));
    const sessions121 = await dumpSessionState(context.prisma, auth121.user.id);
    console.log('12.1 sessions', JSON.stringify(sessions121, null, 2));
  } finally {
    await teardownE2EContext(context);
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
