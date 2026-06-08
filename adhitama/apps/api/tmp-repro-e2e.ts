import { bootstrapE2EContext, teardownE2EContext } from './src/test-utils/e2e/e2e-test.bootstrap';
import { createE2EHttpClient } from './src/test-utils/e2e/e2e-http.helper';
import { seedAuthFixture } from './src/test-utils/e2e/e2e-fixtures.helper';

(async () => {
  const context = await bootstrapE2EContext();
  try {
    const client = createE2EHttpClient(context.app);
    const { user } = await seedAuthFixture(context.prisma);
    console.log('seeded user nip', user.nip);
    const response = await client.post('/api/v1/auth/login').send({ identifier: user.nip, password: 'Password123!' });
    console.log('status', response.status);
    console.log('body', JSON.stringify(response.body, null, 2));
  } catch (err) {
    console.error('error', err);
    if (err instanceof Error) console.error(err.stack);
  } finally {
    await teardownE2EContext(context);
  }
})();
