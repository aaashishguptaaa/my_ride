import { emitSocketEvent, isValidObjectId, requireRole } from "@/lib/authGuard";
import { checkRateLimit } from "@/lib/rateLimit";
import { timingSafeEqualStr } from "@/lib/security";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

const MAX_RIDE_OTP_ATTEMPTS = 5;

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const currentDriver = authRes.user;

        const rl = checkRateLimit(`drop-otp-verify:${String(currentDriver._id)}`, 15, 5 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many OTP attempts. Please wait." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const bookingId = body?.bookingId;
        const otp = typeof body?.otp === "string" ? body.otp.trim() : "";

        if (!isValidObjectId(bookingId) || !otp) {
            return NextResponse.json({ message: "Valid bookingId and OTP are required" }, { status: 400 });
        }

        const now = new Date();

        const preBooking = await Booking.findOneAndUpdate(
            {
                _id: bookingId,
                driver: currentDriver._id,
                bookingStatus: "started",
                dropOtp: { $exists: true, $ne: "" },
                dropOtpExpires: { $gt: now },
                $or: [
                    { dropOtpAttempts: { $lt: MAX_RIDE_OTP_ATTEMPTS } },
                    { dropOtpAttempts: { $exists: false } },
                    { dropOtpAttempts: null }
                ]
            },
            { $inc: { dropOtpAttempts: 1 } },
            { new: false }
        );

        if (!preBooking) {
            const current = await Booking.findById(bookingId)
                .select("driver bookingStatus dropOtp dropOtpExpires dropOtpAttempts")
                .lean();

            if (!current) {
                return NextResponse.json({ message: "Booking not found" }, { status: 404 });
            }
            if (String(current.driver) !== String(currentDriver._id)) {
                return NextResponse.json({ message: "Forbidden" }, { status: 403 });
            }
            if (current.bookingStatus !== "started") {
                return NextResponse.json({ message: "Ride is not in progress" }, { status: 400 });
            }
            if (!current.dropOtp) {
                return NextResponse.json({ message: "Drop OTP not generated" }, { status: 400 });
            }
            if ((current.dropOtpAttempts ?? 0) >= MAX_RIDE_OTP_ATTEMPTS) {
                return NextResponse.json(
                    { message: "Too many incorrect attempts. Please request a new OTP." },
                    { status: 429 }
                );
            }
            if (!current.dropOtpExpires || new Date(current.dropOtpExpires) <= now) {
                await Booking.updateOne(
                    {
                        _id: bookingId,
                        dropOtp: current.dropOtp,
                        $or: [
                            { dropOtpExpires: { $lte: now } },
                            { dropOtpExpires: { $exists: false } },
                            { dropOtpExpires: null }
                        ]
                    },
                    { $set: { dropOtp: "", dropOtpAttempts: 0 }, $unset: { dropOtpExpires: 1 } }
                );
                return NextResponse.json({ message: "OTP expired" }, { status: 400 });
            }
            return NextResponse.json({ message: "Unable to verify OTP" }, { status: 400 });
        }

        if (!timingSafeEqualStr(preBooking.dropOtp, otp)) {
            if ((preBooking.dropOtpAttempts ?? 0) + 1 >= MAX_RIDE_OTP_ATTEMPTS) {
                await Booking.updateOne(
                    { _id: preBooking._id, dropOtp: preBooking.dropOtp },
                    { $set: { dropOtp: "" }, $unset: { dropOtpExpires: 1 } }
                );
                return NextResponse.json(
                    { message: "Too many incorrect attempts. Please request a new OTP." },
                    { status: 429 }
                );
            }
            return NextResponse.json({ message: "Incorrect drop OTP" }, { status: 400 });
        }

        const setFields: Record<string, unknown> = {
            paymentStatus: "paid",
            bookingStatus: "completed",
            dropOtp: "",
            dropOtpAttempts: 0
        };

        if (preBooking.paymentStatus === "cash" || preBooking.paymentStatus === "pending") {
            const adminCommission = preBooking.fare * 0.10;
            setFields.adminCommission = adminCommission;
            setFields.partnerAmount = preBooking.fare - adminCommission;
        }

        const updated = await Booking.updateOne(
            {
                _id: preBooking._id,
                dropOtp: preBooking.dropOtp,
                dropOtpExpires: { $gt: new Date() },
                bookingStatus: "started"
            },
            {
                $set: setFields,
                $unset: { dropOtpExpires: 1 }
            }
        );

        if (updated.modifiedCount === 0) {
            return NextResponse.json({ message: "OTP has expired or been replaced" }, { status: 400 });
        }

        await emitSocketEvent({
            event: "ride-status-update",
            roomId: String(bookingId),
            userId: String(preBooking.user),
            data: { status: "completed" }
        });

        return NextResponse.json({ message: "Drop OTP verified" }, { status: 200 });
    } catch (error) {
        console.error("drop otp verify error:", error);
        return NextResponse.json(
            { message: "Failed to verify drop OTP" },
            { status: 500 }
        );
    }
}
