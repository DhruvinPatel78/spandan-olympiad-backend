const AWS = require("aws-sdk");

const ACCOUNT_ID = String(process.env.R2_ACCOUNT_ID || "").trim();
const BUCKET = String(process.env.R2_BUCKET || "spandan-olympiad").trim();

const ENDPOINT =
  String(process.env.R2_ENDPOINT || "").trim() ||
  (ACCOUNT_ID ? `https://${ACCOUNT_ID}.r2.cloudflarestorage.com` : "");

const PUBLIC_BASE_URL = String(
  process.env.R2_PUBLIC_URL || process.env.R2_BASE_URL || "",
).replace(/\/?$/, "/");

const r2 = new AWS.S3({
  endpoint: ENDPOINT || undefined,
  accessKeyId: process.env.R2_ACCESS_KEY_ID || process.env.ACCESS_KEY_ID,
  secretAccessKey:
    process.env.R2_SECRET_ACCESS_KEY || process.env.SECRET_ACCESS_KEY,
  signatureVersion: "v4",
  region: process.env.R2_REGION || "auto",
  s3ForcePathStyle: true,
});

const isR2Configured = () =>
  Boolean(
    (process.env.R2_ACCESS_KEY_ID || process.env.ACCESS_KEY_ID) &&
      (process.env.R2_SECRET_ACCESS_KEY || process.env.SECRET_ACCESS_KEY) &&
      BUCKET &&
      ENDPOINT &&
      PUBLIC_BASE_URL,
  );

const publicUrlForKey = (key) => `${PUBLIC_BASE_URL}${String(key || "").replace(/^\//, "")}`;

module.exports = {
  r2,
  BUCKET,
  ENDPOINT,
  PUBLIC_BASE_URL,
  isR2Configured,
  publicUrlForKey,
};
