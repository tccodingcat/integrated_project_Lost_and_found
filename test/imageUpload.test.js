import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  ALLOWED_IMAGE_MIME_TYPES,
  detectImageDetails,
  isAllowedImageMimeType,
  persistImageUpload,
} from "../utils/imageUpload.js";

const pngBuffer = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7ZkWQAAAAASUVORK5CYII=",
  "base64",
);
const jpegBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06]);
const gifBuffer = Buffer.from("GIF89a123456", "ascii");
const webpBuffer = Buffer.from("RIFF1234WEBP", "ascii");

test("detectImageDetails identifies PNG content from magic bytes", () => {
  assert.deepEqual(detectImageDetails(pngBuffer), {
    extension: ".png",
    mimeType: "image/png",
  });
});

test("detectImageDetails identifies JPEG, GIF, and WebP content from magic bytes", () => {
  assert.deepEqual(detectImageDetails(jpegBuffer), {
    extension: ".jpg",
    mimeType: "image/jpeg",
  });

  assert.deepEqual(detectImageDetails(gifBuffer), {
    extension: ".gif",
    mimeType: "image/gif",
  });

  assert.deepEqual(detectImageDetails(webpBuffer), {
    extension: ".webp",
    mimeType: "image/webp",
  });
});

test("isAllowedImageMimeType only accepts the explicit upload allowlist", () => {
  for (const mimeType of ALLOWED_IMAGE_MIME_TYPES) {
    assert.equal(isAllowedImageMimeType(mimeType), true);
  }

  assert.equal(isAllowedImageMimeType("image/svg+xml"), false);
  assert.equal(isAllowedImageMimeType("text/plain"), false);
});

test("persistImageUpload rejects non-image content even when mime type claims image/png", async () => {
  const uploadDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "image-upload-test-"));

  await assert.rejects(
    persistImageUpload(
      {
        buffer: Buffer.from("not really an image"),
        mimetype: "image/png",
        originalname: "fake.png",
      },
      {
        prefix: "profile",
        uploadDir,
      },
    ),
    {
      message: "Only PNG, JPEG, GIF, or WebP images are allowed",
    },
  );

  const files = await fs.promises.readdir(uploadDir);
  assert.equal(files.length, 0);
});

test("persistImageUpload stores image bytes using the detected extension instead of the client filename", async () => {
  const uploadDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "image-upload-test-"));

  const relativePath = await persistImageUpload(
    {
      buffer: pngBuffer,
      mimetype: "image/png",
      originalname: "avatar.txt",
    },
    {
      prefix: "profile",
      identifier: "tester",
      uploadDir,
    },
  );

  assert.match(relativePath, /^\/uploads\/profile-tester-\d+\.png$/);

  const storedFile = path.join(uploadDir, path.basename(relativePath));
  assert.deepEqual(await fs.promises.readFile(storedFile), pngBuffer);
});
