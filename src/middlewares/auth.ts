import { fromNodeHeaders } from "better-auth/node";
import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { getCollections } from "../config/db.js";
import { env } from "../config/env.js";
import { getAuth } from "../modules/auth/auth.config.js";
import type { AuthUser, UserRole, UserStatus } from "../types/express.d.js";
import { AppError } from "./errorHandler.js";

let jwksClient: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwks() {
  if (!jwksClient) {
    jwksClient = createRemoteJWKSet(new URL(`${env.BETTER_AUTH_URL}/api/auth/jwks`));
  }
  return jwksClient;
}

function normalizeRole(raw: unknown): UserRole {
  if (raw === "admin" || raw === "seller" || raw === "buyer") {
    return raw;
  }
  return "buyer";
}

function normalizeStatus(raw: unknown): UserStatus {
  return raw === "blocked" ? "blocked" : "active";
}

async function resolveUserFromDb(userId?: string, email?: string) {
  const { user } = getCollections();

  if (userId) {
    const byStringId = await user.findOne({ id: userId });
    if (byStringId) return byStringId;

    if (ObjectId.isValid(userId)) {
      const byObjectId = await user.findOne({ _id: new ObjectId(userId) });
      if (byObjectId) return byObjectId;
    }
  }

  if (email) {
    return user.findOne({ email: email.toLowerCase() });
  }

  return null;
}

/**
 * Verifies Better Auth JWT (Authorization: Bearer <jwt>) or Better Auth session cookie.
 * Always loads authoritative role and status from MongoDB and blocks suspended users.
 */
export async function verifyToken(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    let userId: string | undefined;
    let email: string | undefined;

    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : null;

    if (bearerToken && bearerToken.split(".").length === 3) {
      const { payload } = await jwtVerify(bearerToken, getJwks());
      userId = typeof payload.sub === "string" ? payload.sub : undefined;
      email = typeof payload.email === "string" ? payload.email : undefined;
    } else {
      const session = await getAuth().api.getSession({
        headers: fromNodeHeaders(req.headers),
      });
      if (session?.user) {
        userId = session.user.id;
        email = session.user.email;
      }
    }

    if (!userId && !email) {
      throw new AppError(401, "Unauthorized: missing, invalid, or expired token.");
    }

    const dbUser = await resolveUserFromDb(userId, email);
    if (!dbUser) {
      throw new AppError(401, "Unauthorized: user account not found.");
    }

    const status = normalizeStatus(dbUser.status);
    if (status === "blocked") {
      throw new AppError(403, "Your account is blocked. Please contact support.");
    }

    const authUser: AuthUser = {
      id: String(dbUser.id ?? dbUser._id),
      email: String(dbUser.email ?? ""),
      name: String(dbUser.name ?? ""),
      image: typeof dbUser.image === "string" ? dbUser.image : null,
      role: normalizeRole(dbUser.role),
      status,
    };

    req.user = authUser;
    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
      return;
    }
    next(new AppError(401, "Unauthorized: invalid or expired authentication token."));
  }
}

/** Factory for role-based route protection. */
export function verifyRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, "Unauthorized: authentication required."));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          `Forbidden: requires ${allowedRoles.join(" or ")} permissions.`,
        ),
      );
      return;
    }
    next();
  };
}

export const verifyAdmin = verifyRole("admin");
export const verifySeller = verifyRole("seller");
export const verifyBuyer = verifyRole("buyer");

/** Ensures the authenticated user owns the target resource (or is an Admin). */
export function assertOwnership(req: Request, ownerId: string): void {
  if (!req.user) {
    throw new AppError(401, "Unauthorized: authentication required.");
  }
  if (req.user.role === "admin") {
    return;
  }
  if (req.user.id !== ownerId) {
    throw new AppError(403, "Forbidden: you do not have access to this resource.");
  }
}
