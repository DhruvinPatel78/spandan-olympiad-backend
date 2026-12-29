const mongoose = require("mongoose");
const Player = require("./player");
const SportsConvenor = require("./sportsConvenor");

const tshirtEntrySchema = new mongoose.Schema(
  {
    tShirtSize: {
      type: String,
      enum: [...Player.T_SHIRT_SIZES, ""],
      default: "",
    },
    tShirtQuantity: {
      type: Number,
      min: 1,
      default: 1,
    },
  },
  { _id: false },
);

const tshirtSchema = new mongoose.Schema(
  {
    region: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      enum: SportsConvenor.REGION_CODES,
    },
    sponsorTshirts: { type: [tshirtEntrySchema], default: [] },
    extraTshirts: { type: [tshirtEntrySchema], default: [] },
    remarks: { type: String, default: "", trim: true },
    active: { type: Boolean, default: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

tshirtSchema.index({ region: 1 });
tshirtSchema.index({ createdAt: -1 });

tshirtSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

const Tshirt = mongoose.model("Tshirt", tshirtSchema);
Tshirt.REGION_CODES = SportsConvenor.REGION_CODES;

module.exports = Tshirt;
