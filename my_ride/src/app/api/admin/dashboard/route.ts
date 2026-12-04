import { requireRole } from "@/lib/authGuard";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const [
            totalPartners,
            totalApprovedPartners,
            totalPendingPartners,
            totalRejectedPartners,
            pendingPartnerUsers,
            pendingVehicles
        ] = await Promise.all([
            User.countDocuments({ role: "partner" }),
            User.countDocuments({ role: "partner", partnerStatus: "approved" }),
            User.countDocuments({ role: "partner", partnerStatus: "pending" }),
            User.countDocuments({ role: "partner", partnerStatus: "rejected" }),
            User.find({
                role: "partner",
                partnerStatus: "pending",
                partnerOnBoardingSteps: { $gte: 3 }
            }).select("_id name email").lean(),
            Vehicle.find({
                status: "pending",
                baseFare: { $exists: true },
                pricePerKM: { $exists: true }
            }).populate("owner", "name email mobileNumber").lean()
        ]);

        const partnerIds = pendingPartnerUsers.map((p) => p._id);
        const partnerVehicles = await Vehicle.find({
            owner: { $in: partnerIds }
        }).select("owner type").lean();

        const vehicleTypeMap = new Map(
            partnerVehicles.map((v) => [String(v.owner), v.type])
        );

        const pendingPartnersReviews = pendingPartnerUsers.map((p) => ({
            _id: p._id,
            name: p.name,
            email: p.email,
            vehicleType: vehicleTypeMap.get(String(p._id))
        }));

        return NextResponse.json({
            pendingVehicles,
            stats: {
                totalPartners,
                totalApprovedPartners,
                totalPendingPartners,
                totalRejectedPartners
            },
            pendingPartnersReviews
        }, { status: 200 });

    } catch (error) {
        console.error("admin dashboard error:", error);
        return NextResponse.json(
            { message: "Failed to load admin dashboard" },
            { status: 500 }
        );
    }
}
