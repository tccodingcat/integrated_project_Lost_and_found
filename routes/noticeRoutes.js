import express from "express";
import multer from "multer";
import {
  getAllNotices,
  getMyNotices,
  renderNoticeForm,
  createNotice,
  deleteNotice,
  replyToNotice,
} from "../controllers/noticeController.js";
import { ensureAuth } from "../middleware/authMiddleware.js";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_FILE_SIZE,
} from "../utils/imageUpload.js";
import { noticeLimiter } from "../middleware/rateLimiters.js";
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

router.get("/", getAllNotices);
router.get("/my", ensureAuth, getMyNotices);
router.get("/new", ensureAuth, renderNoticeForm);
// Wrap multer so file-upload errors can be captured and flashed (same approach as profileRoutes)
router.post("/new", ensureAuth, noticeLimiter, handleUpload("image", "/notices/new"), requireCsrfToken, createNotice);
router.delete("/:id", ensureAuth, requireCsrfToken, deleteNotice);
router.post("/:id/reply", ensureAuth, requireCsrfToken, noticeLimiter, replyToNotice);

export default router;
