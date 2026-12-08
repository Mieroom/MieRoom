import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import {
  authTimeFromClaim,
  evaluateMicrosoftProfile,
  isLoginPermitted,
} from "@/lib/auth/policy";
import {
  providerCredentialFields,
  sessionTrackingFields,
} from "@/lib/auth/privacy";
import { getDb } from "./db";
import { getEnv } from "./env";

// One day, counted from the sign-in. It is never extended (disableSessionRefresh
// below), so a person signs in again every day and nothing about them outlives it.
const SESSION_SECONDS = 60 * 60 * 24;

function createAuth() {
  const env = getEnv();
  const db = getDb();
  // The auth_time of the sign-in being handled, passed from the check of the
  // claims (validateUserInfo) to the creation of the session. Keyed by the
  // request itself, so one person's value can never reach another's session.
  const authTimes = new WeakMap<Request, Date>();

  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    // Only our own address may start or finish a login.
    trustedOrigins: [env.BETTER_AUTH_URL],
    database: prismaAdapter(db, { provider: "postgresql" }),
    advanced: {
      // UUIDs, so ids cannot be guessed or counted.
      // (A function, not the string "uuid": that one leaves the id to the database,
      // and our tables have no database default for it.)
      database: { generateId: () => crypto.randomUUID() },
      useSecureCookies: true,
      defaultCookieAttributes: {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
      },
    },
    session: {
      expiresIn: SESSION_SECONDS,
      disableSessionRefresh: true,
      // input: false — nobody can set it through the API (update-session).
      additionalFields: {
        authTime: { type: "date", required: false, input: false },
      },
    },
    // What we keep from a sign-in is decided in lib/auth/privacy.ts. IP tracking
    // itself stays on (Better Auth's rate limit needs it); only the stored copy
    // in the session row is emptied.
    databaseHooks: {
      session: {
        create: {
          before: async (_session, context) => ({
            data: {
              ...sessionTrackingFields(),
              authTime:
                (context?.request && authTimes.get(context.request)) ?? null,
            },
          }),
        },
      },
      account: {
        create: { before: async () => ({ data: providerCredentialFields() }) },
        update: { before: async () => ({ data: providerCredentialFields() }) },
      },
    },
    account: {
      // Nothing from Microsoft is kept (the hooks above); if that ever changes,
      // keep the tokens encrypted. Existing accounts are not rewritten at every
      // sign-in: one query less on Neon's free plan.
      encryptOAuthTokens: true,
      updateAccountOnSignIn: false,
      // The sign-in "state" lives in an encrypted cookie, not in the database:
      // fewer queries on Neon's free plan and nothing to clean up.
      storeStateStrategy: "cookie",
    },
    socialProviders: {
      microsoft: {
        clientId: env.MICROSOFT_CLIENT_ID,
        clientSecret: env.MICROSOFT_CLIENT_SECRET,
        // One tenant (other tenants fail at Microsoft), or "organizations" when
        // MICROSOFT_ALLOWED_TENANT_IDS is set. In that case Microsoft lets any
        // organization reach us, so the tid check in validateUserInfo below is
        // what keeps everybody else out.
        tenantId: env.MICROSOFT_AUTHORITY,
        // Ask for sign-in information only (外部設計書 09章): no Graph access,
        // no refresh token, and no profile photo stored in our database.
        disableDefaultScope: true,
        scope: ["openid", "profile", "email"],
        disableProfilePhoto: true,
        // The name (and e-mail) on our side is renewed at every sign-in, so it can
        // be emptied when the session is over and come back at the next sign-in.
        overrideUserInfoOnSignIn: true,
        // Work accounts often have no "email" claim; the user name is used instead.
        mapProfileToUser: (profile) => {
          const email = profile.email ?? profile.preferred_username;
          return typeof email === "string" ? { email } : {};
        },
      },
    },
    user: {
      // Runs on every Microsoft sign-in (new user, existing user, account link)
      // with the fresh claims, and fails closed.
      validateUserInfo: async ({ source }, context) => {
        if (
          source.method !== "oauth" ||
          source.oauth?.providerId !== "microsoft"
        ) {
          return { error: "ME003" };
        }
        const decision = evaluateMicrosoftProfile(source.oauth.profile ?? {}, {
          tenantIds: env.MICROSOFT_TENANT_IDS,
          allowedDomains: env.ALLOWED_EMAIL_DOMAINS,
        });
        if (!decision.ok) return { error: decision.code };

        const authTime = authTimeFromClaim(source.oauth.profile?.auth_time);
        if (context?.request && authTime) {
          authTimes.set(context.request, authTime);
        }

        const allowedEmails =
          env.APP_ENV === "development"
            ? (await db.allowedEmail.findMany({ select: { email: true } })).map(
                (row) => row.email,
              )
            : [];
        const permitted = isLoginPermitted({
          appEnv: env.APP_ENV,
          email: decision.email,
          allowedEmails,
          initialAdminEmail: env.INITIAL_ADMIN_EMAIL,
        });
        if (!permitted) return { error: "ME002" };
      },
    },
    // Errors that happen before we know where to go back to (a missing or wrong
    // state, for example) land on our own login screen, not on a built-in page.
    onAPIError: { errorURL: "/login" },
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { auth?: Auth };

export function getAuth(): Auth {
  if (!globalForAuth.auth) globalForAuth.auth = createAuth();
  return globalForAuth.auth;
}
