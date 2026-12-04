import { isValidObjectId, requireRole } from "@/lib/authGuard";
import Vehicle from "@/models/vehicle.model";
import { NextRequest } from "next/server";

export async function GET(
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

        const vehicle = await Vehicle.findById(vehicleId)
            .populate("owner", "name email mobileNumber")
            .lean();

        if (!vehicle) {
            return Response.json({ message: "Vehicle not found" }, { status: 404 });
        }

        return Response.json(vehicle, { status: 200 });
    } catch (error) {
        console.error("vehicle review get error:", error);
        return Response.json(
            { message: "Failed to fetch vehicle review details" },
            { status: 500 }
        );
    }
}
