import { isValidObjectId, requireAuthUser } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const bookingId = (await context.params).id;
        if (!isValidObjectId(bookingId)) {
            return NextResponse.json(
                { success: false, message: "Invalid booking ID." },
                { status: 400 }
            );
        }

        const booking = await Booking.findById(bookingId);
        if (!booking) {
            return NextResponse.json(
                { success: false, message: "Booking not found." },
                { status: 404 }
            );
        }

        if (String(booking.user) !== String(user._id)) {
            return NextResponse.json(
                { success: false, message: "Forbidden" },
                { status: 403 }
            );
        }

        if (!["idle", "requested", "awaiting_payment"].includes(booking.bookingStatus)) {
            return NextResponse.json(
                { success: false, message: "Booking cannot be confirmed in its current state." },
                { status: 400 }
            );
        }

        booking.paymentStatus = "cash";
        booking.bookingStatus = "confirmed";
        await booking.save();

        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error("cash confirm error:", error);
        return NextResponse.json(
            { success: false, message: "Failed to confirm booking" },
            { status: 500 }
        );
    }
}
