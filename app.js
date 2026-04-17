import express from "express";
import cookieParser from "cookie-parser";
import passport from "passport";
import flash from "connect-flash";
import helmet from "helmet";
import session from "express-session";
import path from "path";
import { fileURLToPath } from "url";

import authRoutes from "./routes/authRoutes.js";
import noticeRoutes from "./routes/noticeRoutes.js";
import profileRoutes from "./routes/profileRoutes.js";
import initializePassport from "./config/passport.js";
import {
  createSessionSupport,
  getSessionCookieConfig,
  getSessionCookieName,
  validateRuntimeSessionConfig,
} from "./config/session.js";
import { attachCsrfToken } from "./middleware/csrf.js";
import { attachRequestContext } from "./middleware/requestContext.js";
import { ALLOWED_IMAGE_MIME_TYPES } from "./utils/imageUpload.js";
import { PASSWORD_MIN_LENGTH } from "./utils/passwordPolicy.js";
import { escapeHtml } from "./utils/html.js";
import { handleError, handleNotFound } from "./utils/errorHandling.js";
import { LIMITS } from "./utils/validation.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const buildContentSecurityPolicy = () => ({
  directives: {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    connectSrc: ["'self'"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    imgSrc: ["'self'", "data:"],
    objectSrc: ["'none'"],
    scriptSrc: ["'self'", "https://cdn.jsdelivr.net"],
    styleSrc: ["'self'", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com"],
  },
});

export async function createApp({
  disableRedis = false,
  sessionSecret = process.env.SESSION_SECRET,
  sessionStoreMode = process.env.SESSION_STORE || "auto",
  redisUrl = process.env.REDIS_URL,
} = {}) {
  validateRuntimeSessionConfig({
    sessionSecret,
    nodeEnv: process.env.NODE_ENV,
    sameSite: process.env.SESSION_COOKIE_SAME_SITE,
    secureMode: process.env.SESSION_COOKIE_SECURE,
    sessionStoreMode,
    disableRedis,
    redisUrl,
  });

  const app = express();
  const sessionSupport = await createSessionSupport({
    disableRedis,
    nodeEnv: process.env.NODE_ENV,
    sessionStoreMode,
    redisUrl,
  });

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.set("view engine", "ejs");
  app.set("views", path.join(__dirname, "views"));

  app.get("/healthz", (req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.use(
    helmet({
      contentSecurityPolicy: buildContentSecurityPolicy(),
    }),
  );

  app.use(attachRequestContext);
  app.use(express.urlencoded({ extended: true, limit: "100kb" }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(
    session({
      name: getSessionCookieName(),
      secret: sessionSecret,
      store: sessionSupport.store,
      resave: false,
      saveUninitialized: false,
      cookie: getSessionCookieConfig(),
    }),
  );
  app.use(flash());
  initializePassport(passport);
  app.use(passport.initialize());
  app.use(passport.session());
  app.use(attachCsrfToken);

  app.use((req, res, next) => {
    res.locals.user = req.user || null;
    res.locals.error = req.flash("error");
    res.locals.success = req.flash("success");
    res.locals.passwordMinLength = PASSWORD_MIN_LENGTH;
    res.locals.validationLimits = LIMITS;
    res.locals.allowedImageAccept = [...ALLOWED_IMAGE_MIME_TYPES].join(",");
    res.locals.escapeHtml = escapeHtml;
    res.locals.pageTitle = res.locals.pageTitle || "Lost & Found";
    next();
  });

  app.use(express.static(path.join(__dirname, "public")));
  app.use("/vendor/jquery", express.static(path.join(__dirname, "node_modules/jquery/dist")));

  app.use("/", authRoutes);
  app.use("/notices", noticeRoutes);
  app.use("/profile", profileRoutes);

  app.use(handleNotFound);
  app.use(handleError);

  app.locals.shutdown = sessionSupport.close;

  return app;
}
