import { requireRole } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const partner = authRes.user;

        const [requestedBookings, awaitingBookings] = await Promise.all([
            Booking.find({
                driver: partner._id,
                bookingStatus: "requested"
            })
                .select("-pickUpOtp -dropOtp")
                .sort({ createdAt: -1 })
                .populate("user", "name email mobileNumber")
                .populate("vehicle")
                .lean(),
            Booking.find({
                driver: partner._id,
                bookingStatus: "awaiting_payment"
            })
                .select("-pickUpOtp -dropOtp")
                .sort({ createdAt: -1 })
                .populate("user", "name email mobileNumber")
                .populate("vehicle")
                .lean()
        ]);

        return NextResponse.json({
            requested: requestedBookings,
            awaitingPayment: awaitingBookings,
            bookings: requestedBookings
        }, { status: 200 });
    } catch (error) {
        console.error("fetch pending req error:", error);
        return NextResponse.json(
            { message: "Failed to fetch pending requests" },
            { status: 500 }
        );
    }
}
