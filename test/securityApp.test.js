import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ejs from "ejs";
import passport from "passport";
import { createApp } from "../app.js";
import User from "../models/User.js";
import authRoutes from "../routes/authRoutes.js";
import noticeRoutes from "../routes/noticeRoutes.js";
import initializePassport from "../config/passport.js";
import {
  createSessionSupport,
  getSessionCookieConfig,
  getSessionCookieName,
} from "../config/session.js";
import {
  findUserByIdWithPassword,
  findUserByLoginIdWithPassword,
} from "../repositories/userRepository.js";
import {
  attachCsrfToken,
  generateCsrfToken,
  renderCsrfInput,
  requireCsrfToken,
} from "../middleware/csrf.js";
import {
  attachRequestContext,
  getRequestIdHeaderName,
} from "../middleware/requestContext.js";
import { escapeHtml } from "../utils/html.js";
import { loginUser, logoutUser } from "../controllers/authController.js";
import { INVALID_LOGIN_MESSAGE } from "../utils/authMessages.js";
import { handleError, handleNotFound } from "../utils/errorHandling.js";
import { buildRequestLogContext } from "../utils/logger.js";
import {
  LIMITS,
  validateEmail,
  validateLoginId,
  validateNickname,
} from "../utils/validation.js";

const createMockResponse = () => {
  const res = {
    locals: {},
    statusCode: 200,
    body: null,
    headers: {},
    clearCookieName: null,
    redirectLocation: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    send(payload) {
      this.body = payload;
      return this;
    },
    clearCookie(name) {
      this.clearCookieName = name;
    },
    redirect(location) {
      this.redirectLocation = location;
      return this;
    },
    getHeader(name) {
      return this.headers[name.toLowerCase()] ?? null;
    },
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
  };

  return res;
};

const invokeMiddleware = (middleware, req) =>
  new Promise((resolve, reject) => {
    const res = createMockResponse();

    middleware(req, res, (error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve({ req, res });
    });
  });

