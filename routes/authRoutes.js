import express from "express";
import multer from "multer";
import { loginUser, registerUser, logoutUser } from "../controllers/authController.js";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_FILE_SIZE,
} from "../utils/imageUpload.js";
import { loginLimiter, registerLimiter } from "../middleware/rateLimiters.js";
import { requireCsrfToken } from "../middleware/csrf.js";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
      return cb(new Error("Only image files are allowed"));
    }
    cb(null, true);
  },
});

const handleUpload = (fieldName, redirectPath) => (req, res, next) => {
  upload.single(fieldName)(req, res, (err) => {
    if (err) {
      req.flash("error", err.message || "Error uploading image");
      return res.redirect(redirectPath);
    }

    next();
  });
};

router.get("/", (req, res) => res.render("index", { user: req.user }));

router.get("/register", (req, res) => res.render("register", { user: req.user }));

router.post(
  "/register",
  registerLimiter,
  handleUpload("profile_image", "/register"),
  requireCsrfToken,
  registerUser,
);

router.get("/login", (req, res) => res.render("login", { user: req.user }));

router.post(
  "/login",
  requireCsrfToken,
  loginLimiter,
  loginUser,
);

router.post("/logout", requireCsrfToken, logoutUser);

export default router;
