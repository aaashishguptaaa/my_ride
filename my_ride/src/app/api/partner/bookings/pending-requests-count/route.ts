import { requireRole } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const partner = authRes.user;

        const count = await Booking.countDocuments({
            driver: partner._id,
            bookingStatus: "requested"
        });
        return NextResponse.json({ count }, { status: 200 });
    } catch (error) {
        console.error("fetch pending req count error:", error);
        return NextResponse.json(
            { message: "Failed to fetch pending count" },
            { status: 500 }
        );
    }
}
