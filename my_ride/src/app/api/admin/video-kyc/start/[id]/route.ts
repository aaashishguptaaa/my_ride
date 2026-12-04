import { isValidObjectId, requireRole } from "@/lib/authGuard";
import { generateSecureRoomId } from "@/lib/security";
import User from "@/models/user.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const partnerId = (await context.params).id;
        if (!isValidObjectId(partnerId)) {
            return Response.json({ message: "Invalid partner ID" }, { status: 400 });
        }

        const partner = await User.findById(partnerId);
        if (!partner || partner.role !== "partner") {
            return Response.json({ message: "Partner not found" }, { status: 404 });
        }

        const roomId = generateSecureRoomId("kyc");
        partner.videoKycRoomId = roomId;
        partner.videoKycStatus = "in_progress";
        partner.partnerOnBoardingSteps = 4;

        await partner.save();

        return NextResponse.json({ roomId });
    } catch (error) {
        console.error("video kyc start error:", error);
        return NextResponse.json({ message: "Failed to start video KYC" }, { status: 500 });
    }
}
