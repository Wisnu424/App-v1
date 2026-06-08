import { createE2EHttpClient } from './src/test-utils/e2e/e2e-http.helper';
import { bootstrapE2EContext, teardownE2EContext } from './src/test-utils/e2e/e2e-test.bootstrap';
import { seedAuthFixture } from './src/test-utils/e2e/e2e-fixtures.helper';
import { loginE2E, refreshE2E, logoutE2E } from './src/test-utils/e2e/e2e-http.helper';

function decodeSessionId(token: string) {
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
  return payload.sessionId;
}

async function main() {
  const context = await bootstrapE2EContext();
  try {
    const client = createE2EHttpClient(context.app);
    const { user } = await seedAuthFixture(context.prisma);
    const deviceA = await loginE2E(client, { identifier: 'security@example.com', password: 'Password123!' });
    const deviceB = await loginE2E(client, { identifier: 'security@example.com', password: 'Password123!' });
    console.log('A sessionId', decodeSessionId(deviceA.body.data.accessToken));
    console.log('B sessionId', decodeSessionId(deviceB.body.data.accessToken));
    await logoutE2E(client, deviceA.body.data.accessToken);
    const sessions = await context.prisma.session.findMany({ where: { userId: user.id } });
    console.log('sessions', sessions.map((s) => ({ id: s.id, revokedAt: s.revokedAt?.toISOString() })));
    const refreshB = await refreshE2E(client, deviceB.body.data.refreshToken);
    console.log('refreshB status', refreshB.status);
  } finally {
    await teardownE2EContext(context);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
