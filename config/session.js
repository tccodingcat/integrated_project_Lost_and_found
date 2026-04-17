import session from "express-session";
import { createClient } from "redis";
import { RedisStore } from "connect-redis";

const DEFAULT_SESSION_COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const VALID_SESSION_COOKIE_SECURE_VALUES = new Set(["true", "false", "auto"]);
const VALID_SESSION_COOKIE_SAME_SITE_VALUES = new Set(["lax", "strict", "none"]);
const WEAK_SESSION_SECRET_DENYLIST = new Set([
  "change-me",
  "changeme",
  "secret",
  "test-secret",
  "default",
  "password",
  "replace-me",
  "replaceme",
  "your-secret-here",
  "example",
  "sample",
]);

export const getSessionCookieName = () => process.env.SESSION_COOKIE_NAME || "lost-found.sid";

const parseMaxAge = (value) => {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_SESSION_COOKIE_MAX_AGE_MS;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SESSION_COOKIE_MAX_AGE_MS;
};

const normalizeSessionSecret = (secret) =>
  typeof secret === "string" ? secret.toLowerCase().replace(/\s+/g, "") : "";

export const isWeakSessionSecret = (secret) => {
  const rawSecret = typeof secret === "string" ? secret : "";
  const normalizedSecret = normalizeSessionSecret(rawSecret);

  if (!normalizedSecret || rawSecret.length < 32) {
    return true;
  }

  if (WEAK_SESSION_SECRET_DENYLIST.has(normalizedSecret)) {
    return true;
  }

  return /^([\s\S])\1+$/.test(rawSecret);
};

const validateSessionCookieSettings = ({ nodeEnv, sameSite, secureMode }) => {
  if (
    sameSite !== undefined &&
    sameSite !== null &&
    sameSite !== "" &&
    !VALID_SESSION_COOKIE_SAME_SITE_VALUES.has(sameSite)
  ) {
    throw new Error("SESSION_COOKIE_SAME_SITE must be one of: lax, strict, none");
  }

  if (
    secureMode !== undefined &&
    secureMode !== null &&
    secureMode !== "" &&
    !VALID_SESSION_COOKIE_SECURE_VALUES.has(secureMode)
  ) {
    throw new Error("SESSION_COOKIE_SECURE must be one of: true, false, auto");
  }

  if (nodeEnv === "production" && secureMode === "false") {
    throw new Error("SESSION_COOKIE_SECURE=false is not allowed in production");
  }
};

const assertProductionRedisConfig = ({ nodeEnv, disableRedis, sessionStoreMode, redisUrl }) => {
  if (nodeEnv !== "production") {
    return;
  }

  if (disableRedis) {
    throw new Error(
      "Redis-backed sessions are required in production; remove disableRedis and provide REDIS_URL.",
    );
  }

  if (sessionStoreMode === "memory") {
    throw new Error(
      "SESSION_STORE=memory is not allowed in production; use SESSION_STORE=redis or auto with REDIS_URL set.",
    );
  }

  if (!redisUrl) {
    throw new Error("REDIS_URL is required in production for Redis-backed sessions.");
  }
};

const describeRedisTarget = (redisUrl) => {
  try {
    const url = new URL(redisUrl);
    const port = url.port ? `:${url.port}` : "";
    return `${url.protocol}//${url.hostname}${port}`;
  } catch {
    return "the configured REDIS_URL";
  }
};

export const validateRuntimeSessionConfig = ({
  sessionSecret = process.env.SESSION_SECRET,
  nodeEnv = process.env.NODE_ENV,
  sameSite = process.env.SESSION_COOKIE_SAME_SITE,
  secureMode = process.env.SESSION_COOKIE_SECURE,
  sessionStoreMode = process.env.SESSION_STORE || "auto",
  disableRedis = false,
  redisUrl = process.env.REDIS_URL,
} = {}) => {
  if (isWeakSessionSecret(sessionSecret)) {
    throw new Error(
      "SESSION_SECRET must be at least 32 characters and must not be blank, placeholder, or repeated characters.",
    );
  }

  validateSessionCookieSettings({ nodeEnv, sameSite, secureMode });
  assertProductionRedisConfig({ nodeEnv, disableRedis, sessionStoreMode, redisUrl });
};

export const getSessionCookieConfig = ({
  nodeEnv = process.env.NODE_ENV,
  sameSite = process.env.SESSION_COOKIE_SAME_SITE,
  secureMode = process.env.SESSION_COOKIE_SECURE,
  maxAge = process.env.SESSION_COOKIE_MAX_AGE_MS,
} = {}) => {
  validateSessionCookieSettings({ nodeEnv, sameSite, secureMode });

  const isProduction = nodeEnv === "production";
  const normalizedSameSite = sameSite || "lax";

  let secure = isProduction;
  if (secureMode === "true") {
    secure = true;
  } else if (secureMode === "false") {
    secure = false;
  } else if (secureMode === "auto" && !isProduction) {
    secure = "auto";
  }

  return {
    httpOnly: true,
    sameSite: normalizedSameSite,
    secure,
    maxAge: parseMaxAge(maxAge),
  };
};

const createMemorySessionSupport = () => ({
  store: new session.MemoryStore(),
  close: async () => {},
});

const shouldUseRedis = (sessionStoreMode, disableRedis, redisUrl) => {
  if (disableRedis || sessionStoreMode === "memory") {
    return false;
  }

  if (sessionStoreMode === "redis") {
    return true;
  }

  return Boolean(redisUrl);
};

export const createSessionSupport = async ({
  sessionStoreMode = process.env.SESSION_STORE || "auto",
  disableRedis = false,
  nodeEnv = process.env.NODE_ENV,
  redisUrl = process.env.REDIS_URL,
  createClientImpl = createClient,
} = {}) => {
  assertProductionRedisConfig({ nodeEnv, disableRedis, sessionStoreMode, redisUrl });

  if (!shouldUseRedis(sessionStoreMode, disableRedis, redisUrl)) {
    return createMemorySessionSupport();
  }

  if (!redisUrl) {
    if (nodeEnv === "production" || sessionStoreMode === "redis") {
      throw new Error("REDIS_URL is required when SESSION_STORE=redis");
    }

    return createMemorySessionSupport();
  }

  const client = createClientImpl({ url: redisUrl });

  try {
    await client.connect();
    return {
      store: new RedisStore({ client, prefix: "sess:" }),
      close: async () => {
        if (client.isOpen) {
          await client.quit();
        }
      },
    };
  } catch (error) {
    const message = `Unable to connect to Redis session store at ${describeRedisTarget(
      redisUrl,
    )}. Check REDIS_URL, network reachability, and Redis health. Original error: ${error.message}`;

    if (nodeEnv === "production" || sessionStoreMode === "redis") {
      throw new Error(message);
    }

    console.warn(`${message} Falling back to memory store in non-production.`);
    return createMemorySessionSupport();
  }
};
