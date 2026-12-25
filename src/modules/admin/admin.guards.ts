export interface AdminModificationCheckInput {
  targetRole: string;
  activeAdminCount: number;
  nextRole?: string;
  nextStatus?: string;
}

/**
 * Prevents demoting or blocking the last active Admin account on the platform.
 */
export function canModifyAdminAccount(
  input: AdminModificationCheckInput,
): { allowed: true } | { allowed: false; reason: string } {
  if (input.targetRole !== "admin") {
    return { allowed: true };
  }

  const isDemotion = input.nextRole !== undefined && input.nextRole !== "admin";
  const isBlock = input.nextStatus === "blocked";

  if ((isDemotion || isBlock) && input.activeAdminCount <= 1) {
    return {
      allowed: false,
      reason: "Cannot demote or block the only active Admin account.",
    };
  }

  return { allowed: true };
}

export function validateRejectionReason(reason: unknown): string | null {
  if (typeof reason !== "string") return null;
  const trimmed = reason.trim();
  return trimmed.length >= 5 ? trimmed : null;
}
