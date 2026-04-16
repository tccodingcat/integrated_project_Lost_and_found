import mongoose from "mongoose";
import { LIMITS } from "../utils/validation.js";

const noticeSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["lost", "found"], required: true },
    date: { type: Date, required: true },
    venue: { type: String, trim: true, maxlength: LIMITS.venueMax },
    contact: { type: String, trim: true, maxlength: LIMITS.contactMax },
    description: { type: String, trim: true, maxlength: LIMITS.descriptionMax },
    image: String,
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    responses: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        message: { type: String, trim: true, maxlength: LIMITS.replyMax },
        date: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true },
);

export default mongoose.model("Notice", noticeSchema);
