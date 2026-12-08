const mongoose = require("mongoose");

const meetingLocationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

meetingLocationSchema.index({ name: 1 }, { unique: true });
meetingLocationSchema.index({ createdAt: -1 });

meetingLocationSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("MeetingLocation", meetingLocationSchema);
