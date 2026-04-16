import express from "express";
import multer from "multer";
import path from "path";
import {
  getAllNotices,
  getMyNotices,
  renderNoticeForm,
  createNotice,
  deleteNotice,
  replyToNotice,
} from "../controllers/noticeController.js";
import { ensureAuth } from "../middleware/authMiddleware.js";
import csrfProtection, { setCsrfToken } from "../config/csrf.js";

const router = express.Router();

// Configure Multer for image uploads
// save files to disk; only allow image types and limit size to 2MB
const upload = multer({
  dest: "public/uploads/",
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

router.get("/", csrfProtection, setCsrfToken, getAllNotices);
router.get("/my", ensureAuth, csrfProtection, setCsrfToken, getMyNotices);
router.get("/new", ensureAuth, csrfProtection, setCsrfToken, renderNoticeForm);
// Multer runs first so req.body contains the _csrf field (multipart forms),
// then CSRF validates, then we create the notice.
router.post(
  "/new",
  ensureAuth,
  (req, res, next) => {
    upload.single("image")(req, res, function (err) {
      if (err) {
        req.flash("error", err.message || "Error uploading image");
        return res.redirect("/notices/new");
      }
      next();
    });
  },
  csrfProtection,
  createNotice,
);
router.delete("/:id", ensureAuth, csrfProtection, deleteNotice);
router.post("/:id/reply", ensureAuth, csrfProtection, replyToNotice);

export default router;
