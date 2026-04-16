import { validatePassword } from "../utils/passwordPolicy.js";
import {
  deleteUploadedImage,
  getInvalidImageMessage,
  persistImageUpload,
} from "../utils/imageUpload.js";
import {
  findUserByEmailExcludingId,
  findUserById,
  findUserByIdWithPassword,
  saveUser,
} from "../repositories/userRepository.js";
import { respondWithLoggedFailure } from "../utils/errorHandling.js";
import { logWarn } from "../utils/logger.js";
import { validateEmail, validateNickname } from "../utils/validation.js";

export const getProfile = (req, res) => {
  res.render("profile", { user: req.user });
};

export const updateProfile = async (req, res) => {
  try {
    const { currentPassword } = req.body;
    const user = await findUserByIdWithPassword(req.user._id);

    // Validate current password if they're trying to change password or sensitive info
    if (!currentPassword) {
      req.flash("error", "Current password is required to update profile");
      return res.redirect("/profile");
    }

    const isMatch = await user.matchPassword(currentPassword);

    if (!isMatch) {
      req.flash("error", "Current password is incorrect");
      return res.redirect("/profile");
    }

    // Update nickname if provided
    const nicknameValidation = validateNickname(req.body?.nickname);

    if (!nicknameValidation.valid) {
      req.flash("error", nicknameValidation.message);
      return res.redirect("/profile");
    }

    user.nickname = nicknameValidation.value;

    // Update email if provided
    const emailValidation = validateEmail(req.body?.email);

    if (!emailValidation.valid) {
      req.flash("error", emailValidation.message);
      return res.redirect("/profile");
    }

    if (emailValidation.value && emailValidation.value !== user.email) {
      // Check if email already exists
      const existingEmail = await findUserByEmailExcludingId(emailValidation.value, req.user._id);
      if (existingEmail) {
        req.flash("error", "Email already in use");
        return res.redirect("/profile");
      }

      user.email = emailValidation.value;
    }

    await saveUser(user);
    req.flash("success", "Profile updated successfully");
    res.redirect("/profile");
  } catch (error) {
    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "profile.update.failed",
      redirectTo: "/profile",
      flashMessage: "Error updating profile",
    });
  }
};

export const updatePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;

    // Basic presence checks
    if (!currentPassword || !newPassword || !confirmPassword) {
      req.flash("error", "All password fields are required");
      return res.redirect("/profile");
    }

    if (newPassword !== confirmPassword) {
      req.flash("error", "New passwords do not match");
      return res.redirect("/profile");
    }

    const passwordValidation = validatePassword(newPassword);
    if (!passwordValidation.valid) {
      req.flash("error", passwordValidation.message);
      return res.redirect("/profile");
    }

    // Always operate on the logged-in user
    const user = await findUserByIdWithPassword(req.user._id);
    if (!user) {
      req.flash("error", "User not found");
      return res.redirect("/profile");
    }

    // Ensure new password differs from current password
    const samePassword = await user.matchPassword(newPassword);

    if (samePassword) {
      req.flash("error", "New password must be different from current password");
      return res.redirect("/profile");
    }

    const isMatch = await user.matchPassword(currentPassword);
    if (!isMatch) {
      req.flash("error", "Current password is incorrect");
      return res.redirect("/profile");
    }

    user.password = newPassword;
    await saveUser(user);
    req.flash("success", "Password updated successfully");
    return res.redirect("/profile");
  } catch (error) {
    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "profile.password_update.failed",
      redirectTo: "/profile",
      flashMessage: "Error updating password",
    });
  }
};

export const updateProfileImage = async (req, res) => {
  let newProfileImagePath = null;

  try {
    if (!req.file) {
      req.flash("error", "No image selected");
      return res.redirect("/profile");
    }

    const user = await findUserById(req.user._id);
    if (!user) {
      req.flash("error", "User not found");
      return res.redirect("/profile");
    }

    const previousProfileImagePath = user.profile_image;

    newProfileImagePath = await persistImageUpload(req.file, {
      prefix: "profile",
      identifier: req.user._id,
    });

    user.profile_image = newProfileImagePath;
    await saveUser(user);

    try {
      await deleteUploadedImage(previousProfileImagePath);
    } catch (cleanupError) {
      logWarn({
        event: "profile.image_cleanup.failed",
        error: cleanupError,
        req,
        metadata: {
          previousProfileImagePath,
        },
      });
    }

    req.flash("success", "Profile picture updated successfully");
    return res.redirect("/profile");
  } catch (error) {
    const isInvalidImageError =
      error instanceof Error && error.message === getInvalidImageMessage();

    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "profile.image_update.failed",
      redirectTo: "/profile",
      flashMessage: isInvalidImageError ? error.message : "Error updating profile picture",
      cleanup: newProfileImagePath ? () => deleteUploadedImage(newProfileImagePath) : undefined,
    });
  }
};
