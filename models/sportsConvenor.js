const mongoose = require("mongoose");
const Player = require("./player");

const REGION_CODES = [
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
];

const sportsConvenorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    region: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      enum: REGION_CODES,
    },
    contactNumber: { type: String, required: true, trim: true },
    designation: { type: String, default: "", trim: true },
    familyId: { type: String, default: "", trim: true },
    yskNo: { type: String, default: "", trim: true },
    tShirtSize: {
      type: String,
      enum: ["", ...Player.T_SHIRT_SIZES],
      default: "",
    },
    tShirtQuantity: {
      type: Number,
      default: null,
    },
    active: { type: Boolean, default: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

sportsConvenorSchema.index({ name: 1 });
sportsConvenorSchema.index({ region: 1 });
sportsConvenorSchema.index({ familyId: 1 });
sportsConvenorSchema.index({ yskNo: 1 });
sportsConvenorSchema.index({ createdAt: -1 });

sportsConvenorSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

const SportsConvenor = mongoose.model("SportsConvenor", sportsConvenorSchema);
SportsConvenor.REGION_CODES = REGION_CODES;

module.exports = SportsConvenor;
