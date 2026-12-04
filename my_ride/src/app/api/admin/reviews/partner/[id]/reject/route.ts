import { isValidObjectId, requireRole } from "@/lib/authGuard";
import User from "@/models/user.model";
import { NextRequest } from "next/server";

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

        const body = await req.json();
        const rejectionReason = typeof body?.rejectionReason === "string" ? body.rejectionReason.trim() : "";
        if (!rejectionReason) {
            return Response.json({ message: "Rejection reason is required" }, { status: 400 });
        }
        if (rejectionReason.length > 500) {
            return Response.json(
                { message: "Rejection reason must be at most 500 characters" },
                { status: 400 }
            );
        }

        const partner = await User.findById(partnerId);
        if (!partner || partner.role !== "partner") {
            return Response.json({ message: "Partner not found" }, { status: 404 });
        }

        partner.partnerStatus = "rejected";
        partner.rejectionReason = rejectionReason;
        await partner.save();

        return Response.json(
            { message: "Partner rejected successfully" },
            { status: 200 }
        );
    } catch (error) {
        console.error("partner rejected error:", error);
        return Response.json(
            { message: "Failed to reject partner" },
            { status: 500 }
        );
    }
}
