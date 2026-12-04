import { emitSocketEvent, isValidObjectId, requireAuthUser } from "@/lib/authGuard";
import { timingSafeEqualStr } from "@/lib/security";
import Booking from "@/models/booking.model";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const body = await req.json();
        const {
            bookingId,
            razorpay_payment_id,
            razorpay_signature,
            razorpay_order_id
        } = body || {};

        if (
            !isValidObjectId(bookingId) ||
            typeof razorpay_payment_id !== "string" ||
            typeof razorpay_signature !== "string" ||
            typeof razorpay_order_id !== "string"
        ) {
            return NextResponse.json(
                { success: false, message: "Invalid payment verification payload" },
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

        if (
            !booking.razorpayOrderId ||
            !timingSafeEqualStr(booking.razorpayOrderId, razorpay_order_id)
        ) {
            return NextResponse.json(
                { success: false, message: "Order mismatch" },
                { status: 400 }
            );
        }

        const secret = process.env.RAZORPAY_KEY_SECRET;
        if (!secret) {
            return NextResponse.json(
                { success: false, message: "Payment verification unavailable" },
                { status: 500 }
            );
        }

        const hmac = crypto.createHmac("sha256", secret);
        hmac.update(`${razorpay_order_id}|${razorpay_payment_id}`);
        const generated_signature = hmac.digest("hex");

        if (!timingSafeEqualStr(generated_signature, razorpay_signature)) {
            return NextResponse.json(
                { success: false, message: "Invalid signature" },
                { status: 400 }
            );
        }

        if (booking.paymentStatus === "paid") {
            return NextResponse.json(
                {
                    success: true,
                    adminCommission: booking.adminCommission,
                    partnerAmount: booking.partnerAmount
                },
                { status: 200 }
            );
        }

        const adminCommission = booking.fare * 0.10;
        const partnerAmount = booking.fare - adminCommission;
        const paidFilter = {
            _id: booking._id,
            user: user._id,
            razorpayOrderId: razorpay_order_id,
            paymentStatus: { $ne: "paid" }
        };

        let updatedBooking = await Booking.findOneAndUpdate(
            {
                ...paidFilter,
                bookingStatus: { $in: ["awaiting_payment", "requested", "idle"] }
            },
            {
                $set: {
                    adminCommission,
                    partnerAmount,
                    paymentStatus: "paid",
                    bookingStatus: "confirmed"
                }
            },
            { new: true }
        );

        if (!updatedBooking) {
            updatedBooking = await Booking.findOneAndUpdate(
                paidFilter,
                {
                    $set: {
                        adminCommission,
                        partnerAmount,
                        paymentStatus: "paid"
                    }
                },
                { new: true }
            );
        }

        if (!updatedBooking) {
            const latest = await Booking.findById(booking._id)
                .select("paymentStatus adminCommission partnerAmount")
                .lean();
            if (latest?.paymentStatus === "paid") {
                return NextResponse.json(
                    {
                        success: true,
                        adminCommission: latest.adminCommission ?? adminCommission,
                        partnerAmount: latest.partnerAmount ?? partnerAmount
                    },
                    { status: 200 }
                );
            }
            return NextResponse.json(
                { success: false, message: "Booking state changed before payment could complete" },
                { status: 409 }
            );
        }

        const bookingSafe = updatedBooking.toObject();
        delete bookingSafe.pickUpOtp;
        delete bookingSafe.dropOtp;

        await Promise.allSettled([
            emitSocketEvent({
                event: "ride-payment-updated",
                roomId: String(updatedBooking._id),
                userId: String(updatedBooking.driver),
                data: { bookingId: updatedBooking._id, paymentStatus: "paid", booking: bookingSafe }
            }),
            emitSocketEvent({
                event: "ride-payment-updated",
                roomId: String(updatedBooking._id),
                userId: String(updatedBooking.user),
                data: { bookingId: updatedBooking._id, paymentStatus: "paid", booking: bookingSafe }
            }),
            emitSocketEvent({
                event: "ride-confirmed",
                roomId: String(updatedBooking._id),
                userId: String(updatedBooking.driver),
                data: { bookingId: updatedBooking._id, status: updatedBooking.bookingStatus, paymentStatus: "paid", booking: bookingSafe }
            }),
            emitSocketEvent({
                event: "ride-confirmed",
                roomId: String(updatedBooking._id),
                userId: String(updatedBooking.user),
                data: { bookingId: updatedBooking._id, status: updatedBooking.bookingStatus, paymentStatus: "paid", booking: bookingSafe }
            }),
            emitSocketEvent({
                event: "ride-status-update",
                roomId: String(updatedBooking._id),
                userId: String(updatedBooking.driver),
                data: { bookingId: updatedBooking._id, status: updatedBooking.bookingStatus, paymentStatus: "paid", booking: bookingSafe }
            }),
            emitSocketEvent({
                event: "ride-status-update",
                roomId: String(updatedBooking._id),
                userId: String(updatedBooking.user),
                data: { bookingId: updatedBooking._id, status: updatedBooking.bookingStatus, paymentStatus: "paid", booking: bookingSafe }
            }),
            emitSocketEvent({
                event: "pending-count-update",
                userId: String(updatedBooking.driver),
                data: { count: 0 }
            })
        ]);

        return NextResponse.json(
            { success: true, adminCommission, partnerAmount },
            { status: 200 }
        );

    } catch (error) {
        console.error("verify payment error:", error);
        return NextResponse.json(
            { success: false, message: "Payment verification failed" },
            { status: 500 }
        );
    }
}
