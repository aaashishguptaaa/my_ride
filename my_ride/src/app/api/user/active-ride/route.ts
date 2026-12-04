import { isValidObjectId, requireAuthUser } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const body = await req.json();
        const bookingId = body?.bookingId;

        if (!isValidObjectId(bookingId)) {
            return NextResponse.json({ message: "Invalid booking ID" }, { status: 400 });
        }

        const booking = await Booking.findById(bookingId)
            .populate("user", "name email mobileNumber")
            .populate("driver", "name email mobileNumber")
            .populate("vehicle");

        if (!booking) {
            return NextResponse.json({ message: "Booking not found" }, { status: 404 });
        }

        const bookingUserId = String(booking.user?._id || booking.user);
        const bookingDriverId = String(booking.driver?._id || booking.driver);
        const currentUserId = String(user._id);

        if (
            currentUserId !== bookingUserId &&
            currentUserId !== bookingDriverId &&
            user.role !== "admin"
        ) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        return NextResponse.json(booking, { status: 200 });

    } catch (error) {
        console.error("get active ride user error:", error);
        return NextResponse.json(
            { message: "Failed to fetch active ride" },
            { status: 500 }
        );
    }
}
