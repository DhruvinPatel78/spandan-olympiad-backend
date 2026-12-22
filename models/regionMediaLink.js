const mongoose = require("mongoose");

const regionMediaLinkSchema = new mongoose.Schema(
  {
    region: { type: String, required: true, trim: true, uppercase: true },
    token: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

regionMediaLinkSchema.index({ region: 1 }, { unique: true });
regionMediaLinkSchema.index({ token: 1 }, { unique: true });

module.exports = mongoose.model("RegionMediaLink", regionMediaLinkSchema);
