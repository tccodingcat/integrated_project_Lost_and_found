import fs from "node:fs";
import path from "node:path";

export const MAX_IMAGE_FILE_SIZE = 2 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

const DEFAULT_UPLOAD_DIR = path.join(process.cwd(), "public", "uploads");
const INVALID_IMAGE_MESSAGE = "Only PNG, JPEG, GIF, or WebP images are allowed";

export const getInvalidImageMessage = () => INVALID_IMAGE_MESSAGE;
export const isAllowedImageMimeType = (mimeType) => ALLOWED_IMAGE_MIME_TYPES.has(String(mimeType || ""));

export const detectImageDetails = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { extension: ".png", mimeType: "image/png" };
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: ".jpg", mimeType: "image/jpeg" };
  }

  const gifHeader = buffer.subarray(0, 6).toString("ascii");
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") {
    return { extension: ".gif", mimeType: "image/gif" };
  }

  const riffHeader = buffer.subarray(0, 4).toString("ascii");
  const webpHeader = buffer.subarray(8, 12).toString("ascii");
  if (riffHeader === "RIFF" && webpHeader === "WEBP") {
    return { extension: ".webp", mimeType: "image/webp" };
  }

  return null;
};

const sanitizeNameSegment = (value) =>
  String(value ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

const ensureUploadDir = async (uploadDir) => {
  await fs.promises.mkdir(uploadDir, { recursive: true });
};

export const persistImageUpload = async (
  file,
  { prefix = "upload", identifier, uploadDir = DEFAULT_UPLOAD_DIR } = {},
) => {
  const imageDetails = detectImageDetails(file?.buffer);

  if (!imageDetails) {
    throw new Error(INVALID_IMAGE_MESSAGE);
  }

  await ensureUploadDir(uploadDir);

  const safePrefix = sanitizeNameSegment(prefix) || "upload";
  const safeIdentifier = sanitizeNameSegment(identifier);
  const filenameParts = [safePrefix];

  if (safeIdentifier) {
    filenameParts.push(safeIdentifier);
  }

  filenameParts.push(String(Date.now()));

  const filename = `${filenameParts.join("-")}${imageDetails.extension}`;
  const destination = path.join(uploadDir, filename);

  await fs.promises.writeFile(destination, file.buffer);

  return `/uploads/${filename}`;
};

export const deleteUploadedImage = async (
  relativePath,
  { uploadDir = DEFAULT_UPLOAD_DIR } = {},
) => {
  if (!relativePath) {
    return;
  }

  const filename = path.basename(relativePath);

  if (!filename || filename === "." || filename === path.sep) {
    return;
  }

  await fs.promises.rm(path.join(uploadDir, filename), { force: true });
};
