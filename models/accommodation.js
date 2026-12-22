const mongoose = require("mongoose");

const accommodationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true },
    contactPersonName: { type: String, default: "", trim: true },
    contactPersonNumber: { type: String, default: "", trim: true },
    mapLocation: { type: String, default: "", trim: true },
    active: { type: Boolean, default: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

accommodationSchema.index({ name: 1 }, { unique: true });
accommodationSchema.index({
  name: "text",
  address: "text",
  contactPersonName: "text",
  contactPersonNumber: "text",
});

accommodationSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    // Populated refs can be transformed twice; keep the id from the first pass.
    ret.id = ret._id ?? ret.id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("Accommodation", accommodationSchema);
