import {
  deleteUploadedImage,
  getInvalidImageMessage,
  persistImageUpload,
} from "../utils/imageUpload.js";
import {
  createNoticeRecord,
  deleteNoticeById,
  findNoticeById,
  findNoticesByOwner,
  findRecentNotices,
} from "../repositories/noticeRepository.js";
import { respondWithLoggedFailure } from "../utils/errorHandling.js";
import {
  LIMITS,
  validateBoundedText,
  validateNoticeDate,
  validateNoticeType,
} from "../utils/validation.js";

export const renderNoticeForm = (req, res) => {
  res.render("notice_form", { user: req.user });
};

export const createNotice = async (req, res) => {
  let imagePath = null;

  try {
    const typeValidation = validateNoticeType(req.body?.type);
    const dateValidation = validateNoticeDate(req.body?.date);
    const venueValidation = validateBoundedText(req.body?.venue, {
      fieldLabel: "Location",
      max: LIMITS.venueMax,
    });
    const contactValidation = validateBoundedText(req.body?.contact, {
      fieldLabel: "Contact info",
      max: LIMITS.contactMax,
    });
    const descriptionValidation = validateBoundedText(req.body?.description, {
      fieldLabel: "Description",
      max: LIMITS.descriptionMax,
    });

    for (const validation of [
      typeValidation,
      dateValidation,
      venueValidation,
      contactValidation,
      descriptionValidation,
    ]) {
      if (!validation.valid) {
        req.flash("error", validation.message);
        return res.redirect("/notices/new");
      }
    }

    if (req.file) {
      imagePath = await persistImageUpload(req.file, {
        prefix: "notice",
        identifier: req.user._id,
      });
    }

    await createNoticeRecord({
      type: typeValidation.value,
      date: dateValidation.value,
      venue: venueValidation.value,
      contact: contactValidation.value,
      description: descriptionValidation.value,
      image: imagePath,
      owner: req.user._id,
    });

    res.redirect("/notices");
  } catch (error) {
    const isInvalidImageError =
      error instanceof Error && error.message === getInvalidImageMessage();

    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "notice.create.failed",
      redirectTo: "/notices/new",
      flashMessage: isInvalidImageError ? error.message : "Error creating notice",
      cleanup: imagePath ? () => deleteUploadedImage(imagePath) : undefined,
    });
  }
};

export const getAllNotices = async (req, res) => {
  try {
    // Fetch notices sorted newest-first
    const notices = await findRecentNotices();

    // Ensure each notice's responses are newest-first as well
    const normalized = notices.map((n) => {
      const notice = n.toObject ? n.toObject() : n;
      if (notice.responses && Array.isArray(notice.responses)) {
        notice.responses.sort((a, b) => new Date(b.date) - new Date(a.date));
      }
      return notice;
    });

    res.render("notices", { notices: normalized, user: req.user, pageTitle: "All Notices" });
  } catch (error) {
    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "notice.list.failed",
    });
  }
};

export const getMyNotices = async (req, res) => {
  try {
    const notices = await findNoticesByOwner(req.user._id);

    res.render("notices", { notices, user: req.user, pageTitle: "My Notices" });
  } catch (error) {
    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "notice.list_owned.failed",
    });
  }
};

export const deleteNotice = async (req, res) => {
  try {
    const notice = await findNoticeById(req.params.id);

    if (!notice) {
      return res.status(404).json({ error: "Notice not found" });
    }

    if (notice.owner.toString() !== req.user._id.toString()) {
      return res.status(403).json({ error: "You can only delete your own notices" });
    }

    await deleteNoticeById(req.params.id);
    return res.status(200).json({ message: "Notice deleted successfully" });
  } catch (error) {
    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "notice.delete.failed",
    });
  }
};

export const replyToNotice = async (req, res) => {
  try {
    const messageValidation = validateBoundedText(req.body?.message, {
      fieldLabel: "Reply message",
      max: LIMITS.replyMax,
    });

    if (!messageValidation.valid) {
      req.flash("error", messageValidation.message);
      return res.redirect("/notices");
    }

    const notice = await findNoticeById(req.params.id);

    if (!notice) {
      req.flash("error", "Notice not found");
      return res.redirect("/notices");
    }

    notice.responses.push({
      user: req.user._id,
      message: messageValidation.value,
    });

    await notice.save();
    req.flash("success", "Reply posted successfully");
    res.redirect("/notices");
  } catch (error) {
    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "notice.reply.failed",
      redirectTo: "/notices",
      flashMessage: "Error posting reply",
    });
  }
};
