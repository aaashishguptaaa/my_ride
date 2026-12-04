import { emitSocketEvent, isValidObjectId, requireRole } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const currentDriver = authRes.user;

        const body = await req.json();
        const bookingId = body?.bookingId;
        const paymentConfirmed = Boolean(body?.paymentConfirmed);

        if (!isValidObjectId(bookingId)) {
            return NextResponse.json(
                { message: "Valid Booking ID is required" },
                { status: 400 }
            );
        }

        const booking = await Booking.findById(bookingId)
            .select("-pickUpOtp -dropOtp")
            .populate("user", "name email mobileNumber")
            .populate("driver", "name email mobileNumber");

        if (!booking) {
            return NextResponse.json(
                { message: "Booking not found" },
                { status: 404 }
            );
        }

        if (String(booking.driver?._id || booking.driver) !== String(currentDriver._id)) {
            return NextResponse.json(
                { message: "Forbidden" },
                { status: 403 }
            );
        }

        if (booking.bookingStatus === "completed") {
            return NextResponse.json(
                { message: "Ride is already completed", booking },
                { status: 200 }
            );
        }

        if (booking.bookingStatus !== "started") {
            return NextResponse.json(
                { message: "Ride must be started with pickup OTP before completion" },
                { status: 400 }
            );
        }

        const isAlreadyPaid = booking.paymentStatus === "paid";
        if (!isAlreadyPaid && !paymentConfirmed) {
            return NextResponse.json(
                {
                    message: "Payment confirmation required. Please confirm you received payment before ending the ride.",
                    paymentPending: true
                },
                { status: 400 }
            );
        }

        const adminCommission = booking.fare * 0.10;
        const partnerAmount = booking.fare - adminCommission;
        booking.adminCommission = adminCommission;
        booking.partnerAmount = partnerAmount;
        booking.paymentStatus = "paid";
        booking.bookingStatus = "completed";
        booking.dropOtp = "";
        booking.dropOtpExpires = undefined;
        await booking.save();

        Promise.allSettled([
            emitSocketEvent({
                event: "ride-status-update",
                roomId: String(bookingId),
                userId: String(booking.user?._id || booking.user),
                data: { status: "completed", paymentStatus: "paid", booking }
            }),
            emitSocketEvent({
                event: "ride-status-update",
                roomId: String(bookingId),
                userId: String(booking.driver?._id || booking.driver),
                data: { status: "completed", paymentStatus: "paid", booking }
            }),
            emitSocketEvent({
                event: "ride-payment-updated",
                roomId: String(bookingId),
                userId: String(booking.user?._id || booking.user),
                data: { bookingId, paymentStatus: "paid" }
            }),
            emitSocketEvent({
                event: "ride-payment-updated",
                roomId: String(bookingId),
                userId: String(booking.driver?._id || booking.driver),
                data: { bookingId, paymentStatus: "paid" }
            })
        ]);

        return NextResponse.json({
            success: true,
            message: "Ride completed successfully and payment settled",
            booking
        }, { status: 200 });

    } catch (error: any) {
        console.error("Complete ride error:", error);
        return NextResponse.json(
            { message: "Failed to complete ride" },
            { status: 500 }
        );
    }
}
