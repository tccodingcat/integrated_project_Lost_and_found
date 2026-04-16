import Notice from "../models/Notice.js";

export const createNoticeRecord = (payload) => Notice.create(payload);

export const findRecentNotices = () =>
  Notice.find()
    .sort({ date: -1 })
    .populate("owner", "nickname")
    .populate("responses.user", "nickname");

export const findNoticesByOwner = (ownerId) =>
  Notice.find({ owner: ownerId })
    .sort({ date: -1 })
    .populate("owner", "nickname")
    .populate("responses.user", "nickname");

export const findNoticeById = (noticeId) => Notice.findById(noticeId);

export const deleteNoticeById = (noticeId) => Notice.findByIdAndDelete(noticeId);
