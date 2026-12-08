const mongoose = require("mongoose");

const fileRefSchema = new mongoose.Schema(
  {
    url: { type: String, default: "" },
    name: { type: String, default: "" },
    awsId: { type: String, default: "" },
  },
  { _id: false },
);

const teamSchema = new mongoose.Schema(
  {
    teamName: { type: String, required: true, trim: true },
    teamType: {
      type: String,
      required: true,
      enum: ["male", "female", "mixed"],
      trim: true,
      lowercase: true,
    },
    sport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Sport",
      default: null,
    },
    hasAccommodation: { type: Boolean, default: false },
    accommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    accommodationNote: { type: String, default: "", trim: true },
    sponsor: { type: String, default: "", trim: true },
    region: { type: String, required: true, trim: true },
    council: { type: String, required: true, trim: true },
    captain: { type: String, required: true, trim: true },
    viceCaptain: { type: String, default: "", trim: true },
    contactPersonName: { type: String, required: true, trim: true },
    contactPersonNumber: { type: String, required: true, trim: true },
    players: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Player",
      },
    ],
    photo: { type: fileRefSchema, default: () => ({}) },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

teamSchema.index({ teamName: 1 });
teamSchema.index({ region: 1, council: 1 });
teamSchema.index({ createdAt: -1 });
teamSchema.index({ sport: 1 });
teamSchema.index({ teamType: 1 });
teamSchema.index({ players: 1 });

teamSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("Team", teamSchema);
