import express from "express";
import multer from "multer";
import {
  getProfile,
  updateProfile,
  updatePassword,
  updateProfileImage,
} from "../controllers/profileController.js";
import { ensureAuth } from "../middleware/authMiddleware.js";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_FILE_SIZE,
} from "../utils/imageUpload.js";
import { profileLimiter } from "../middleware/rateLimiters.js";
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
      req.flash("error", err.message || "Error uploading file");
      return res.redirect(redirectPath);
    }

    next();
  });
};

router.get("/", ensureAuth, getProfile);
router.post("/update", ensureAuth, requireCsrfToken, profileLimiter, updateProfile);
router.post("/update-password", ensureAuth, requireCsrfToken, profileLimiter, updatePassword);

router.post(
  "/update-image",
  ensureAuth,
  profileLimiter,
  handleUpload("profileImage", "/profile"),
  requireCsrfToken,
  updateProfileImage,
);

export default router;
