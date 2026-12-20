const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    firstName: { type: String, trim: true, default: "" },
    lastName: { type: String, trim: true, default: "" },
    userName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
    },
    email: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },
    mobile: { type: String, trim: true, default: "" },
    city: { type: String, trim: true, default: "" },
    password: { type: String, required: true },
    role: {
      type: String,
      enum: [
        "participant",
        "admin",
        "manager",
        "accommodation_manager",
        "samaj",
        "travel",
        "sports",
      ],
      default: "participant",
    },
    active: { type: Boolean, default: true },
    allowed: { type: Boolean, default: true },
  },
  { timestamps: true },
);

userSchema.index({ createdAt: -1 });
userSchema.index({ role: 1 });

userSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    ret.userType = ret.role;
    delete ret._id;
    delete ret.__v;
    delete ret.password;
    return ret;
  },
});

module.exports = mongoose.model("User", userSchema);
