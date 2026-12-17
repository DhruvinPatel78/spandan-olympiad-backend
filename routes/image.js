const express = require("express");
const router = express.Router();
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const {
  r2,
  BUCKET,
  isR2Configured,
} = require("../utils/r2");
const { verifyToken, errorCheck } = require("../utils/auth");
const {
  LOCAL_UPLOAD_DIR,
  storeUploadedImage,
  storePlayerPhotos,
  storeTeamPhotos,
  PLAYER_HD_FOLDER,
  TEAM_HD_FOLDER,
} = require("../utils/storeImage");

const storage = multer.diskStorage({});
const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
});

router.use(verifyToken());

const isStaff = (role) => {
  const r = String(role || "").toLowerCase();
  return r === "admin" || r === "manager";
};

const ALLOWED_FOLDERS = [
  "player_images",
  "player_aadhaar",
  "team_images",
  // legacy folders (existing objects / older clients)
  "spandan_images",
  "spandan_docs",
  "aadhar_docs",
];

const isValidObjectKey = (awsId) =>
  Boolean(
    awsId &&
      !awsId.includes("..") &&
      (ALLOWED_FOLDERS.some((folder) => awsId.startsWith(`${folder}/`)) ||
        awsId.startsWith(`${PLAYER_HD_FOLDER}/`) ||
        awsId.startsWith(`${TEAM_HD_FOLDER}/`)),
  );

const removeTempFile = (filePath) => {
  if (!filePath) return;
  fs.unlink(filePath, () => {});
};

router.post(
  "/upload",
  (req, res, next) => {
    upload.single("image")(req, res, (err) => {
      if (!err) return next();
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ message: "File must be 20 MB or smaller." });
      }
      return res.status(400).json({ message: "Could not upload file." });
    });
  },
  async (req, res) => {
    if (errorCheck(req, res)) {
      removeTempFile(req?.file?.path);
      return;
    }
    if (!isStaff(req.user?.role)) {
      removeTempFile(req?.file?.path);
      return res.status(403).json({ message: "Admin or manager access required." });
    }

    const file = req?.file;
    if (!file?.path) {
      return res.status(400).json({ message: "Please choose a file." });
    }

    try {
      const requestedFolder = String(req.body?.folder || "").trim();
      const folder = ALLOWED_FOLDERS.includes(requestedFolder)
        ? requestedFolder
        : "player_images";
      const hasCustomName = Boolean(String(req.body?.filename || "").trim());
      // Player uploads pass an exact logical name; keep it stable so replace/delete is predictable.
      if (folder === "player_images") {
        const stored = await storePlayerPhotos({
          filePath: file.path,
          originalname: file.originalname,
          mimetype: file.mimetype,
          filename: req.body?.filename,
          exactName: hasCustomName,
        });
        return res.status(200).json({
          data: { ...stored.photo, photoHd: stored.photoHd },
          message: "image-upload-successfully",
        });
      }

      if (folder === "team_images") {
        const stored = await storeTeamPhotos({
          filePath: file.path,
          originalname: file.originalname,
          mimetype: file.mimetype,
          filename: req.body?.filename,
          exactName: hasCustomName,
        });
        return res.status(200).json({
          data: { ...stored.photo, photoHd: stored.photoHd },
          message: "image-upload-successfully",
        });
      }

      const data = await storeUploadedImage({
        filePath: file.path,
        originalname: file.originalname,
        mimetype: file.mimetype,
        folder,
        filename: req.body?.filename,
        exactName: hasCustomName,
      });

      return res.status(200).json({
        data,
        message: "image-upload-successfully",
      });
    } catch (error) {
      console.error("image-upload-failed", error.code || error.name, error.message);
      return res.status(500).json({ message: "Could not upload file." });
    } finally {
      removeTempFile(file.path);
    }
  },
);

const MIME_BY_EXT = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
};

// Streams a stored file through the API so the browser can download it. The
// storage link is on another origin, so the page cannot read it directly
// (CORS) and the browser ignores the `download` attribute on such links.
router.get("/fetch", async (req, res) => {
  if (errorCheck(req, res)) return;

  const awsId = String(req.query?.awsId || "")
    .trim()
    .replace(/^\//, "");
  if (!isValidObjectKey(awsId)) {
    return res.status(400).json({ message: "Invalid file." });
  }

  try {
    let body;
    let contentType;

    if (isR2Configured()) {
      const object = await r2.getObject({ Bucket: BUCKET, Key: awsId }).promise();
      body = object.Body;
      contentType = object.ContentType;
    } else {
      const localPath = path.resolve(LOCAL_UPLOAD_DIR, awsId);
      if (!localPath.startsWith(`${LOCAL_UPLOAD_DIR}${path.sep}`)) {
        return res.status(400).json({ message: "Invalid file." });
      }
      body = await fs.promises.readFile(localPath);
    }

    const ext = path.extname(awsId).toLowerCase();
    res.set({
      "Content-Type":
        contentType || MIME_BY_EXT[ext] || "application/octet-stream",
      "Cache-Control": "private, max-age=300",
    });
    return res.status(200).send(body);
  } catch (error) {
    if (error.code === "NoSuchKey" || error.code === "ENOENT") {
      return res.status(404).json({ message: "File not found." });
    }
    console.error("image-fetch-failed", error.code || error.name, error.message);
    return res.status(500).json({ message: "Could not load file." });
  }
});

router.delete("/delete", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user?.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }

  const awsId = String(req.body?.awsId || req.query?.awsId || "")
    .trim()
    .replace(/^\//, "");
  if (!isValidObjectKey(awsId)) {
    return res.status(400).json({ message: "Invalid file." });
  }

  try {
    if (isR2Configured()) {
      await r2
        .deleteObject({
          Bucket: BUCKET,
          Key: awsId,
        })
        .promise();
    } else {
      const localPath = path.join(LOCAL_UPLOAD_DIR, awsId);
      if (fs.existsSync(localPath)) {
        await fs.promises.unlink(localPath);
      }
    }
    return res.status(200).json({ message: "File deleted." });
  } catch (error) {
    console.error("image-delete-failed", error.code || error.name, error.message);
    return res.status(500).json({ message: "Could not delete file." });
  }
});

module.exports = router;
