import { emitSocketEvent, isValidObjectId, requireRole } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const authRes = await requireRole(["partner"], { approvedPartnerOnly: true });
        if (authRes.errorResponse) return authRes.errorResponse;
        const currentDriver = authRes.user;

        const id = (await context.params).id;
        if (!isValidObjectId(id)) {
            return NextResponse.json({ message: "Invalid booking ID" }, { status: 400 });
        }

        const booking = await Booking.findOneAndUpdate(
            {
                _id: id,
                driver: currentDriver._id,
                bookingStatus: "requested"
            },
            {
                $set: { bookingStatus: "rejected" }
            },
            { new: true }
        );

        if (!booking) {
            return NextResponse.json(
                { message: "Booking not found or no longer pending" },
                { status: 400 }
            );
        }

        Promise.allSettled([
            emitSocketEvent({
                event: "reject-booking",
                userId: String(booking.user),
                data: booking.bookingStatus
            }),
            emitSocketEvent({
                event: "pending-count-update",
                userId: String(booking.driver),
                data: { count: 0, bookingId: booking._id, status: "rejected" }
            }),
            emitSocketEvent({
                event: "booking-rejected",
                userId: String(booking.driver),
                data: { bookingId: booking._id, status: "rejected" }
            })
        ]);

        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error("reject booking error:", error);
        return NextResponse.json(
            { message: "Failed to reject booking" },
            { status: 500 }
        );
    }
}
