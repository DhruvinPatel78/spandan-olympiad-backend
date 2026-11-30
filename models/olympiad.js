const mongoose = require("mongoose");

const olympiadSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    description: { type: String, default: "" },
    category: {
      type: String,
      enum: ["math", "science", "english", "general", "other"],
      default: "general",
    },
    gradeFrom: { type: Number, default: 1 },
    gradeTo: { type: Number, default: 12 },
    registrationFee: { type: Number, default: 0 },
    examDate: { type: Date },
    registrationOpensAt: { type: Date },
    registrationClosesAt: { type: Date },
    venue: { type: String, default: "" },
    maxSeats: { type: Number, default: 0 },
    isPublished: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

olympiadSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("Olympiad", olympiadSchema);
