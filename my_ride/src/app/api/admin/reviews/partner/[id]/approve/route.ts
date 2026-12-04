import { isValidObjectId, requireRole } from "@/lib/authGuard";
import PartnerBank from "@/models/partnerBank.model";
import PartnerDocs from "@/models/partnerDocs.model";
import User from "@/models/user.model";
import mongoose from "mongoose";
import { NextRequest } from "next/server";

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    let dbSession: mongoose.ClientSession | null = null;
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const partnerId = (await context.params).id;
        if (!isValidObjectId(partnerId)) {
            return Response.json({ message: "Invalid partner ID" }, { status: 400 });
        }

        dbSession = await mongoose.startSession();
        const session = dbSession;

        const outcome = await session.withTransaction(
            async (): Promise<{ status: number; body: Record<string, unknown> }> => {
                const partner = await User.findById(partnerId).session(session);
                if (!partner || partner.role !== "partner") {
                    return { status: 404, body: { message: "Partner not found" } };
                }

                if (partner.partnerStatus === "approved") {
                    return { status: 400, body: { message: "Partner already approved" } };
                }

                const partnerDocs = await PartnerDocs.findOne({ owner: partner._id }).session(session);
                const partnerBank = await PartnerBank.findOne({ owner: partner._id }).session(session);

                if (!partnerDocs || !partnerBank) {
                    return {
                        status: 400,
                        body: { message: "Partner did not complete onboarding steps" }
                    };
                }

                partner.partnerStatus = "approved";
                partner.videoKycStatus = "pending";
                partner.partnerOnBoardingSteps = 4;
                await partner.save({ session });

                partnerDocs.status = "approved";
                await partnerDocs.save({ session });

                partnerBank.status = "verified";
                await partnerBank.save({ session });

                return {
                    status: 200,
                    body: { message: "Partner approved successfully" }
                };
            }
        );

        return Response.json(outcome.body, { status: outcome.status });
    } catch (error) {
        console.error("partner approved error:", error);
        return Response.json(
            { message: "Failed to approve partner" },
            { status: 500 }
        );
    } finally {
        if (dbSession) {
            await dbSession.endSession();
        }
    }
}
