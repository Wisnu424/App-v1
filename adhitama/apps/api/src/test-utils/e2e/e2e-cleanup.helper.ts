import type { PrismaService } from '@infrastructure/prisma';
import type Redis from 'ioredis';

export async function cleanupE2EInfrastructure(
  prisma: PrismaService,
  redis: Redis,
): Promise<void> {
  const globalAuditState = global as unknown as {
    __E2E_PENDING_AUDIT_LOGS?: Array<Promise<void>>;
  };

  if (globalAuditState.__E2E_PENDING_AUDIT_LOGS?.length) {
    await Promise.allSettled(globalAuditState.__E2E_PENDING_AUDIT_LOGS);
    globalAuditState.__E2E_PENDING_AUDIT_LOGS = [];
  }

  await prisma.$transaction(async (tx) => {
    await tx.auditLog.deleteMany();
    await tx.session.deleteMany();
    await tx.passwordResetToken.deleteMany();
    await tx.emailVerificationToken.deleteMany();
    await tx.rolePermission.deleteMany();
    await tx.user.deleteMany();
    await tx.role.deleteMany();
    await tx.tenant.deleteMany();
  });

  await redis.flushdb();
}
