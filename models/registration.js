const mongoose = require("mongoose");

const registrationSchema = new mongoose.Schema(
  {
    olympiadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Olympiad",
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    studentName: { type: String, required: true, trim: true },
    dateOfBirth: { type: Date },
    gender: {
      type: String,
      enum: ["male", "female", "other", ""],
      default: "",
    },
    grade: { type: String, required: true, trim: true },
    schoolName: { type: String, required: true, trim: true },
    parentName: { type: String, default: "", trim: true },
    parentPhone: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    city: { type: String, default: "", trim: true },
    state: { type: String, default: "", trim: true },
    address: { type: String, default: "", trim: true },
    registrationCode: { type: String, unique: true, sparse: true },
    status: {
      type: String,
      enum: ["pending", "confirmed", "cancelled", "rejected"],
      default: "pending",
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid", "waived", "refunded"],
      default: "unpaid",
    },
    notes: { type: String, default: "" },
  },
  { timestamps: true },
);

registrationSchema.index({ olympiadId: 1, email: 1 }, { unique: true });

registrationSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("Registration", registrationSchema);
