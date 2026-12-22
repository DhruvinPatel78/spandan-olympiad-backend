const mongoose = require("mongoose");

const paidVisitorSchema = new mongoose.Schema(
  {
    registerId: { type: String, required: true, trim: true },
    familyId: { type: String, default: "", trim: true },
    memberName: { type: String, required: true, trim: true },
    regionName: { type: String, default: "", trim: true },
    city: { type: String, default: "", trim: true },
    mobileNo: { type: String, default: "", trim: true },
    dateOfArrival: { type: String, default: "", trim: true },
    timeOfArrival: { type: String, default: "", trim: true },
    modeOfTravel: { type: String, default: "", trim: true },
    arrivalStation: { type: String, default: "", trim: true },
    dateOfDeparture: { type: String, default: "", trim: true },
    timeOfDeparture: { type: String, default: "", trim: true },
    departureTravelMode: { type: String, default: "", trim: true },
    departureStation: { type: String, default: "", trim: true },
    hasAccommodation: { type: Boolean, default: false },
    accommodation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Accommodation",
      default: null,
    },
    accommodationNote: { type: String, default: "", trim: true },
    remarks: { type: String, default: "", trim: true },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

paidVisitorSchema.index({ registerId: 1 }, { unique: true });
paidVisitorSchema.index({ memberName: 1 });
paidVisitorSchema.index({ mobileNo: 1 });
paidVisitorSchema.index({ createdAt: -1 });
paidVisitorSchema.index({ accommodation: 1 });

paidVisitorSchema.set("toJSON", {
  virtuals: true,
  transform(_doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model("PaidVisitor", paidVisitorSchema);
