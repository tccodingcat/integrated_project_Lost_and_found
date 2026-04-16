import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import User from "../models/User.js";
import Notice from "../models/Notice.js";
import { registerUser } from "../controllers/authController.js";
import { updateProfileImage } from "../controllers/profileController.js";
import { createNotice } from "../controllers/noticeController.js";
import { getInvalidImageMessage } from "../utils/imageUpload.js";
import { LIMITS } from "../utils/validation.js";

const uploadDir = path.join(process.cwd(), "public", "uploads");
const pngBuffer = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7ZkWQAAAAASUVORK5CYII=",
  "base64",
);

const readUploadSet = async () => {
  await fs.promises.mkdir(uploadDir, { recursive: true });
  return new Set(await fs.promises.readdir(uploadDir));
};

const cleanupNewUploads = async (beforeFiles) => {
  const afterFiles = await readUploadSet();

  await Promise.all(
    [...afterFiles]
      .filter((file) => !beforeFiles.has(file))
      .map((file) => fs.promises.rm(path.join(uploadDir, file), { force: true })),
  );
};

const createReqRes = ({ body = {}, file = null, user = null } = {}) => {
  const flashes = [];
  const res = {
    redirectPath: null,
    redirect(target) {
      this.redirectPath = target;
      return target;
    },
  };

  const req = {
    body,
    file,
    user,
    flash(type, message) {
      flashes.push({ type, message });
    },
  };

  return { req, res, flashes };
};

const getFlashMessages = (flashes, type) =>
  flashes.filter((entry) => entry.type === type).map((entry) => entry.message);

test("registerUser removes uploaded avatar when saving the user fails", { concurrency: false }, async (t) => {
  const beforeFiles = await readUploadSet();
  t.after(async () => {
    await cleanupNewUploads(beforeFiles);
  });

  const originalFindOne = User.findOne;
  const originalSave = User.prototype.save;

  User.findOne = async () => null;
  User.prototype.save = async () => {
    throw new Error("save failed");
  };

  t.after(() => {
    User.findOne = originalFindOne;
    User.prototype.save = originalSave;
  });

  const { req, res, flashes } = createReqRes({
    body: {
      login_id: "avatar-fail-user",
      nickname: "Avatar Fail",
      email: "avatar-fail@example.com",
      password: "Password123!",
    },
    file: {
      buffer: pngBuffer,
      mimetype: "image/png",
      originalname: "avatar.png",
    },
  });

  await registerUser(req, res);

  assert.equal(res.redirectPath, "/register");
  assert.deepEqual(getFlashMessages(flashes, "error"), ["Error registering user"]);
  assert.deepEqual([...await readUploadSet()].sort(), [...beforeFiles].sort());
});

test("registerUser normalizes login id and email before persistence", async (t) => {
  const originalFindOne = User.findOne;
  const originalSave = User.prototype.save;
  let savedUser = null;

  User.findOne = async () => null;
  User.prototype.save = async function () {
    savedUser = {
      login_id: this.login_id,
      nickname: this.nickname,
      email: this.email,
    };
  };

  t.after(() => {
    User.findOne = originalFindOne;
    User.prototype.save = originalSave;
  });

  const { req, res, flashes } = createReqRes({
    body: {
      login_id: "  Mixed_User  ",
      nickname: "  Mixed Nick  ",
      email: "  PERSON@Example.COM  ",
      password: "Password123!",
    },
  });

  await registerUser(req, res);

  assert.equal(res.redirectPath, "/login");
  assert.deepEqual(savedUser, {
    login_id: "mixed_user",
    nickname: "Mixed Nick",
    email: "person@example.com",
  });
  assert.deepEqual(getFlashMessages(flashes, "success"), ["Registration successful! Please log in."]);
});

test("updateProfileImage keeps the old profile image when uploaded bytes are invalid", { concurrency: false }, async (t) => {
  const beforeFiles = await readUploadSet();
  t.after(async () => {
    await cleanupNewUploads(beforeFiles);
  });

  let saveCalls = 0;
  const fakeUser = {
    _id: "profile-user",
    profile_image: "/uploads/existing-profile.png",
    async save() {
      saveCalls += 1;
    },
  };

  const originalFindById = User.findById;
  User.findById = async () => fakeUser;

  t.after(() => {
    User.findById = originalFindById;
  });

  const { req, res, flashes } = createReqRes({
    file: {
      buffer: Buffer.from("not an image"),
      mimetype: "image/png",
      originalname: "fake.png",
    },
    user: { _id: "profile-user" },
  });

  await updateProfileImage(req, res);

  assert.equal(saveCalls, 0);
  assert.equal(fakeUser.profile_image, "/uploads/existing-profile.png");
  assert.equal(res.redirectPath, "/profile");
  assert.deepEqual(getFlashMessages(flashes, "error"), [getInvalidImageMessage()]);
  assert.deepEqual([...await readUploadSet()].sort(), [...beforeFiles].sort());
});

