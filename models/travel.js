const mongoose = require("mongoose");
const SportsConvenor = require("./sportsConvenor");

const TRAVEL_MODES = [
  "By Air/Flights",
  "By Private Bus",
  "By Gov/Luxury Bus",
  "By Private Car",
  "By Trains/Rail",
];

const travelSchema = new mongoose.Schema(
  {
    direction: {
      type: String,
      required: true,
      enum: ["arrival", "departure"],
      index: true,
    },
    region: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      enum: SportsConvenor.REGION_CODES,
    },
    modeOfTravel: {
      type: String,
      required: true,
      trim: true,
    },
    date: { type: String, required: true, trim: true },
    time: { type: String, required: true, trim: true },
    station: { type: String, default: "", trim: true },
    memberCount: { type: Number, default: null, min: 1 },
    contactPersonName: { type: String, default: "", trim: true },
    contactPersonNumber: { type: String, default: "", trim: true },
    contactPerson2Name: { type: String, default: "", trim: true },
    contactPerson2Number: { type: String, default: "", trim: true },
    remarks: { type: String, default: "", trim: true },
    pickedUp: { type: Boolean, default: false },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

travelSchema.index({ direction: 1, date: 1, time: 1 });
travelSchema.index({ region: 1 });
travelSchema.index({ createdAt: -1 });

travelSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

const Travel = mongoose.model("Travel", travelSchema);
Travel.TRAVEL_MODES = TRAVEL_MODES;
Travel.REGION_CODES = SportsConvenor.REGION_CODES;

module.exports = Travel;
