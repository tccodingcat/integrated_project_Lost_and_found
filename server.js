import express from "express";
import dotenv from "dotenv";
import session from "express-session";
import cookieParser from "cookie-parser";
import passport from "passport";
import flash from "connect-flash";
import { fileURLToPath } from "url";
import path from "path";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import mongoSanitize from "express-mongo-sanitize";

import authRoutes from "./routes/authRoutes.js";
import noticeRoutes from "./routes/noticeRoutes.js";
import profileRoutes from "./routes/profileRoutes.js";
import initializePassport from "./config/passport.js";
import connectDB from "./config/db.js";
import mongoose from "mongoose";
import { PASSWORD_MIN_LENGTH } from "./utils/passwordPolicy.js";

dotenv.config();
connectDB();

const app = express();

// Paths
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Middleware
app.set("view engine", "ejs");
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));

// Security headers and request hardening
app.use(
  helmet({
    contentSecurityPolicy: false, // avoid breaking existing inline/template-driven UI
  }),
);
app.use(mongoSanitize());

// Lightweight rate limiting to reduce abuse (e.g., login brute force)
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      // Use secure cookies only when running behind HTTPS
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    },
  }),
);

app.use(flash());

// Passport setup
initializePassport(passport);
app.use(passport.initialize());
app.use(passport.session());

// Global view locals
app.use((req, res, next) => {
  res.locals.user = req.user || null;
  res.locals.error = req.flash("error");
  res.locals.success = req.flash("success");
  res.locals.passwordMinLength = PASSWORD_MIN_LENGTH;
  next();
});

// Routes
app.use("/", authRoutes);
app.use("/notices", noticeRoutes);
app.use("/profile", profileRoutes);

// Server start
const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => console.log(`🚀 Server running on http://localhost:${PORT}`));

// CSRF error handler
app.use((err, req, res, next) => {
  if (err && err.code === "EBADCSRFTOKEN") {
    return res.status(403).send("Invalid CSRF token");
  }
  return next(err);
});

// Graceful shutdown
process.on("SIGTERM", async () => {
  console.log("⏹️ SIGTERM received, closing server...");
  server.close(async () => {
    await mongoose.connection.close();
    console.log("✅ MongoDB connection closed");
    process.exit(0);
  });
});

process.on("SIGINT", async () => {
  console.log("⏹️ SIGINT received, closing server...");
  server.close(async () => {
    await mongoose.connection.close();
    console.log("✅ MongoDB connection closed");
    process.exit(0);
  });
});
