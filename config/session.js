import session from "express-session";
import { createClient } from "redis";
import { RedisStore } from "connect-redis";

export const getSessionCookieName = () => process.env.SESSION_COOKIE_NAME || "lost-found.sid";

const parseMaxAge = (value) => {
  if (value === undefined || value === null || value === "") {
    return 24 * 60 * 60 * 1000;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24 * 60 * 60 * 1000;
};

export const getSessionCookieConfig = ({
  nodeEnv = process.env.NODE_ENV,
  sameSite = process.env.SESSION_COOKIE_SAME_SITE,
  secureMode = process.env.SESSION_COOKIE_SECURE,
  maxAge = process.env.SESSION_COOKIE_MAX_AGE_MS,
} = {}) => {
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

const shouldUseRedis = (sessionStoreMode, disableRedis) => {
  if (disableRedis || sessionStoreMode === "memory") {
    return false;
  }

  if (sessionStoreMode === "redis") {
    return true;
  }

  return Boolean(process.env.REDIS_URL);
};

export const createSessionSupport = async ({
  sessionStoreMode = process.env.SESSION_STORE || "auto",
  disableRedis = false,
  redisUrl = process.env.REDIS_URL,
} = {}) => {
  if (!shouldUseRedis(sessionStoreMode, disableRedis)) {
    return createMemorySessionSupport();
  }

  if (!redisUrl) {
    if (process.env.NODE_ENV === "production" || sessionStoreMode === "redis") {
      throw new Error("REDIS_URL is required when SESSION_STORE=redis");
    }

    return createMemorySessionSupport();
  }

  const client = createClient({ url: redisUrl });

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
    if (process.env.NODE_ENV === "production" || sessionStoreMode === "redis") {
      throw error;
    }

    console.warn("Redis session store unavailable, falling back to memory store:", error.message);
    return createMemorySessionSupport();
  }
};
