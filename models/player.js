const mongoose = require("mongoose");

const fileRefSchema = new mongoose.Schema(
  {
    url: { type: String, default: "" },
    name: { type: String, default: "" },
    awsId: { type: String, default: "" },
  },
  { _id: false },
);

const playerSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    dateOfBirth: { type: String, required: true, trim: true },
    familyId: { type: String, required: true, trim: true },
    yskNo: { type: String, required: true, trim: true },
    tShirtSize: {
      type: String,
      enum: ["XS", "S", "M", "L", "XL", "XXL"],
      default: "M",
    },
    gender: {
      type: String,
      enum: ["male", "female", "other"],
      required: true,
    },
    region: { type: String, required: true, trim: true },
    council: { type: String, required: true, trim: true },
    photo: { type: fileRefSchema, default: () => ({}) },
    aadharCard: { type: fileRefSchema, default: () => ({}) },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

playerSchema.index({ mobile: 1 });
playerSchema.index({ familyId: 1 });
playerSchema.index({ yskNo: 1 });

playerSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("Player", playerSchema);
