import { requireRole, SAFE_USER_PROJECTION } from "@/lib/authGuard";
import User from "@/models/user.model";

export async function GET() {
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const partners = await User.find({
            role: "partner",
            partnerOnBoardingSteps: 4,
            videoKycStatus: { $in: ["pending", "in_progress"] }
        }).select(SAFE_USER_PROJECTION).lean();

        return Response.json(partners, { status: 200 });
    } catch (error) {
        console.error("partner kyc get error:", error);
        return Response.json(
            { message: "Failed to fetch pending Video KYC queue" },
            { status: 500 }
        );
    }
}
