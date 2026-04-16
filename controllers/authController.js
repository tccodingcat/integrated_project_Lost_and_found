import passport from "passport";
import { validatePassword } from "../utils/passwordPolicy.js";
import {
  deleteUploadedImage,
  getInvalidImageMessage,
  persistImageUpload,
} from "../utils/imageUpload.js";
import { createUser, findUserByLoginIdOrEmail } from "../repositories/userRepository.js";
import { getSessionCookieName } from "../config/session.js";
import { INVALID_LOGIN_MESSAGE } from "../utils/authMessages.js";
import { respondWithLoggedFailure } from "../utils/errorHandling.js";
import { validateEmail, validateLoginId, validateNickname } from "../utils/validation.js";

export const registerUser = async (req, res) => {
  let profileImagePath = null;

  try {
    const { password } = req.body;

    const loginIdValidation = validateLoginId(req.body?.login_id);
    const nicknameValidation = validateNickname(req.body?.nickname);
    const emailValidation = validateEmail(req.body?.email);

    if (!loginIdValidation.value || !nicknameValidation.value || !emailValidation.value || !password) {
      req.flash("error", "All fields are required");
      return res.redirect("/register");
    }

    if (!loginIdValidation.valid) {
      req.flash("error", loginIdValidation.message);
      return res.redirect("/register");
    }

    const passwordValidation = validatePassword(password);
    if (!passwordValidation.valid) {
      req.flash("error", passwordValidation.message);
      return res.redirect("/register");
    }

    if (!nicknameValidation.valid) {
      req.flash("error", nicknameValidation.message);
      return res.redirect("/register");
    }

    if (!emailValidation.valid) {
      req.flash("error", emailValidation.message);
      return res.redirect("/register");
    }

    const loginId = loginIdValidation.value;
    const nickname = nicknameValidation.value;
    const email = emailValidation.value;

    const existingUser = await findUserByLoginIdOrEmail(loginId, email);
    if (existingUser) {
      req.flash("error", "Login ID or email already exists");
      return res.redirect("/register");
    }

    if (req.file) {
      profileImagePath = await persistImageUpload(req.file, {
        prefix: "profile",
        identifier: loginId,
      });
    }

    await createUser({
      login_id: loginId,
      nickname,
      email,
      password,
      profile_image: profileImagePath,
    });
    req.flash("success", "Registration successful! Please log in.");
    res.redirect("/login");
  } catch (error) {
    const isInvalidImageError =
      error instanceof Error && error.message === getInvalidImageMessage();

    return respondWithLoggedFailure({
      req,
      res,
      error,
      event: "auth.register.failed",
      metadata: {
        loginId: req.body?.login_id,
        email: req.body?.email,
      },
      redirectTo: "/register",
      flashMessage: isInvalidImageError ? error.message : "Error registering user",
      cleanup: profileImagePath ? () => deleteUploadedImage(profileImagePath) : undefined,
    });
  }
};

export const logoutUser = (req, res, next) => {
  req.logout((logoutError) => {
    if (logoutError) {
      return next(logoutError);
    }

    req.session.destroy((sessionError) => {
      if (sessionError) {
        return next(sessionError);
      }

      res.clearCookie(getSessionCookieName());
      return res.redirect("/");
    });
  });
};

export const loginUser = (req, res, next) => {
  passport.authenticate("local", (authError, user, info) => {
    if (authError) {
      return next(authError);
    }

    if (!user) {
      req.flash("error", info?.message || INVALID_LOGIN_MESSAGE);
      return res.redirect("/login");
    }

    return req.session.regenerate((sessionError) => {
      if (sessionError) {
        return next(sessionError);
      }

      return req.logIn(user, (loginError) => {
        if (loginError) {
          return next(loginError);
        }

        req.flash("success", "Login successful");
        return res.redirect("/notices");
      });
    });
  })(req, res, next);
};
