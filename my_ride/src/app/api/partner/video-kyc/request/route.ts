import { requireRole } from "@/lib/authGuard";

export async function POST() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const partner = authRes.user;

        if (partner.videoKycStatus !== "rejected") {
            return Response.json(
                { message: "You cannot send KYC request at this time" },
                { status: 400 }
            );
        }

        partner.videoKycStatus = "pending";
        partner.videoKycRejectionReason = undefined as any;
        partner.videoKycRoomId = undefined as any;
        await partner.save();

        return Response.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error("kyc request error:", error);
        return Response.json(
            { message: "Failed to request Video KYC" },
            { status: 500 }
        );
    }
}
