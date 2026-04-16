import rateLimit from "express-rate-limit";

const buildLimiter = ({ windowMs, limit, message }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message,
    validate: false,
  });

export const loginLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "Too many login attempts. Please try again later.",
});

export const registerLimiter = buildLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  message: "Too many registration attempts. Please try again later.",
});

export const profileLimiter = buildLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 15,
  message: "Too many profile update attempts. Please try again later.",
});

export const noticeLimiter = buildLimiter({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  message: "Too many notice actions. Please try again later.",
});
