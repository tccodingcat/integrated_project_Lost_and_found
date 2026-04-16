import { logError } from "./logger.js";

export const isJsonRequest = (req) =>
  req.method === "DELETE" ||
  req.xhr === true ||
  req.accepts?.(["json", "html"]) === "json";

export const handleNotFound = (req, res) => {
  if (isJsonRequest(req)) {
    return res.status(404).json({ error: "Not Found", requestId: req.requestId || null });
  }

  return res.status(404).send("Not Found");
};

export const handleError = (err, req, res, next) => {
  logError({
    event: "request.failed",
    error: err,
    req,
  });

  if (res.headersSent) {
    return next(err);
  }

  if (isJsonRequest(req)) {
    return res
      .status(500)
      .json({ error: "Internal Server Error", requestId: req.requestId || null });
  }

  return res.status(500).send("Internal Server Error");
};

export const respondWithLoggedFailure = async ({
  req,
  res,
  error,
  event,
  metadata = {},
  redirectTo,
  flashMessage = "Something went wrong. Please try again.",
  statusCode = 500,
  jsonMessage = "Internal Server Error",
  cleanup,
}) => {
  logError({
    event,
    error,
    req,
    metadata,
  });

  if (typeof cleanup === "function") {
    await cleanup();
  }

  if (redirectTo) {
    req.flash("error", flashMessage);
    return res.redirect(redirectTo);
  }

  if (isJsonRequest(req)) {
    return res.status(statusCode).json({
      error: jsonMessage,
      requestId: req.requestId || null,
    });
  }

  return res.status(statusCode).send(jsonMessage);
};
