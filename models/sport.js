const mongoose = require("mongoose");

const sportSchema = new mongoose.Schema(
  {
    sportName: { type: String, required: true, trim: true },
    grounds: {
      type: [
        {
          type: String,
          trim: true,
        },
      ],
      default: [],
    },
    active: { type: Boolean, default: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

sportSchema.index({ sportName: 1 }, { unique: true });
sportSchema.index({ sportName: "text", grounds: "text" });

sportSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("Sport", sportSchema);
