import { createE2EHttpClient } from './src/test-utils/e2e/e2e-http.helper';
import { bootstrapE2EContext, teardownE2EContext } from './src/test-utils/e2e/e2e-test.bootstrap';
import { seedAuthFixture } from './src/test-utils/e2e/e2e-fixtures.helper';
import { resendVerificationE2E } from './src/test-utils/e2e/e2e-http.helper';

async function main() {
  const context = await bootstrapE2EContext();
  try {
    const client = createE2EHttpClient(context.app);
    const { user } = await seedAuthFixture(context.prisma);
    const response = await resendVerificationE2E(client, user.email);
    console.log('resend status', response.status, response.body);
    console.log('mail count', context.mailProvider.getSentMessages().length, 'latest', context.mailProvider.extractTokenFromLatestMessage());
  } finally {
    await teardownE2EContext(context);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
