import { isValidObjectId, requireRole, SAFE_USER_PROJECTION } from "@/lib/authGuard";
import PartnerBank from "@/models/partnerBank.model";
import PartnerDocs from "@/models/partnerDocs.model";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import { NextRequest } from "next/server";

export async function GET(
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

        const partner = await User.findById(partnerId).select(SAFE_USER_PROJECTION).lean();
        if (!partner || partner.role !== "partner") {
            return Response.json({ message: "Partner not found" }, { status: 404 });
        }

        const [vehicle, documents, bank] = await Promise.all([
            Vehicle.findOne({ owner: partnerId }).lean(),
            PartnerDocs.findOne({ owner: partnerId }).lean(),
            PartnerBank.findOne({ owner: partnerId }).lean()
        ]);

        return Response.json(
            {
                partner,
                vehicle: vehicle || null,
                documents: documents || null,
                bank: bank || null
            },
            { status: 200 }
        );
    } catch (error) {
        console.error("partner get error:", error);
        return Response.json(
            { message: "Failed to fetch partner details" },
            { status: 500 }
        );
    }
}
