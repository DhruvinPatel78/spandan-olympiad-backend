const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    firstName: { type: String, trim: true, default: "" },
    lastName: { type: String, trim: true, default: "" },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: { type: String, trim: true, default: "" },
    mobile: { type: String, trim: true, default: "" },
    city: { type: String, trim: true, default: "" },
    password: { type: String, required: true },
    role: {
      type: String,
      enum: ["participant", "admin", "manager"],
      default: "participant",
    },
    active: { type: Boolean, default: true },
    allowed: { type: Boolean, default: true },
  },
  { timestamps: true },
);

userSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    ret.userType = ret.role;
    if (!ret.mobile && ret.phone) ret.mobile = ret.phone;
    if (!ret.phone && ret.mobile) ret.phone = ret.mobile;
    delete ret._id;
    delete ret.__v;
    delete ret.password;
    return ret;
  },
});

module.exports = mongoose.model("User", userSchema);
