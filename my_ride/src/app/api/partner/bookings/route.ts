import { requireRole } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const driver = authRes.user;

        const bookings = await Booking.find({ driver: driver._id })
            .select("-pickUpOtp -dropOtp")
            .populate("user", "name email mobileNumber")
            .populate("driver", "name email mobileNumber")
            .populate("vehicle")
            .sort({ createdAt: -1 })
            .lean();

        return NextResponse.json(bookings, { status: 200 });
    } catch (error) {
        console.error("get bookings for partner error:", error);
        return NextResponse.json(
            { message: "Failed to fetch partner bookings" },
            { status: 500 }
        );
    }
}
