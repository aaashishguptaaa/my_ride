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
                $set: {
                    bookingStatus: "confirmed",
                    paymentStatus: "pending",
                    driverMobileNumber: currentDriver.mobileNumber || ""
                }
            },
            { new: true }
        )
            .select("-pickUpOtp -dropOtp")
            .populate("user", "name email mobileNumber")
            .populate("driver", "name email mobileNumber")
            .populate("vehicle");

        if (!booking) {
            const existing = await Booking.findOne({
                _id: id,
                driver: currentDriver._id
            }).select("bookingStatus").lean();
            const takenByAnother = existing && existing.bookingStatus !== "requested";

            return NextResponse.json(
                {
                    success: false,
                    alreadyTaken: true,
                    message: takenByAnother
                        ? "This ride request is no longer pending."
                        : "This ride request is no longer available."
                },
                { status: 409 }
            );
        }

        Promise.allSettled([
            emitSocketEvent({
                event: "booking-taken",
                broadcast: true,
                data: {
                    bookingId: String(booking._id),
                    driverId: String(currentDriver._id),
                    driverName: currentDriver.name || "Another Rider"
                }
            }),
            emitSocketEvent({
                event: "accept-booking",
                userId: String(booking.user?._id || booking.user),
                roomId: String(booking._id),
                data: "confirmed"
            }),
            emitSocketEvent({
                event: "ride-confirmed",
                userId: String(booking.user?._id || booking.user),
                roomId: String(booking._id),
                data: { bookingId: booking._id, status: "confirmed", booking }
            }),
            emitSocketEvent({
                event: "ride-status-update",
                userId: String(booking.user?._id || booking.user),
                roomId: String(booking._id),
                data: { bookingId: booking._id, status: "confirmed", booking }
            }),
            emitSocketEvent({
                event: "pending-count-update",
                userId: String(currentDriver._id),
                data: { count: 0, bookingId: booking._id, status: "confirmed" }
            }),
            emitSocketEvent({
                event: "booking-accepted",
                userId: String(currentDriver._id),
                data: { bookingId: booking._id, status: "confirmed", booking }
            })
        ]);

        return NextResponse.json(
            { success: true, booking },
            { status: 200 }
        );
    } catch (error: any) {
        console.error("Accept booking error:", error);
        return NextResponse.json(
            { message: "Failed to accept booking" },
            { status: 500 }
        );
    }
}