test("updateProfileImage deletes the previous avatar only after a successful save", { concurrency: false }, async (t) => {
  const beforeFiles = await readUploadSet();
  const oldFilename = "old-profile-avatar-test.png";
  const oldPath = path.join(uploadDir, oldFilename);
  await fs.promises.writeFile(oldPath, "old avatar");

  t.after(async () => {
    await fs.promises.rm(oldPath, { force: true });
    await cleanupNewUploads(beforeFiles);
  });

  let saveCalls = 0;
  const fakeUser = {
    _id: "profile-user",
    profile_image: `/uploads/${oldFilename}`,
    async save() {
      saveCalls += 1;
    },
  };

  const originalFindById = User.findById;
  User.findById = async () => fakeUser;

  t.after(() => {
    User.findById = originalFindById;
  });

  const { req, res, flashes } = createReqRes({
    file: {
      buffer: pngBuffer,
      mimetype: "image/png",
      originalname: "avatar.txt",
    },
    user: { _id: "profile-user" },
  });

  await updateProfileImage(req, res);

  assert.equal(saveCalls, 1);
  assert.match(fakeUser.profile_image, /^\/uploads\/profile-profile-user-\d+\.png$/);
  assert.equal(await fs.promises.access(oldPath).then(() => true, () => false), false);

  const newPath = path.join(uploadDir, path.basename(fakeUser.profile_image));
  assert.equal(await fs.promises.access(newPath).then(() => true, () => false), true);
  assert.equal(res.redirectPath, "/profile");
  assert.deepEqual(getFlashMessages(flashes, "success"), ["Profile picture updated successfully"]);
});

test("createNotice rejects spoofed notice uploads before touching the database", { concurrency: false }, async (t) => {
  const beforeFiles = await readUploadSet();
  t.after(async () => {
    await cleanupNewUploads(beforeFiles);
  });

  const originalCreate = Notice.create;
  let createCalls = 0;
  Notice.create = async () => {
    createCalls += 1;
  };

  t.after(() => {
    Notice.create = originalCreate;
  });

  const { req, res, flashes } = createReqRes({
    body: {
      type: "lost",
      date: "2026-04-17",
      venue: "Library",
      contact: "alex@example.com",
      description: "Bag",
    },
    file: {
      buffer: Buffer.from("not an image"),
      mimetype: "image/png",
      originalname: "fake.png",
    },
    user: { _id: "notice-user" },
  });

  await createNotice(req, res);

  assert.equal(createCalls, 0);
  assert.equal(res.redirectPath, "/notices/new");
  assert.deepEqual(getFlashMessages(flashes, "error"), [getInvalidImageMessage()]);
  assert.deepEqual([...await readUploadSet()].sort(), [...beforeFiles].sort());
});

test("createNotice stores a validated relative image path on success", { concurrency: false }, async (t) => {
  const beforeFiles = await readUploadSet();
  t.after(async () => {
    await cleanupNewUploads(beforeFiles);
  });

  const originalCreate = Notice.create;
  let createPayload = null;
  Notice.create = async (payload) => {
    createPayload = payload;
    return payload;
  };

  t.after(() => {
    Notice.create = originalCreate;
  });

  const { req, res, flashes } = createReqRes({
    body: {
      type: "found",
      date: "2026-04-17",
      venue: "Cafeteria",
      contact: "alex@example.com",
      description: "Wallet",
    },
    file: {
      buffer: pngBuffer,
      mimetype: "image/png",
      originalname: "notice.txt",
    },
    user: { _id: "notice-user" },
  });

  await createNotice(req, res);

  assert.match(createPayload.image, /^\/uploads\/notice-notice-user-\d+\.png$/);
  const savedFile = path.join(uploadDir, path.basename(createPayload.image));
  assert.equal(await fs.promises.access(savedFile).then(() => true, () => false), true);
  assert.equal(res.redirectPath, "/notices");
  assert.deepEqual(flashes, []);
});

test("createNotice rejects oversized descriptions before touching the database", { concurrency: false }, async (t) => {
  const originalCreate = Notice.create;
  let createCalls = 0;
  Notice.create = async () => {
    createCalls += 1;
  };

  t.after(() => {
    Notice.create = originalCreate;
  });

  const { req, res, flashes } = createReqRes({
    body: {
      type: "found",
      date: "2026-04-17",
      venue: "Cafeteria",
      contact: "alex@example.com",
      description: "x".repeat(LIMITS.descriptionMax + 1),
    },
    user: { _id: "notice-user" },
  });

  await createNotice(req, res);

  assert.equal(createCalls, 0);
  assert.equal(res.redirectPath, "/notices/new");
  assert.deepEqual(getFlashMessages(flashes, "error"), [
    `Description must be ${LIMITS.descriptionMax} characters or fewer`,
  ]);
});

test("createNotice removes a persisted notice image when notice creation fails", { concurrency: false }, async (t) => {
  const beforeFiles = await readUploadSet();
  t.after(async () => {
    await cleanupNewUploads(beforeFiles);
  });

  const originalCreate = Notice.create;
  Notice.create = async () => {
    throw new Error("db failed");
  };

  t.after(() => {
    Notice.create = originalCreate;
  });

  const { req, res, flashes } = createReqRes({
    body: {
      type: "found",
      date: "2026-04-17",
      venue: "Gym",
      contact: "alex@example.com",
      description: "Bottle",
    },
    file: {
      buffer: pngBuffer,
      mimetype: "image/png",
      originalname: "notice.png",
    },
    user: { _id: "notice-user" },
  });

  await createNotice(req, res);

  assert.equal(res.redirectPath, "/notices/new");
  assert.deepEqual(getFlashMessages(flashes, "error"), ["Error creating notice"]);
  assert.deepEqual([...await readUploadSet()].sort(), [...beforeFiles].sort());
});
