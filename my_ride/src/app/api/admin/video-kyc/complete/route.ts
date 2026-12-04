import { emitSocketEvent, requireRole } from "@/lib/authGuard";
import User from "@/models/user.model";
import { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const body = await req.json();
        const roomId = typeof body?.roomId === "string" ? body.roomId.trim() : "";
        const action = body?.action;
        const reason = typeof body?.reason === "string" ? body.reason.trim() : "";

        if (!roomId) {
            return Response.json({ message: "roomId is required" }, { status: 400 });
        }

        if (action !== "approved" && action !== "rejected") {
            return Response.json({ message: "Invalid action" }, { status: 400 });
        }

        const partner = await User.findOne({
            videoKycRoomId: roomId,
            role: "partner"
        });

        if (!partner) {
            return Response.json({ message: "Partner not found" }, { status: 404 });
        }

        if (action === "approved") {
            partner.videoKycStatus = "approved";
            partner.videoKycRejectionReason = undefined as any;
            partner.partnerOnBoardingSteps = 5;
        }

        if (action === "rejected") {
            if (!reason) {
                return Response.json(
                    { message: "Rejection reason is required." },
                    { status: 400 }
                );
            }
            if (reason.length > 500) {
                return Response.json(
                    { message: "Rejection reason must be at most 500 characters." },
                    { status: 400 }
                );
            }
            partner.videoKycStatus = "rejected";
            partner.videoKycRejectionReason = reason;
        }

        await partner.save();

        await emitSocketEvent({
            event: "kyc-ended",
            roomId,
            userId: String(partner._id),
            data: { action, reason: partner.videoKycRejectionReason }
        });

        return Response.json({ status: partner.videoKycStatus }, { status: 200 });
    } catch (error) {
        console.error("kyc complete error:", error);
        return Response.json({ message: "Failed to complete video KYC" }, { status: 500 });
    }
}
