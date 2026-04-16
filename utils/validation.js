const LOGIN_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LIMITS = {
  loginIdMin: 3,
  loginIdMax: 32,
  nicknameMin: 3,
  nicknameMax: 40,
  emailMax: 254,
  venueMax: 120,
  contactMax: 120,
  descriptionMax: 1000,
  replyMax: 500,
};

export const normalizeTrimmedText = (value) => String(value ?? "").trim();
export const normalizeEmail = (value) => normalizeTrimmedText(value).toLowerCase();
export const normalizeLoginId = (value) => normalizeTrimmedText(value).toLowerCase();

const hasLengthBetween = (value, min, max) => value.length >= min && value.length <= max;

export const validateLoginId = (value) => {
  const normalized = normalizeLoginId(value);

  if (!hasLengthBetween(normalized, LIMITS.loginIdMin, LIMITS.loginIdMax)) {
    return {
      valid: false,
      value: normalized,
      message: `Login ID must be ${LIMITS.loginIdMin}-${LIMITS.loginIdMax} characters`,
    };
  }

  if (!LOGIN_ID_PATTERN.test(normalized)) {
    return {
      valid: false,
      value: normalized,
      message: "Login ID may only contain letters, numbers, underscores, and hyphens",
    };
  }

  return { valid: true, value: normalized };
};

export const validateNickname = (value) => {
  const normalized = normalizeTrimmedText(value);

  if (!hasLengthBetween(normalized, LIMITS.nicknameMin, LIMITS.nicknameMax)) {
    return {
      valid: false,
      value: normalized,
      message: `Nickname must be ${LIMITS.nicknameMin}-${LIMITS.nicknameMax} characters`,
    };
  }

  return { valid: true, value: normalized };
};

export const validateEmail = (value) => {
  const normalized = normalizeEmail(value);

  if (!normalized || normalized.length > LIMITS.emailMax || !EMAIL_PATTERN.test(normalized)) {
    return {
      valid: false,
      value: normalized,
      message: "Please enter a valid email",
    };
  }

  return { valid: true, value: normalized };
};

export const validateBoundedText = (value, { fieldLabel, max, required = true }) => {
  const normalized = normalizeTrimmedText(value);

  if (!normalized) {
    return {
      valid: !required,
      value: normalized,
      message: required ? `${fieldLabel} is required` : "",
    };
  }

  if (normalized.length > max) {
    return {
      valid: false,
      value: normalized,
      message: `${fieldLabel} must be ${max} characters or fewer`,
    };
  }

  return { valid: true, value: normalized };
};

export const validateNoticeType = (value) => {
  const normalized = normalizeTrimmedText(value).toLowerCase();

  if (normalized !== "lost" && normalized !== "found") {
    return {
      valid: false,
      value: normalized,
      message: "Notice type must be either lost or found",
    };
  }

  return { valid: true, value: normalized };
};

export const validateNoticeDate = (value) => {
  const normalized = normalizeTrimmedText(value);
  const parsed = new Date(normalized);

  if (!normalized || Number.isNaN(parsed.getTime())) {
    return {
      valid: false,
      value: normalized,
      message: "Please enter a valid notice date",
    };
  }

  return { valid: true, value: parsed };
};
