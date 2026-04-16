import express from "express";
import passport from "passport";
import multer from "multer";
import path from "path";
import fs from "fs";
import { registerUser, logoutUser } from "../controllers/authController.js";
import csrfProtection, { setCsrfToken } from "../config/csrf.js";

const router = express.Router();

const uploadDir = path.join(process.cwd(), "public", "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || "";
    cb(null, `profile-${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedExts = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
    const ext = path.extname(file.originalname).toLowerCase();

    const isImageMime = typeof file.mimetype === "string" && file.mimetype.startsWith("image/");
    if (!isImageMime) return cb(new Error("Only image files are allowed"));
    if (!allowedExts.has(ext)) return cb(new Error("Unsupported image format"));

    cb(null, true);
  },
});

router.get("/", csrfProtection, setCsrfToken, (req, res) => res.render("index", { user: req.user }));

router.get("/register", csrfProtection, setCsrfToken, (req, res) => res.render("register", { user: req.user }));

router.post(
  "/register",
  (req, res, next) => {
    upload.single("profile_image")(req, res, function (err) {
      if (err) {
        req.flash("error", err.message || "Error uploading image");
        return res.redirect("/register");
      }
      next();
    });
  },
  csrfProtection,
  registerUser,
);

router.get("/login", csrfProtection, setCsrfToken, (req, res) => res.render("login", { user: req.user }));

router.post(
  "/login",
  csrfProtection,
  passport.authenticate("local", {
    successRedirect: "/notices",
    failureRedirect: "/login",
    failureFlash: true,
  }),
);

router.get("/logout", logoutUser);

export default router;
