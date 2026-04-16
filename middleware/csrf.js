import crypto from "node:crypto";

const CSRF_SESSION_KEY = "csrfToken";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const timingSafeEqual = (expected, provided) => {
  if (typeof expected !== "string" || typeof provided !== "string") {
    return false;
  }

  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
};

export const getCsrfToken = (req) => req.session?.[CSRF_SESSION_KEY] ?? null;

export const generateCsrfToken = () => crypto.randomBytes(32).toString("hex");

export const renderCsrfInput = (token) =>
  token ? `<input type="hidden" name="_csrf" value="${token}" />` : "";

export const attachCsrfToken = (req, res, next) => {
  if (!req.session) {
    return next();
  }

  if (!req.session[CSRF_SESSION_KEY]) {
    req.session[CSRF_SESSION_KEY] = generateCsrfToken();
  }

  const csrfToken = req.session[CSRF_SESSION_KEY];
  res.locals.csrfToken = csrfToken;
  res.locals.csrfInput = renderCsrfInput(csrfToken);

  next();
};

const getSubmittedToken = (req) =>
  req.body?._csrf ?? req.get("x-csrf-token") ?? req.get("x-xsrf-token") ?? req.query?._csrf ?? "";

export const requireCsrfToken = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const expectedToken = getCsrfToken(req);
  const submittedToken = String(getSubmittedToken(req));

  if (!expectedToken || !timingSafeEqual(expectedToken, submittedToken)) {
    if (req.accepts(["json", "html"]) === "json" || req.method === "DELETE") {
      return res.status(403).json({ error: "Invalid CSRF token" });
    }

    return res.status(403).send("Invalid CSRF token");
  }

  next();
};
