import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { LIMITS } from "../utils/validation.js";

const userSchema = new mongoose.Schema(
  {
    login_id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      minlength: LIMITS.loginIdMin,
      maxlength: LIMITS.loginIdMax,
      match: /^[a-z0-9_-]+$/,
    },
    nickname: {
      type: String,
      required: true,
      trim: true,
      minlength: LIMITS.nicknameMin,
      maxlength: LIMITS.nicknameMax,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      maxlength: LIMITS.emailMax,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    },
    profile_image: { type: String },
    password: { type: String, required: true, select: false },
  },
  { timestamps: true },
);

userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

export default mongoose.model("User", userSchema);
