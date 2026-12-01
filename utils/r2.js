const AWS = require("aws-sdk");

const ACCOUNT_ID = String(process.env.R2_ACCOUNT_ID || "").trim();
const BUCKET = String(process.env.R2_BUCKET || "spandan-olympiad").trim();

const normalizeEndpoint = (value) => {
  let endpoint = String(value || "")
    .trim()
    .replace(/\/+$/, "");
  if (!endpoint && ACCOUNT_ID) {
    endpoint = `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`;
  }
  // Endpoint must be the account API host only — never include the bucket path.
  if (BUCKET && endpoint.endsWith(`/${BUCKET}`)) {
    endpoint = endpoint.slice(0, -(BUCKET.length + 1));
  }
  return endpoint;
};

const ENDPOINT = normalizeEndpoint(process.env.R2_ENDPOINT);

const PUBLIC_BASE_URL = String(
  process.env.R2_PUBLIC_URL || process.env.R2_BASE_URL || "",
)
  .trim()
  .replace(/\/?$/, "/");

const SIGNED_URL_TTL_SECONDS = Math.max(
  60,
  Number(process.env.R2_SIGNED_URL_TTL || 3600) || 3600,
);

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
      ENDPOINT,
  );

const publicUrlForKey = (key) => {
  if (!PUBLIC_BASE_URL || PUBLIC_BASE_URL === "/") return "";
  return `${PUBLIC_BASE_URL}${String(key || "").replace(/^\//, "")}`;
};

const signedUrlForKey = (key, expiresIn = SIGNED_URL_TTL_SECONDS) => {
  if (!key || !isR2Configured()) return "";
  return r2.getSignedUrl("getObject", {
    Bucket: BUCKET,
    Key: String(key).replace(/^\//, ""),
    Expires: expiresIn,
  });
};

const resolveFileUrl = (key) => {
  const normalizedKey = String(key || "").replace(/^\//, "");
  if (!normalizedKey) return "";
  if (isR2Configured()) {
    return signedUrlForKey(normalizedKey);
  }
  return publicUrlForKey(normalizedKey);
};

module.exports = {
  r2,
  BUCKET,
  ENDPOINT,
  PUBLIC_BASE_URL,
  SIGNED_URL_TTL_SECONDS,
  isR2Configured,
  publicUrlForKey,
  signedUrlForKey,
  resolveFileUrl,
};
