const express = require("express");
const Tshirt = require("../models/tshirt");
const Player = require("../models/player");
const { verifyToken, errorCheck } = require("../utils/auth");
const { applyIdsFilter } = require("../utils/idsFilter");
const { recordActivity, recordActivityMany } = require("../utils/activityLog");
const { isAdmin, isStaff } = require("../utils/roles");

const router = express.Router();

const REGION_LABELS = {
  TAP: "TAP - TELANGANA AP REGION",
  CGR: "CGR - CHHATTISGRAH REGION",
  NCR: "NCR - NAVCHETAN REGION",
  DKR: "DKR - DAKSHIN KARNATAKA REGION",
  KCR: "KCR - KUTCH REGION",
  MPR: "MPR - MADHYA PRADESH REGION",
  MMR: "MMR - MADHYA MAHARASHTRA REGION",
  KVR: "KVR - KARNAVATI REGION",
  MUR: "MUR - MUMBAI REGION",
  SBR: "SBR - SABAR REGION",
  UBR: "UBR - UTTAR BHARAT REGION",
  ORR: "ORR - ORISSA REGION",
  SVR: "SVR - SWAMI VIVEKANAND REGION",
  SPR: "SPR - SARDAR PATEL REGION",
  DBR: "DBR - DAKSHIN BHARAT REGION",
  VDR: "VDR - VIDARBH REGION",
  UGR: "UGR - UTTAR GUJARAT REGION",
  FRR: "FRR - FOREIGN REGION",
  CSR: "CSR - SHREE CHHATRAPATI SHIVAJI MAHARAJ REGION",
  DMG: "DMG - DAKSHIN MAHARASHTRA GOA REGION",
  DGR: "DGR - DAKSHIN GUJARAT REGION",
  UKR: "UKR - UTTAR KARNATAKA REGION",
  SUR: "SUR - SAURASHTRA REGION",
  KPR: "KPR - KUTCH PURVA REGION",
};

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const queryList = (value) => {
  if (value === undefined || value === null || value === "") return [];
  const list = Array.isArray(value) ? value : String(value).split(",");
  return list.map((item) => String(item).trim()).filter(Boolean);
};

const shirtQuantity = (value) => {
  const raw = Number(value);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
};

const isEmptyTshirtEntry = (item) => !item?.tShirtSize;

const normalizeTshirtEntries = (value) => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const tShirtSize = String(item?.tShirtSize || "")
        .trim()
        .toUpperCase();
      return {
        tShirtSize,
        tShirtQuantity: tShirtSize ? shirtQuantity(item?.tShirtQuantity) : 1,
      };
    })
    .filter((item) => !isEmptyTshirtEntry(item));
};

const pickFields = (body = {}) => ({
  region: String(body.region || "").trim().toUpperCase(),
  sponsorTshirts: normalizeTshirtEntries(body.sponsorTshirts),
  extraTshirts: normalizeTshirtEntries(body.extraTshirts),
  remarks: String(body.remarks || "").trim(),
});

const validateTshirtEntries = (entries, label) => {
  for (const entry of entries || []) {
    if (entry.tShirtSize && !Player.T_SHIRT_SIZES.includes(entry.tShirtSize)) {
      return `Invalid ${label} t-shirt size.`;
    }
    if (
      entry.tShirtSize &&
      (!Number.isFinite(entry.tShirtQuantity) ||
        entry.tShirtQuantity < 1 ||
        !Number.isInteger(entry.tShirtQuantity))
    ) {
      return `${label} t-shirt quantity must be at least 1.`;
    }
  }
  return null;
};

const validateFields = (fields) => {
  if (!fields.region) return "Region is required.";
  if (!Tshirt.REGION_CODES.includes(fields.region)) {
    return "Select a valid region.";
  }
  return (
    validateTshirtEntries(fields.sponsorTshirts, "Sponsor") ||
    validateTshirtEntries(fields.extraTshirts, "Extra")
  );
};

