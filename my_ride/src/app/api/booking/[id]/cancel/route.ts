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

        const id = (await context.params).id;
        if (!isValidObjectId(id)) {
            return NextResponse.json({ message: "Invalid booking ID" }, { status: 400 });
        }

        const booking = await Booking.findById(id);
        if (!booking) {
            return NextResponse.json({ message: "Booking not found" }, { status: 404 });
        }

        if (String(booking.user) !== String(user._id)) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        if (booking.bookingStatus !== "requested") {
            return NextResponse.json({ message: "Booking can no longer be cancelled" }, { status: 400 });
        }

        booking.bookingStatus = "cancelled";
        await booking.save();

        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error("cancel booking error:", error);
        return NextResponse.json(
            { message: "Failed to cancel booking" },
            { status: 500 }
        );
    }
}
