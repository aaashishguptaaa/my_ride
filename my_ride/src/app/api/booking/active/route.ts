import { requireAuthUser } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const booking = await Booking.findOne({
            user: user._id,
            bookingStatus: { $in: ["requested", "awaiting_payment", "confirmed", "started"] }
        }).select("-pickUpOtp -dropOtp");

        if (!booking) {
            return NextResponse.json({ booking: "idle" });
        }

        return NextResponse.json({ booking });
    } catch (error) {
        console.error("get active booking error:", error);
        return NextResponse.json(
            { message: "Failed to fetch active booking" },
            { status: 500 }
        );
    }
}
