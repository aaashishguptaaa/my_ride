import { isValidObjectId, requireRole } from "@/lib/authGuard";
import Vehicle from "@/models/vehicle.model";
import { NextRequest } from "next/server";

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const vehicleId = (await context.params).id;
        if (!isValidObjectId(vehicleId)) {
            return Response.json({ message: "Invalid vehicle ID" }, { status: 400 });
        }

        const body = await req.json();
        const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
        if (!reason) {
            return Response.json({ message: "Rejection reason is required" }, { status: 400 });
        }
        if (reason.length > 500) {
            return Response.json(
                { message: "Rejection reason must be at most 500 characters" },
                { status: 400 }
            );
        }

        const vehicle = await Vehicle.findById(vehicleId);
        if (!vehicle) {
            return Response.json({ message: "Vehicle not found" }, { status: 404 });
        }

        vehicle.status = "rejected";
        vehicle.rejectionReason = reason;
        await vehicle.save();

        return Response.json(vehicle, { status: 200 });
    } catch (error) {
        console.error("vehicle rejected error:", error);
        return Response.json(
            { message: "Failed to reject vehicle" },
            { status: 500 }
        );
    }
}