const toPublic = (row) => {
  const data = typeof row?.toJSON === "function" ? row.toJSON() : { ...row };
  if (data._id) {
    data.id = String(data._id);
    delete data._id;
  }
  delete data.__v;
  data.sponsorTshirts = normalizeTshirtEntries(data.sponsorTshirts);
  data.extraTshirts = normalizeTshirtEntries(data.extraTshirts);
  data.remarks = String(data.remarks || "").trim();
  return data;
};

router.use(verifyToken());

router.get("/list", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Staff access required." });
  }
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const filter = {};
    applyIdsFilter(filter, req.query.ids);
    const regions = queryList(req.query.region).map((item) =>
      item.toUpperCase(),
    );
    if (regions.length) filter.region = { $in: regions };
    if (req.query.q) {
      const raw = String(req.query.q).trim();
      const q = new RegExp(escapeRegex(raw), "i");
      const matchedRegions = Object.entries(REGION_LABELS)
        .filter(([, label]) => q.test(label))
        .map(([code]) => code);
      filter.$or = [
        { region: q },
        { "sponsorTshirts.tShirtSize": q },
        { "extraTshirts.tShirtSize": q },
        { remarks: q },
        ...(matchedRegions.length ? [{ region: { $in: matchedRegions } }] : []),
      ];
    }
    const [total, data] = await Promise.all([
      Object.keys(filter).length
        ? Tshirt.countDocuments(filter)
        : Tshirt.estimatedDocumentCount(),
      Tshirt.find(filter).sort({ region: 1 }).skip(skip).limit(limit).lean(),
    ]);
    return res.status(200).json({
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: data.map(toPublic),
    });
  } catch (error) {
    console.error("tshirt list failed", error);
    return res.status(500).json({ message: "Could not load tshirts." });
  }
});

router.post("/add", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isStaff(req.user.role)) {
    return res.status(403).json({ message: "Admin or manager access required." });
  }
  try {
    const fields = pickFields(req.body);
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }
    const created = await Tshirt.create({
      ...fields,
      createdBy: req.user.id,
    });
    await recordActivity({
      req,
      action: "create",
      entityType: "tshirt",
      entity: created,
      next: created,
    });
    return res.status(201).json({
      message: "Tshirt created.",
      data: toPublic(created),
    });
  } catch (error) {
    console.error("tshirt add failed", error);
    return res.status(500).json({ message: "Could not create tshirt." });
  }
});

router.patch("/update/:id", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const row = await Tshirt.findById(req.params.id);
    if (!row) {
      return res.status(404).json({ message: "Tshirt not found." });
    }
    const previous = row.toObject();
    const has = (key) => Object.prototype.hasOwnProperty.call(req.body, key);
    const fields = pickFields({
      region: has("region") ? req.body.region : row.region,
      sponsorTshirts: has("sponsorTshirts")
        ? req.body.sponsorTshirts
        : row.sponsorTshirts,
      extraTshirts: has("extraTshirts")
        ? req.body.extraTshirts
        : row.extraTshirts,
      remarks: has("remarks") ? req.body.remarks : row.remarks,
    });
    const invalid = validateFields(fields);
    if (invalid) {
      return res.status(400).json({ message: invalid });
    }
    Object.assign(row, fields);
    await row.save();
    await recordActivity({
      req,
      action: "update",
      entityType: "tshirt",
      previous,
      next: row,
      entity: row,
    });
    return res.status(200).json({
      message: "Tshirt updated.",
      data: toPublic(row),
    });
  } catch (error) {
    console.error("tshirt update failed", error);
    return res.status(500).json({ message: "Could not update tshirt." });
  }
});

router.delete("/delete", async (req, res) => {
  if (errorCheck(req, res)) return;
  if (!isAdmin(req.user.role)) {
    return res.status(403).json({ message: "Admin access required." });
  }
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) {
      return res.status(400).json({ message: "ids array is required." });
    }
    const rows = await Tshirt.find({ _id: { $in: ids } });
    const result = await Tshirt.deleteMany({ _id: { $in: ids } });
    await recordActivityMany(req, "delete", "tshirt", rows);
    return res.status(200).json({
      message: "Tshirts deleted.",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("tshirt delete failed", error);
    return res.status(500).json({ message: "Could not delete tshirts." });
  }
});

module.exports = router;
