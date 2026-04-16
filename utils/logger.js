const REDACTED_KEYS = new Set([
  "password",
  "currentpassword",
  "newpassword",
  "confirmpassword",
  "token",
  "csrftoken",
  "_csrf",
  "sessionid",
  "cookie",
  "authorization",
  "set-cookie",
  "buffer",
]);

const sanitizeValue = (value, depth = 0) => {
  if (depth > 4) {
    return "[Truncated]";
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    };
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entryValue]) => {
      const normalizedKey = key.toLowerCase();

      if (REDACTED_KEYS.has(normalizedKey)) {
        return [key, "[Redacted]"];
      }

      return [key, sanitizeValue(entryValue, depth + 1)];
    }),
  );
};

export const buildRequestLogContext = (req) => ({
  requestId: req?.requestId || null,
  method: req?.method || null,
  path: req?.originalUrl || req?.url || null,
  ip: req?.ip || null,
  userId: req?.user?._id ? String(req.user._id) : null,
});

export const logError = ({ event, error, req, metadata = {} }) => {
  const entry = {
    level: "error",
    event,
    ...buildRequestLogContext(req),
    metadata: sanitizeValue(metadata),
    error: sanitizeValue(error),
  };

  if (process.env.NODE_ENV !== "production" && error instanceof Error && error.stack) {
    entry.error.stack = error.stack;
  }

  console.error(JSON.stringify(entry));
};

export const logWarn = ({ event, error, req, metadata = {} }) => {
  const entry = {
    level: "warn",
    event,
    ...buildRequestLogContext(req),
    metadata: sanitizeValue(metadata),
    error: sanitizeValue(error),
  };

  console.warn(JSON.stringify(entry));
};
