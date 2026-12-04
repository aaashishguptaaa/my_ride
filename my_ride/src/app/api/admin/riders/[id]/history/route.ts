import { isValidObjectId, requireRole, SAFE_USER_PROJECTION } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const { id } = await context.params;
        if (!isValidObjectId(id)) {
            return NextResponse.json({ message: "Invalid rider ID" }, { status: 400 });
        }

        const rider = await User.findById(id).select(SAFE_USER_PROJECTION).lean();
        if (!rider) {
            return NextResponse.json({ message: "Rider not found" }, { status: 404 });
        }

        const bookings = await Booking.find({ user: id })
            .select("-pickUpOtp -dropOtp")
            .populate("driver", "name email mobileNumber")
            .populate("vehicle", "type vehicleModel number")
            .sort({ createdAt: -1 })
            .lean();

        const completedRides = bookings.filter(b => b.bookingStatus === "completed").length;
        const cancelledRides = bookings.filter(b => b.bookingStatus === "cancelled").length;
        const totalSpent = bookings
            .filter(b => b.bookingStatus === "completed")
            .reduce((sum, b) => sum + (b.fare || 0), 0);

        return NextResponse.json({
            rider,
            stats: {
                totalBookings: bookings.length,
                completedRides,
                cancelledRides,
                totalSpent
            },
            bookings
        }, { status: 200 });

    } catch (error) {
        console.error("Admin rider history error:", error);
        return NextResponse.json({ message: "Failed to fetch rider history" }, { status: 500 });
    }
}
