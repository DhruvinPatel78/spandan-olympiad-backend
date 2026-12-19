const mongoose = require("mongoose");

const travelLocationSchema = new mongoose.Schema(
  {
    locationName: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

travelLocationSchema.index({ locationName: 1 }, { unique: true });
travelLocationSchema.index({ createdAt: -1 });

travelLocationSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("TravelLocation", travelLocationSchema);
