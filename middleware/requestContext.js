import crypto from "node:crypto";

const REQUEST_ID_HEADER = "X-Request-Id";

const normalizeRequestId = (value) => {
  const candidate = String(value || "").trim();

  if (!candidate) {
    return null;
  }

  return candidate.slice(0, 128);
};

export const getRequestIdHeaderName = () => REQUEST_ID_HEADER;

export const attachRequestContext = (req, res, next) => {
  const requestId = normalizeRequestId(req.get?.(REQUEST_ID_HEADER)) || crypto.randomUUID();

  req.requestId = requestId;
  res.locals.requestId = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);

  next();
};
