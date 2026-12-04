import { requireRole } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const booking = await Booking.findOne({
            driver: user._id,
            bookingStatus: { $in: ["confirmed", "started"] }
        })
            .select("-pickUpOtp -dropOtp")
            .populate("user", "name email mobileNumber")
            .populate("driver", "name email mobileNumber")
            .populate("vehicle");

        return NextResponse.json(booking, { status: 200 });
    } catch (error) {
        console.error("get active ride for partner error:", error);
        return NextResponse.json(
            { message: "Failed to fetch active ride" },
            { status: 500 }
        );
    }
}
