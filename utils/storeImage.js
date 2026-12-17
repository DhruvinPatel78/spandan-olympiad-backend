const fs = require("fs");
const path = require("path");
const {
  r2,
  BUCKET,
  isR2Configured,
  resolveFileUrl,
} = require("./r2");
const { convertToModernFormat } = require("./compressYuvaPhoto");

const LOCAL_UPLOAD_DIR = path.join(__dirname, "..", "uploads");

const isImageMime = (mime) => String(mime || "").startsWith("image/");

const ensureLocalDir = (folder) => {
  const dir = path.join(LOCAL_UPLOAD_DIR, folder);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const sanitizeFilename = (name, originalname) => {
  const ext = (path.extname(originalname || "") || ".jpg").toLowerCase();
  const source =
    name || path.basename(originalname || "photo", path.extname(originalname || ""));
  const base =
    String(source)
      .replace(path.extname(String(source)), "")
      .replace(/\s+/g, "_")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 180) || "spandan_photo";
  return `${base}${ext}`;
};

/**
 * Compress an uploaded image and store it in R2, or on disk when R2 is not configured.
 * `exactName` keeps the requested filename; otherwise a timestamp is appended.
 */
const storeUploadedImage = async ({
  filePath,
  originalname,
  mimetype,
  folder,
  filename,
  exactName = false,
  compress = true,
}) => {
  let storedName = sanitizeFilename(filename, originalname);
  let body = await fs.promises.readFile(filePath);
  let contentType = mimetype || "application/octet-stream";

  // Temporary: player photos skip compression so the original quality is stored.
  if (compress && isImageMime(mimetype)) {
    try {
      const optimized = await convertToModernFormat(body, mimetype);
      body = optimized.body;
      contentType = optimized.contentType;
      if (typeof optimized.filename === "function") {
        storedName = optimized.filename(storedName);
      }
    } catch (compressError) {
      console.error("spandan-photo-compress-failed", compressError.message);
    }
  }

  const ext = path.extname(storedName) || (isImageMime(contentType) ? ".webp" : "");
  const base = path.basename(storedName, ext).replace(/_+$/g, "") || "spandan_file";
  storedName = exactName ? `${base}${ext}` : `${base}_${Date.now()}${ext}`;
  const key = `${folder}/${storedName}`;

  if (isR2Configured()) {
    await r2
      .upload({
        Bucket: BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
      })
      .promise();
    return {
      url: resolveFileUrl(key),
      name: storedName,
      awsId: key,
    };
  }

  const dir = ensureLocalDir(folder);
  await fs.promises.writeFile(path.join(dir, storedName), body);
  const publicBase = String(
    `http://localhost:${process.env.PORT || 8090}`,
  ).replace(/\/?$/, "");
  return {
    url: `${publicBase}/uploads/${key}`,
    name: storedName,
    awsId: key,
  };
};

const deleteStoredImage = async (awsId) => {
  const key = String(awsId || "").trim().replace(/^\//, "");
  if (!key) return;
  if (isR2Configured()) {
    await r2.deleteObject({ Bucket: BUCKET, Key: key }).promise();
    return;
  }
  const localPath = path.join(LOCAL_UPLOAD_DIR, key);
  if (fs.existsSync(localPath)) await fs.promises.unlink(localPath);
};

module.exports = {
  LOCAL_UPLOAD_DIR,
  sanitizeFilename,
  storeUploadedImage,
  deleteStoredImage,
};
