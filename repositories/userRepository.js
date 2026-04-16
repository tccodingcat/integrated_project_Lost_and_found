import User from "../models/User.js";

const withPasswordSelected = (query) =>
  typeof query?.select === "function" ? query.select("+password") : query;

export const findUserById = (userId) => User.findById(userId);

export const findUserByIdWithPassword = (userId) =>
  withPasswordSelected(User.findById(userId));

export const findUserByLoginId = (loginId) => User.findOne({ login_id: loginId });

export const findUserByLoginIdWithPassword = (loginId) =>
  withPasswordSelected(User.findOne({ login_id: loginId }));

export const findUserByLoginIdOrEmail = (loginId, email) =>
  User.findOne({ $or: [{ login_id: loginId }, { email }] });

export const findUserByEmailExcludingId = (email, excludedUserId) =>
  User.findOne({ email, _id: { $ne: excludedUserId } });

export const createUser = async (payload) => {
  const user = new User(payload);
  await user.save();
  return user;
};

export const saveUser = (user) => user.save();
