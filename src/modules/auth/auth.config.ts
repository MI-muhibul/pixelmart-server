import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { bearer, jwt } from "better-auth/plugins";
import { getDb } from "../../config/db.js";
import { env } from "../../config/env.js";

let authInstance: ReturnType<typeof createBetterAuth> | null = null;

function createBetterAuth() {
  const db = getDb();
  const trustedOrigins = env.CLIENT_URL.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const hasGoogle = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

  return betterAuth({
    database: mongodbAdapter(db),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 6,
    },
    ...(hasGoogle
      ? {
          socialProviders: {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            },
          },
        }
      : {}),
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "buyer",
          input: false,
        },
        status: {
          type: "string",
          required: false,
          defaultValue: "active",
          input: false,
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
        bio: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // Never allow clients to self-assign admin or seller roles on signup.
            return {
              data: {
                ...user,
                role: "buyer",
                status: "active",
                phone: typeof user.phone === "string" ? user.phone : "",
                bio: typeof user.bio === "string" ? user.bio : "",
                wishlist: [],
              },
            };
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const password =
            typeof ctx.body === "object" && ctx.body !== null && "password" in ctx.body
              ? String((ctx.body as Record<string, unknown>).password ?? "")
              : "";
          const hasMinLen = password.length >= 6;
          const hasUpper = /[A-Z]/.test(password);
          const hasLower = /[a-z]/.test(password);
          if (!hasMinLen || !hasUpper || !hasLower) {
            throw new APIError("BAD_REQUEST", {
              message:
                "Password must be at least 6 characters long and contain at least one uppercase and one lowercase letter.",
            });
          }
        }
      }),
    },
    advanced: {
      defaultCookieAttributes:
        env.NODE_ENV === "production"
          ? { sameSite: "none", secure: true, httpOnly: true }
          : { sameSite: "lax", secure: false, httpOnly: true },
    },
    plugins: [jwt(), bearer()],
  });
}

export function getAuth() {
  if (!authInstance) {
    authInstance = createBetterAuth();
  }
  return authInstance;
}
