import { isValidObjectId, requireRole } from "@/lib/authGuard";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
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

        const vehicleId = (await context.params).id;
        if (!isValidObjectId(vehicleId)) {
            return Response.json({ message: "Invalid vehicle ID" }, { status: 400 });
        }

        dbSession = await mongoose.startSession();
        const session = dbSession;

        const outcome = await session.withTransaction(
            async (): Promise<{ status: number; body: unknown }> => {
                const vehicle = await Vehicle.findById(vehicleId).session(session);
                if (!vehicle) {
                    return { status: 404, body: { message: "Vehicle not found" } };
                }

                const partner = await User.findById(vehicle.owner).session(session);
                if (!partner) {
                    return { status: 404, body: { message: "Partner not found" } };
                }

                vehicle.status = "approved";
                vehicle.rejectionReason = undefined;
                await vehicle.save({ session });

                partner.partnerOnBoardingSteps = 7;
                await partner.save({ session });

                return { status: 200, body: vehicle };
            }
        );

        return Response.json(outcome.body, { status: outcome.status });
    } catch (error) {
        console.error("vehicle approve error:", error);
        return Response.json(
            { message: "Failed to approve vehicle" },
            { status: 500 }
        );
    } finally {
        if (dbSession) {
            await dbSession.endSession();
        }
    }
}
