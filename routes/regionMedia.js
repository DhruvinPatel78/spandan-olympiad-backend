const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const mongoose = require("mongoose");
const multer = require("multer");
const RegionMediaLink = require("../models/regionMediaLink");
const Team = require("../models/team");
const Player = require("../models/player");
const { verifyToken, errorCheck } = require("../utils/auth");
const { isAdmin } = require("../utils/roles");
const { resolveFileUrl } = require("../utils/r2");
const { storePlayerPhotos, deleteStoredImage } = require("../utils/storeImage");

const router = express.Router();

const REGION_CODES = new Set([
  "CENTRAL",
  "TAP",
  "CGR",
  "NCR",
  "DKR",
  "KCR",
  "MPR",
  "MMR",
  "KVR",
  "MUR",
  "SBR",
  "UBR",
  "ORR",
  "SVR",
  "SPR",
  "DBR",
  "VDR",
  "UGR",
  "FRR",
  "CSR",
  "DMG",
  "DGR",
  "UKR",
  "SUR",
  "KPR",
]);

const upload = multer({
  storage: multer.diskStorage({}),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const removeTempFile = (filePath) => {
  if (!filePath) return;
  fs.unlink(filePath, () => {});
};

const playerName = (player) =>
  [player?.firstName, player?.middleName, player?.lastName]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(" ") || "Player";

const photoPayload = (photo) => {
  const awsId = String(photo?.awsId || "").trim();
  const url = awsId ? resolveFileUrl(awsId) || String(photo?.url || "").trim() : String(photo?.url || "").trim();
  return url ? { url, name: String(photo?.name || "").trim() } : null;
};

const hasPhoto = (photo) => Boolean(photoPayload(photo));

// Same parts and order as the regular player photo upload.
const sanitizeNamePart = (value) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");

const playerPhotoFileName = (player) =>
  [
    sanitizeNamePart(player?.firstName),
    sanitizeNamePart(player?.middleName),
    sanitizeNamePart(player?.lastName),
    sanitizeNamePart(player?.region),
    sanitizeNamePart(player?.familyId),
    sanitizeNamePart(player?.yskNo),
  ]
    .filter(Boolean)
    .join("_")
    .toUpperCase();

const findLink = async (token) => {
  const value = String(token || "").trim();
  if (!/^[a-f0-9]{32,64}$/i.test(value)) return null;
  return RegionMediaLink.findOne({ token: value }).lean();
};

const uploadEnabled = (link) => link?.active !== false;

const UPLOAD_CLOSED_MESSAGE =
  "Photo upload is closed for this region. You can only view photos.";

const regionTeamFilter = (region) => ({
  active: { $ne: false },
  region: new RegExp(`^${String(region).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
});

const regionPhotoCounts = async () => {
  const counts = {};
  REGION_CODES.forEach((region) => {
    counts[region] = { uploaded: 0, total: 0 };
  });

  const teams = await Team.find({ active: { $ne: false } })
    .select("region players")
    .lean();
  const playerIdsByRegion = new Map();
  teams.forEach((team) => {
    const region = String(team.region || "").trim().toUpperCase();
    if (!counts[region]) return;
    if (!playerIdsByRegion.has(region)) playerIdsByRegion.set(region, new Set());
    (Array.isArray(team.players) ? team.players : []).forEach((id) => {
      if (id) playerIdsByRegion.get(region).add(String(id));
    });
  });

  const playerIds = [
    ...new Set([...playerIdsByRegion.values()].flatMap((ids) => [...ids])),
  ];
  const players = playerIds.length
    ? await Player.find({ _id: { $in: playerIds } }).select("photo").lean()
    : [];
  const photoById = new Map(
    players.map((player) => [String(player._id), hasPhoto(player.photo)]),
  );

  playerIdsByRegion.forEach((ids, region) => {
    let uploaded = 0;
    let total = 0;
    ids.forEach((id) => {
      if (!photoById.has(id)) return;
      total += 1;
      if (photoById.get(id)) uploaded += 1;
    });
    counts[region] = { uploaded, total };
  });

  return counts;
};

const mediaLinkList = async () => {
  const [links, counts] = await Promise.all([
    RegionMediaLink.find({}).select("region token active").lean(),
    regionPhotoCounts(),
  ]);
  return {
    data: links.map((link) => ({
      region: link.region,
      token: link.token,
      active: uploadEnabled(link),
    })),
    counts,
  };
};

router.get("/list", verifyToken(), async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    return res.status(200).json(await mediaLinkList());
  } catch (error) {
    console.error("region media list failed", error);
    return res.status(500).json({ message: "Could not load media links." });
  }
});

router.post("/generate", verifyToken(), async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const existing = await RegionMediaLink.find({}).select("region token").lean();
    const have = new Set(existing.map((link) => link.region));
    const missing = [...REGION_CODES].filter((region) => !have.has(region));
    if (missing.length) {
      await RegionMediaLink.insertMany(
        missing.map((region) => ({
          region,
          token: crypto.randomBytes(16).toString("hex"),
          createdBy: req.user.id,
        })),
        { ordered: false },
      );
    }
    return res.status(200).json(await mediaLinkList());
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(200).json(await mediaLinkList());
    }
    console.error("region media generate failed", error);
    return res.status(500).json({ message: "Could not generate the links." });
  }
});

router.patch("/:region/status", verifyToken(), async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  const region = String(req.params.region || "").trim().toUpperCase();
  if (!REGION_CODES.has(region)) {
    return res.status(404).json({ message: "Region not found." });
  }
  if (typeof req.body?.active !== "boolean") {
    return res.status(400).json({ message: "Active must be true or false." });
  }
  try {
    const link = await RegionMediaLink.findOneAndUpdate(
      { region },
      { $set: { active: req.body.active } },
      { new: true },
    ).lean();
    if (!link) {
      return res.status(404).json({ message: "Generate the link first." });
    }
    return res.status(200).json(await mediaLinkList());
  } catch (error) {
    console.error("region media status failed", error);
    return res.status(500).json({ message: "Could not update the link." });
  }
});

router.get("/public/:token", async (req, res) => {
  try {
    const link = await findLink(req.params.token);
    if (!link) {
      return res.status(404).json({ message: "This link is not valid." });
    }
    const teams = await Team.find(regionTeamFilter(link.region))
      .select("teamName teamType sport players")
      .populate({ path: "sport", select: "sportName" })
      .sort({ teamName: 1 })
      .lean();
    return res.status(200).json({
      data: {
        region: link.region,
        uploadEnabled: uploadEnabled(link),
        teams: teams.map((team) => ({
          id: String(team._id),
          teamName: team.teamName,
          teamType: team.teamType,
          sportName:
            team.sport && typeof team.sport === "object"
              ? team.sport.sportName || ""
              : "",
          playerCount: Array.isArray(team.players) ? team.players.length : 0,
        })),
      },
    });
  } catch (error) {
    console.error("public media teams failed", error);
    return res.status(500).json({ message: "Could not load teams." });
  }
});

router.get("/public/:token/teams/:teamId", async (req, res) => {
  try {
    const link = await findLink(req.params.token);
    if (!link) {
      return res.status(404).json({ message: "This link is not valid." });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.teamId)) {
      return res.status(404).json({ message: "Team not found." });
    }
    const team = await Team.findOne({
      _id: req.params.teamId,
      ...regionTeamFilter(link.region),
    })
      .select("teamName players")
      .populate({
        path: "players",
        select: "firstName middleName lastName photo",
      })
      .lean();
    if (!team) {
      return res.status(404).json({ message: "Team not found." });
    }
    const players = (Array.isArray(team.players) ? team.players : [])
      .filter((player) => player && typeof player === "object")
      .map((player) => ({
        id: String(player._id),
        name: playerName(player),
        photo: photoPayload(player.photo),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return res.status(200).json({
      data: {
        region: link.region,
        uploadEnabled: uploadEnabled(link),
        team: { id: String(team._id), teamName: team.teamName },
        players,
      },
    });
  } catch (error) {
    console.error("public media team failed", error);
    return res.status(500).json({ message: "Could not load team." });
  }
});

router.post(
  "/public/:token/teams/:teamId/players/:playerId/photo",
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
    const file = req?.file;
    try {
      const link = await findLink(req.params.token);
      if (!link) {
        return res.status(404).json({ message: "This link is not valid." });
      }
      if (!uploadEnabled(link)) {
        return res.status(403).json({ message: UPLOAD_CLOSED_MESSAGE });
      }
      if (
        !mongoose.Types.ObjectId.isValid(req.params.teamId) ||
        !mongoose.Types.ObjectId.isValid(req.params.playerId)
      ) {
        return res.status(404).json({ message: "Player not found." });
      }
      if (!file?.path) {
        return res.status(400).json({ message: "Please choose a photo." });
      }
      if (!String(file.mimetype || "").startsWith("image/")) {
        return res.status(400).json({ message: "Please choose an image file." });
      }

      const team = await Team.findOne({
        _id: req.params.teamId,
        ...regionTeamFilter(link.region),
        players: req.params.playerId,
      })
        .select("_id")
        .lean();
      if (!team) {
        return res.status(404).json({ message: "Player not found." });
      }

      const player = await Player.findById(req.params.playerId)
        .select("photo photoHd firstName middleName lastName region familyId yskNo")
        .lean();
      if (!player) {
        return res.status(404).json({ message: "Player not found." });
      }

      const previousPhotoId = String(player.photo?.awsId || "").trim();
      const previousPhotoHdId = String(player.photoHd?.awsId || "").trim();

      const stored = await storePlayerPhotos({
        filePath: file.path,
        originalname: file.originalname,
        mimetype: file.mimetype,
        filename: playerPhotoFileName(player),
        exactName: true,
      });

      const updated = await Player.findByIdAndUpdate(
        req.params.playerId,
        {
          $set: {
            photo: {
              url: stored.photo.url,
              name: stored.photo.name,
              awsId: stored.photo.awsId,
            },
            photoHd: {
              url: stored.photoHd.url,
              name: stored.photoHd.name,
              awsId: stored.photoHd.awsId,
            },
          },
        },
        { new: true },
      ).select("photo");

      if (!updated) {
        await deleteStoredImage(stored.photo.awsId).catch(() => null);
        await deleteStoredImage(stored.photoHd.awsId).catch(() => null);
        return res.status(404).json({ message: "Player not found." });
      }

      if (previousPhotoId && previousPhotoId !== stored.photo.awsId) {
        await deleteStoredImage(previousPhotoId).catch(() => null);
      }
      if (previousPhotoHdId && previousPhotoHdId !== stored.photoHd.awsId) {
        await deleteStoredImage(previousPhotoHdId).catch(() => null);
      }

      return res.status(200).json({
        data: { photo: photoPayload(updated.photo) },
      });
    } catch (error) {
      console.error("public media photo failed", error);
      return res.status(500).json({ message: "Could not upload photo." });
    } finally {
      removeTempFile(file?.path);
    }
  },
);

router.delete(
  "/public/:token/teams/:teamId/players/:playerId/photo",
  async (req, res) => {
    try {
      const link = await findLink(req.params.token);
      if (!link) {
        return res.status(404).json({ message: "This link is not valid." });
      }
      if (!uploadEnabled(link)) {
        return res.status(403).json({ message: UPLOAD_CLOSED_MESSAGE });
      }
      if (
        !mongoose.Types.ObjectId.isValid(req.params.teamId) ||
        !mongoose.Types.ObjectId.isValid(req.params.playerId)
      ) {
        return res.status(404).json({ message: "Player not found." });
      }

      const team = await Team.findOne({
        _id: req.params.teamId,
        ...regionTeamFilter(link.region),
        players: req.params.playerId,
      })
        .select("_id")
        .lean();
      if (!team) {
        return res.status(404).json({ message: "Player not found." });
      }

      const player = await Player.findById(req.params.playerId)
        .select("photo photoHd")
        .lean();
      if (!player) {
        return res.status(404).json({ message: "Player not found." });
      }

      const previousPhotoId = String(player.photo?.awsId || "").trim();
      const previousPhotoHdId = String(player.photoHd?.awsId || "").trim();

      await Player.findByIdAndUpdate(req.params.playerId, {
        $set: {
          photo: { url: "", name: "", awsId: "" },
          photoHd: { url: "", name: "", awsId: "" },
        },
      });

      if (previousPhotoId) {
        await deleteStoredImage(previousPhotoId).catch(() => null);
      }
      if (previousPhotoHdId) {
        await deleteStoredImage(previousPhotoHdId).catch(() => null);
      }

      return res.status(200).json({
        message: "Photo removed.",
        data: { photo: null },
      });
    } catch (error) {
      console.error("public media photo delete failed", error);
      return res.status(500).json({ message: "Could not remove photo." });
    }
  },
);

module.exports = router;
