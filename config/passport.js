import LocalStrategy from "passport-local";
import {
  findUserById,
  findUserByLoginIdWithPassword,
} from "../repositories/userRepository.js";
import { INVALID_LOGIN_MESSAGE } from "../utils/authMessages.js";
import { normalizeLoginId } from "../utils/validation.js";

export default function initializePassport(passport) {
  passport.use(
    new LocalStrategy(
      { usernameField: "login_id" },
      async (login_id, password, done) => {
        try {
          const user = await findUserByLoginIdWithPassword(normalizeLoginId(login_id));
          if (!user) {
            return done(null, false, { message: INVALID_LOGIN_MESSAGE });
          }

          const isPasswordValid = await user.matchPassword(password);
          if (!isPasswordValid) {
            return done(null, false, { message: INVALID_LOGIN_MESSAGE });
          }

          return done(null, user);
        } catch (err) {
          return done(err);
        }
      }
    )
  );

  passport.serializeUser((user, done) => {
    done(null, user.id);
  });

  passport.deserializeUser(async (id, done) => {
    try {
      const user = await findUserById(id);
      done(null, user);
    } catch (err) {
      done(err);
    }
  });
}
