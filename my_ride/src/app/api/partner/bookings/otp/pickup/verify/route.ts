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

        const rl = checkRateLimit(`pickup-otp-verify:${String(currentDriver._id)}`, 15, 5 * 60 * 1000);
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

        // Atomically claim one verification attempt under the attempt cap
        const preBooking = await Booking.findOneAndUpdate(
            {
                _id: bookingId,
                driver: currentDriver._id,
                bookingStatus: "confirmed",
                pickUpOtp: { $exists: true, $ne: "" },
                pickUpOtpExpires: { $gt: now },
                $or: [
                    { pickUpOtpAttempts: { $lt: MAX_RIDE_OTP_ATTEMPTS } },
                    { pickUpOtpAttempts: { $exists: false } },
                    { pickUpOtpAttempts: null }
                ]
            },
            { $inc: { pickUpOtpAttempts: 1 } },
            { new: false }
        );

        if (!preBooking) {
            const current = await Booking.findById(bookingId)
                .select("driver bookingStatus pickUpOtp pickUpOtpExpires pickUpOtpAttempts")
                .lean();

            if (!current) {
                return NextResponse.json({ message: "Booking not found" }, { status: 404 });
            }
            if (String(current.driver) !== String(currentDriver._id)) {
                return NextResponse.json({ message: "Forbidden" }, { status: 403 });
            }
            if (current.bookingStatus !== "confirmed") {
                return NextResponse.json({ message: "Ride is not awaiting pickup" }, { status: 400 });
            }
            if (!current.pickUpOtp) {
                return NextResponse.json({ message: "Pickup OTP not generated" }, { status: 400 });
            }
            if ((current.pickUpOtpAttempts ?? 0) >= MAX_RIDE_OTP_ATTEMPTS) {
                return NextResponse.json(
                    { message: "Too many incorrect attempts. Please request a new OTP." },
                    { status: 429 }
                );
            }
            if (!current.pickUpOtpExpires || new Date(current.pickUpOtpExpires) <= now) {
                await Booking.updateOne(
                    {
                        _id: bookingId,
                        pickUpOtp: current.pickUpOtp,
                        $or: [
                            { pickUpOtpExpires: { $lte: now } },
                            { pickUpOtpExpires: { $exists: false } },
                            { pickUpOtpExpires: null }
                        ]
                    },
                    { $set: { pickUpOtp: "", pickUpOtpAttempts: 0 }, $unset: { pickUpOtpExpires: 1 } }
                );
                return NextResponse.json({ message: "OTP expired" }, { status: 400 });
            }
            return NextResponse.json({ message: "Unable to verify OTP" }, { status: 400 });
        }

        if (!timingSafeEqualStr(preBooking.pickUpOtp, otp)) {
            if ((preBooking.pickUpOtpAttempts ?? 0) + 1 >= MAX_RIDE_OTP_ATTEMPTS) {
                await Booking.updateOne(
                    { _id: preBooking._id, pickUpOtp: preBooking.pickUpOtp },
                    { $set: { pickUpOtp: "" }, $unset: { pickUpOtpExpires: 1 } }
                );
                return NextResponse.json(
                    { message: "Too many incorrect attempts. Please request a new OTP." },
                    { status: 429 }
                );
            }
            return NextResponse.json({ message: "Incorrect pickup OTP" }, { status: 400 });
        }

        const updated = await Booking.updateOne(
            {
                _id: preBooking._id,
                pickUpOtp: preBooking.pickUpOtp,
                pickUpOtpExpires: { $gt: new Date() },
                bookingStatus: "confirmed"
            },
            {
                $set: {
                    bookingStatus: "started",
                    pickUpOtp: "",
                    pickUpOtpAttempts: 0
                },
                $unset: { pickUpOtpExpires: 1 }
            }
        );

        if (updated.modifiedCount === 0) {
            return NextResponse.json({ message: "OTP has expired or been replaced" }, { status: 400 });
        }

        await emitSocketEvent({
            event: "ride-status-update",
            roomId: String(bookingId),
            userId: String(preBooking.user),
            data: { status: "started" }
        });

        return NextResponse.json({ message: "Pickup OTP verified" }, { status: 200 });
    } catch (error) {
        console.error("pick up otp verify error:", error);
        return NextResponse.json(
            { message: "Failed to verify pickup OTP" },
            { status: 500 }
        );
    }
}