const withEnv = async (overrides, callback) => {
  const originalValues = new Map();

  for (const [key, value] of Object.entries(overrides)) {
    originalValues.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    return await callback();
  } finally {
    for (const [key, value] of originalValues.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const renderView = (relativePath, locals) =>
  ejs.renderFile(path.join(__dirname, "..", relativePath), locals, { async: true });

const findRouteLayer = (router, routePath, method) =>
  router.stack.find((layer) => layer.route?.path === routePath && layer.route.methods?.[method]);

const STRONG_SESSION_SECRET = "0123456789abcdef0123456789ABCDEF";

test("escapeHtml neutralises attacker-controlled notice content", () => {
  const payload = `<script>alert("owned")</script><img src=x onerror=alert(1)>`;
  const escaped = escapeHtml(payload);

  assert.equal(escaped.includes("<script>"), false);
  assert.equal(escaped.includes("<img"), false);
  assert.match(escaped, /&lt;script&gt;/);
});

test("validation helpers normalize and bound auth fields", () => {
  assert.deepEqual(validateLoginId("  My_User-1 "), {
    valid: true,
    value: "my_user-1",
  });
  assert.deepEqual(validateEmail("  PERSON@Example.COM "), {
    valid: true,
    value: "person@example.com",
  });
  assert.deepEqual(validateNickname("  Tester  "), {
    valid: true,
    value: "Tester",
  });

  assert.equal(validateLoginId("x".repeat(LIMITS.loginIdMax + 1)).valid, false);
  assert.equal(validateNickname("x".repeat(LIMITS.nicknameMax + 1)).valid, false);
});

test("user schema excludes password hashes from default selection", () => {
  assert.equal(User.schema.path("password").options.select, false);
});

test("user repository only selects password hashes in auth-specific helpers", () => {
  const originalFindById = User.findById;
  const originalFindOne = User.findOne;
  const selections = [];

  User.findById = () => ({
    select(value) {
      selections.push(["findById", value]);
      return "findById-selected";
    },
  });
  User.findOne = () => ({
    select(value) {
      selections.push(["findOne", value]);
      return "findOne-selected";
    },
  });

  try {
    assert.equal(findUserByIdWithPassword("user-id"), "findById-selected");
    assert.equal(findUserByLoginIdWithPassword("login-id"), "findOne-selected");
    assert.deepEqual(selections, [
      ["findById", "+password"],
      ["findOne", "+password"],
    ]);
  } finally {
    User.findById = originalFindById;
    User.findOne = originalFindOne;
  }
});

test("CSRF middleware generates and validates a token", async () => {
  const req = {
    method: "GET",
    session: {},
  };
  const { res } = await invokeMiddleware(attachCsrfToken, req);

  assert.equal(typeof req.session.csrfToken, "string");
  assert.match(req.session.csrfToken, /^[a-f0-9]{64}$/);
  assert.equal(res.locals.csrfToken, req.session.csrfToken);
  assert.equal(res.locals.csrfInput, renderCsrfInput(req.session.csrfToken));

  const validRequest = {
    method: "POST",
    session: { csrfToken: req.session.csrfToken },
    body: { _csrf: req.session.csrfToken },
    query: {},
    get: () => undefined,
    accepts: () => "html",
  };

  await invokeMiddleware(requireCsrfToken, validRequest);
});

test("CSRF middleware rejects missing or mismatched tokens", async () => {
  const req = {
    method: "POST",
    session: { csrfToken: generateCsrfToken() },
    body: {},
    query: {},
    get: () => undefined,
    accepts: () => "html",
  };
  const res = createMockResponse();

  requireCsrfToken(req, res, () => {
    throw new Error("expected CSRF failure");
  });

  assert.equal(res.statusCode, 403);
  assert.equal(res.body, "Invalid CSRF token");
});

test("logoutUser destroys the session and clears the configured cookie", async () => {
  let destroyCalls = 0;
  const req = {
    logout(callback) {
      callback();
    },
    session: {
      destroy(callback) {
        destroyCalls += 1;
        callback();
      },
    },
  };
  const res = createMockResponse();

  logoutUser(req, res, (error) => {
    if (error) {
      throw error;
    }
  });

  assert.equal(destroyCalls, 1);
  assert.equal(res.clearCookieName, getSessionCookieName());
  assert.equal(res.redirectLocation, "/");
});

test("request context middleware assigns and exposes a request id", async () => {
  const req = {
    method: "GET",
    get(headerName) {
      assert.equal(headerName, getRequestIdHeaderName());
      return "";
    },
  };
  const { req: nextReq, res } = await invokeMiddleware(attachRequestContext, req);

  assert.match(nextReq.requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(res.locals.requestId, nextReq.requestId);
  assert.equal(res.getHeader(getRequestIdHeaderName()), nextReq.requestId);
});

test("request context middleware preserves a trusted forwarded request id", async () => {
  const req = {
    method: "GET",
    get(headerName) {
      assert.equal(headerName, getRequestIdHeaderName());
      return "edge-request-123";
    },
  };
  const { req: nextReq, res } = await invokeMiddleware(attachRequestContext, req);

  assert.equal(nextReq.requestId, "edge-request-123");
  assert.equal(res.getHeader(getRequestIdHeaderName()), "edge-request-123");
});

test("loginUser regenerates the session before establishing a login", async (t) => {
  const originalAuthenticate = passport.authenticate;
  let regenerateCalls = 0;
  let loginCalls = 0;

  passport.authenticate = (strategy, callback) => {
    assert.equal(strategy, "local");

    return (req, res, next) => {
      callback(null, { _id: "user-1", nickname: "Tester" }, { message: INVALID_LOGIN_MESSAGE });
    };
  };

  t.after(() => {
    passport.authenticate = originalAuthenticate;
  });

  const flashes = [];
  const req = {
    flash(type, message) {
      flashes.push({ type, message });
    },
    session: {
      regenerate(callback) {
        regenerateCalls += 1;
        callback();
      },
    },
    logIn(user, callback) {
      loginCalls += 1;
      assert.equal(user.nickname, "Tester");
      callback();
    },
  };
  const res = createMockResponse();

  loginUser(req, res, (error) => {
    if (error) {
      throw error;
    }
  });

  assert.equal(regenerateCalls, 1);
  assert.equal(loginCalls, 1);
  assert.deepEqual(flashes, [{ type: "success", message: "Login successful" }]);
  assert.equal(res.redirectLocation, "/notices");
});

test("loginUser returns a generic failure without logging the user in", async (t) => {
  const originalAuthenticate = passport.authenticate;
  let loginCalls = 0;

  passport.authenticate = (strategy, callback) => {
    assert.equal(strategy, "local");

    return (req, res, next) => {
      callback(null, false, { message: INVALID_LOGIN_MESSAGE });
    };
  };

  t.after(() => {
    passport.authenticate = originalAuthenticate;
  });

  const flashes = [];
  const req = {
    flash(type, message) {
      flashes.push({ type, message });
    },
    session: {
      regenerate() {
        throw new Error("session should not regenerate on failed login");
      },
    },
    logIn() {
      loginCalls += 1;
    },
  };
  const res = createMockResponse();

  loginUser(req, res, (error) => {
    if (error) {
      throw error;
    }
  });

  assert.equal(loginCalls, 0);
  assert.deepEqual(flashes, [{ type: "error", message: INVALID_LOGIN_MESSAGE }]);
  assert.equal(res.redirectLocation, "/login");
});

test("passport local strategy returns a single generic auth failure message", async (t) => {
  const originalFindOne = User.findOne;
  const observedQueries = [];

  const strategies = [];
  initializePassport({
    use(strategy) {
      strategies.push(strategy);
    },
    serializeUser() {},
    deserializeUser() {},
  });

  assert.equal(strategies.length, 1);
  const strategy = strategies[0];

  const invokeVerify = (loginId, password) =>
    new Promise((resolve, reject) => {
      strategy._verify(loginId, password, (error, user, info) => {
        if (error) {
          reject(error);
          return;
        }

        resolve({ user, info });
      });
    });

  User.findOne = async (query) => {
    observedQueries.push(query);
    return null;
  };
  const missingUser = await invokeVerify("  MISSING  ", "Password123!");
  assert.equal(missingUser.user, false);
  assert.equal(missingUser.info.message, INVALID_LOGIN_MESSAGE);
  assert.deepEqual(observedQueries[0], { login_id: "missing" });

  User.findOne = async () => ({
    matchPassword: async () => false,
  });
  const wrongPassword = await invokeVerify("alice", "wrong-password");
  assert.equal(wrongPassword.user, false);
  assert.equal(wrongPassword.info.message, INVALID_LOGIN_MESSAGE);

  t.after(() => {
    User.findOne = originalFindOne;
  });
});

test("session support falls back to memory when Redis is disabled", async () => {
  const sessionSupport = await createSessionSupport({
    disableRedis: true,
    nodeEnv: "development",
  });

  assert.equal(sessionSupport.store.constructor.name, "MemoryStore");
});

test("session support stays fail-closed for production Redis requirements", async () => {
  await assert.rejects(
    () => createSessionSupport({ disableRedis: true, nodeEnv: "production" }),
    /Redis-backed sessions are required in production/,
  );

  await assert.rejects(
    () =>
      createSessionSupport({
        nodeEnv: "production",
        sessionStoreMode: "memory",
        redisUrl: "redis://redis:6379",
      }),
    /SESSION_STORE=memory is not allowed in production/,
  );

  await assert.rejects(
    () =>
      createSessionSupport({
        nodeEnv: "production",
        sessionStoreMode: "auto",
        redisUrl: "",
      }),
    /REDIS_URL is required in production for Redis-backed sessions/,
  );
});

test("session cookie config is strict in production and proxy-friendly in development", () => {
  assert.deepEqual(getSessionCookieConfig({ nodeEnv: "production" }), {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    maxAge: 86400000,
  });

  assert.deepEqual(
    getSessionCookieConfig({
      nodeEnv: "development",
      secureMode: "auto",
      sameSite: "strict",
      maxAge: "60000",
    }),
    {
      httpOnly: true,
      sameSite: "strict",
      secure: "auto",
      maxAge: 60000,
    },
  );
});

test("app startup rejects blank, placeholder, short, and repeated session secrets", async () => {
  const invalidSecrets = [
    "",
    "   ",
    "change-me",
    "  test-secret  ",
    "a".repeat(31),
    "z".repeat(32),
  ];

  for (const sessionSecret of invalidSecrets) {
    await assert.rejects(
      () => createApp({ sessionSecret, disableRedis: true }),
      /SESSION_SECRET must be at least 32 characters and must not be blank, placeholder, or repeated characters/,
    );
  }
});

test("app startup rejects invalid session cookie env values", async () => {
  await withEnv(
    {
      NODE_ENV: "development",
      SESSION_COOKIE_SECURE: "sometimes",
      SESSION_COOKIE_SAME_SITE: "lax",
    },
    async () => {
      await assert.rejects(
        () => createApp({ sessionSecret: STRONG_SESSION_SECRET, disableRedis: true }),
        /SESSION_COOKIE_SECURE must be one of: true, false, auto/,
      );
    },
  );

  await withEnv(
    {
      NODE_ENV: "development",
      SESSION_COOKIE_SECURE: "auto",
      SESSION_COOKIE_SAME_SITE: "permissive",
    },
    async () => {
      await assert.rejects(
        () => createApp({ sessionSecret: STRONG_SESSION_SECRET, disableRedis: true }),
        /SESSION_COOKIE_SAME_SITE must be one of: lax, strict, none/,
      );
    },
  );
});

test("app startup rejects SESSION_COOKIE_SECURE=false in production", async () => {
  await withEnv(
    {
      NODE_ENV: "production",
      SESSION_COOKIE_SECURE: "false",
      SESSION_COOKIE_SAME_SITE: "lax",
    },
    async () => {
      await assert.rejects(
        () => createApp({ sessionSecret: STRONG_SESSION_SECRET, disableRedis: true }),
        /SESSION_COOKIE_SECURE=false is not allowed in production/,
      );
    },
  );
});

test("buildRequestLogContext keeps request metadata and user id only", () => {
  assert.deepEqual(
    buildRequestLogContext({
      requestId: "req-123",
      method: "POST",
      originalUrl: "/notices/new",
      ip: "127.0.0.1",
      user: { _id: "507f1f77bcf86cd799439011", password: "secret" },
    }),
    {
      requestId: "req-123",
      method: "POST",
      path: "/notices/new",
      ip: "127.0.0.1",
      userId: "507f1f77bcf86cd799439011",
    },
  );
});

test("notices partial escapes attacker-controlled notice content", async () => {
  const html = await renderView("views/partials/notices.ejs", {
    pageTitle: "All Notices",
    user: null,
    csrfInput: "",
    escapeHtml,
    validationLimits: LIMITS,
    notices: [
      {
        _id: "507f1f77bcf86cd799439011",
        type: "lost",
        description: `<script>alert("owned")</script>`,
        venue: `<img src=x onerror=alert(1)>`,
        contact: `"><script>alert("contact")</script>`,
        owner: { _id: "507f1f77bcf86cd799439012", nickname: `<svg onload=alert(1)>` },
        responses: [
          {
            user: { nickname: `<script>alert("reply")</script>` },
            message: `<img src=x onerror=alert("reply")>`,
            date: new Date("2026-04-17T00:00:00Z"),
          },
        ],
        date: new Date("2026-04-17T00:00:00Z"),
      },
    ],
  });

  assert.equal(html.includes(`<script>alert("owned")</script>`), false);
  assert.equal(html.includes(`<img src=x onerror=alert(1)>`), false);
  assert.match(html, /&lt;script&gt;alert/);
});

test("home wrapper renders without optional notice locals", async () => {
  const app = await createApp({ sessionSecret: STRONG_SESSION_SECRET, disableRedis: true });
  const html = await new Promise((resolve, reject) => {
    app.render(
      "index",
      {
        user: null,
        error: [],
        success: [],
        passwordMinLength: 10,
        pageTitle: "Lost & Found",
        csrfToken: "token",
        csrfInput: '<input type="hidden" name="_csrf" value="token" />',
      },
      (error, rendered) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(rendered);
      },
    );
  });

  assert.match(html, /Lost &amp; Found/);
});

test("register and notice routes include CSRF protection", () => {
  const registerRoute = findRouteLayer(authRoutes, "/register", "post");
  const logoutRoute = findRouteLayer(authRoutes, "/logout", "post");
  const noticeCreateRoute = findRouteLayer(noticeRoutes, "/new", "post");
  const replyRoute = findRouteLayer(noticeRoutes, "/:id/reply", "post");

  assert.ok(registerRoute);
  assert.ok(logoutRoute);
  assert.ok(noticeCreateRoute);
  assert.ok(replyRoute);
  assert.match(registerRoute.route.stack.map((layer) => layer.name).join(","), /requireCsrfToken/);
  assert.match(logoutRoute.route.stack.map((layer) => layer.name).join(","), /requireCsrfToken/);
  assert.match(noticeCreateRoute.route.stack.map((layer) => layer.name).join(","), /requireCsrfToken/);
  assert.match(replyRoute.route.stack.map((layer) => layer.name).join(","), /requireCsrfToken/);
});

test("GET /logout is no longer exposed and POST /logout exists", () => {
  const getLogoutRoute = findRouteLayer(authRoutes, "/logout", "get");
  const postLogoutRoute = findRouteLayer(authRoutes, "/logout", "post");

  assert.equal(getLogoutRoute, undefined);
  assert.ok(postLogoutRoute);
});

test("login partial contains a CSRF hidden field", async () => {
  const html = await renderView("views/partials/login.ejs", {
    csrfInput: '<input type="hidden" name="_csrf" value="token" />',
    validationLimits: LIMITS,
  });

  assert.match(html, /name="_csrf"/);
  assert.match(html, /autocomplete="username"/);
});

test("upload forms only advertise the supported image types", async () => {
  const registerHtml = await renderView("views/partials/register.ejs", {
    csrfInput: "",
    passwordMinLength: 10,
    validationLimits: LIMITS,
    allowedImageAccept: "image/png,image/jpeg,image/gif,image/webp",
  });
  const noticeHtml = await renderView("views/partials/notice_form.ejs", {
    csrfInput: "",
    validationLimits: LIMITS,
    allowedImageAccept: "image/png,image/jpeg,image/gif,image/webp",
  });
  const profileHtml = await renderView("views/partials/profile.ejs", {
    csrfInput: "",
    passwordMinLength: 10,
    validationLimits: LIMITS,
    allowedImageAccept: "image/png,image/jpeg,image/gif,image/webp",
    user: {
      _id: "507f1f77bcf86cd799439011",
      nickname: "Tester",
      login_id: "tester",
      email: "tester@example.com",
      profile_image: "",
      createdAt: new Date("2026-04-17T00:00:00Z"),
    },
    escapeHtml,
  });

  const acceptPattern = /accept="image\/png,image\/jpeg,image\/gif,image\/webp"/;

  assert.match(registerHtml, acceptPattern);
  assert.match(noticeHtml, acceptPattern);
  assert.match(profileHtml, acceptPattern);
  assert.match(registerHtml, new RegExp(`maxlength="${LIMITS.loginIdMax}"`));
  assert.match(noticeHtml, new RegExp(`maxlength="${LIMITS.descriptionMax}"`));
  assert.match(profileHtml, new RegExp(`maxlength="${LIMITS.nicknameMax}"`));
});

test("app factory disables x-powered-by and trusts one proxy hop", async () => {
  const app = await createApp({ sessionSecret: STRONG_SESSION_SECRET, disableRedis: true });

  assert.equal(app.enabled("x-powered-by"), false);
  assert.equal(app.get("trust proxy"), 1);
});

test("health route is mounted before session middleware and returns ok", async () => {
  const app = await createApp({ sessionSecret: STRONG_SESSION_SECRET, disableRedis: true });
  const healthIndex = app._router.stack.findIndex((layer) => layer.route?.path === "/healthz");
  const sessionIndex = app._router.stack.findIndex((layer) => layer.name === "session");
  const healthLayer = app._router.stack[healthIndex];
  const res = createMockResponse();

  assert.notEqual(healthIndex, -1);
  assert.notEqual(sessionIndex, -1);
  assert.equal(healthIndex < sessionIndex, true);

  healthLayer.route.stack[0].handle({}, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { status: "ok" });
});

test("not found handler returns request id in JSON responses", () => {
  const req = {
    method: "GET",
    requestId: "req-404",
    accepts: () => "json",
  };
  const res = createMockResponse();

  handleNotFound(req, res);

  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, { error: "Not Found", requestId: "req-404" });
});

test("error handler hides internal details in JSON responses", () => {
  const originalConsoleError = console.error;
  const logged = [];
  console.error = (message) => {
    logged.push(message);
  };

  try {
    const req = {
      method: "GET",
      requestId: "req-500",
      originalUrl: "/test",
      accepts: () => "json",
    };
    const res = createMockResponse();

    handleError(new Error("database password leaked"), req, res, () => {});

    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { error: "Internal Server Error", requestId: "req-500" });
    assert.equal(String(logged[0]).includes("database password leaked"), true);
  } finally {
    console.error = originalConsoleError;
  }
});
