const crypto = require("crypto");

const OTP_LENGTH = 6;
const OTP_TTL_MS = 10 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;

const secret = () =>
  process.env.OTP_SECRET || process.env.JWT_SECRET || "spandan-otp-secret";

const hashValue = (value) =>
  crypto.createHmac("sha256", secret()).update(String(value)).digest("hex");

const safeEqual = (a, b) => {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const generateOtp = () =>
  String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, "0");

const generateResetToken = () => crypto.randomBytes(32).toString("hex");

// "9876543210" -> "98XXXXX210": first 2 and last 3 digits stay visible.
const maskMobile = (mobile) => {
  const digits = String(mobile || "")
    .replace(/\D/g, "")
    .slice(-10);
  if (digits.length < 6) return "";
  return `${digits.slice(0, 2)}${"X".repeat(digits.length - 5)}${digits.slice(-3)}`;
};

const TEXTBEE_URL = "https://api.textbee.dev/api/v1/gateway/send-sms";
const SMS_TIMEOUT_MS = 10 * 1000;

// TextBee needs E.164 numbers. Stored mobiles are usually 10 digits, so the
// default country code is added unless the number already has one.
const toE164 = (mobile) => {
  const raw = String(mobile || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+") && digits.length >= 11) return `+${digits}`;
  if (digits.length < 10) return "";
  const countryCode = String(process.env.SMS_DEFAULT_COUNTRY_CODE || "+91")
    .replace(/\D/g, "");
  return `+${countryCode}${digits.slice(-10)}`;
};

/**
 * Sends the OTP to the user's saved mobile number through TextBee.
 * Needs TEXTBEE_API_KEY and TEXTBEE_DEVICE_ID in the environment.
 *
 * Without an API key it only logs the code, and only outside production so a
 * live server never writes OTPs to its logs. Throws if the SMS cannot be sent.
 * Returns "sms" or "console" so callers know how it was delivered.
 */
const deliverOtp = async (user, otp) => {
  const apiKey = process.env.TEXTBEE_API_KEY;
  const deviceId = process.env.TEXTBEE_DEVICE_ID;

  if (!apiKey || !deviceId) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SMS is not configured (TEXTBEE_API_KEY / TEXTBEE_DEVICE_ID).");
    }
    console.log(
      `[otp] SMS not configured. OTP for ${user.userName || user.mobile}: ${otp} (valid ${OTP_TTL_MS / 60000} min)`,
    );
    return "console";
  }

  const recipient = toE164(user.mobile);
  if (!recipient) {
    throw new Error("User has no valid mobile number to send the OTP to.");
  }

  const res = await fetch(TEXTBEE_URL, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      deviceId,
      recipients: [recipient],
      message: `Your Kushal Neo Yuva Khel Mahotsav 2027 OTP is ${otp}. Valid for ${OTP_TTL_MS / 60000} minutes. Do not share it with anyone.`,
    }),
    signal: AbortSignal.timeout(SMS_TIMEOUT_MS),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`TextBee send failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return "sms";
};

module.exports = {
  OTP_LENGTH,
  OTP_TTL_MS,
  RESET_TOKEN_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_VERIFY_ATTEMPTS,
  hashValue,
  safeEqual,
  generateOtp,
  generateResetToken,
  maskMobile,
  deliverOtp,
};
