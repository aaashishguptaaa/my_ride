import { emitSocketEvent, isValidObjectId, requireRole } from "@/lib/authGuard";
import { checkRateLimit } from "@/lib/rateLimit";
import { generateNumericOtp } from "@/lib/security";
import { sendMail } from "@/lib/sendMail";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

const MAX_RIDE_OTP_ATTEMPTS = 5;

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const currentDriver = authRes.user;

        const rl = checkRateLimit(`pickup-otp-send:${String(currentDriver._id)}`, 10, 5 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many OTP requests. Please wait." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const bookingId = body?.bookingId;
        if (!isValidObjectId(bookingId)) {
            return NextResponse.json({ message: "Invalid booking ID" }, { status: 400 });
        }

        const booking = await Booking.findById(bookingId).populate("user", "email name");
        if (!booking) {
            return NextResponse.json({ message: "Booking not found" }, { status: 404 });
        }

        if (String(booking.driver) !== String(currentDriver._id)) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        if (booking.bookingStatus !== "confirmed") {
            return NextResponse.json({ message: "Ride is not in confirmed state" }, { status: 400 });
        }

        const now = new Date();
        let otp = booking.pickUpOtp;
        const isExpired =
            !booking.pickUpOtpExpires ||
            new Date(booking.pickUpOtpExpires) <= now;
        const isExhausted = (booking.pickUpOtpAttempts ?? 0) >= MAX_RIDE_OTP_ATTEMPTS;

        if (!otp || isExpired || isExhausted) {
            const candidateOtp = generateNumericOtp(4);
            const nextExpires = new Date(Date.now() + 15 * 60 * 1000);
            const replaced = await Booking.findOneAndUpdate(
                {
                    _id: booking._id,
                    driver: currentDriver._id,
                    bookingStatus: "confirmed",
                    $or: [
                        { pickUpOtp: { $in: [null, ""] } },
                        { pickUpOtp: { $exists: false } },
                        { pickUpOtpExpires: { $lte: now } },
                        { pickUpOtpExpires: { $exists: false } },
                        { pickUpOtpExpires: null },
                        { pickUpOtpAttempts: { $gte: MAX_RIDE_OTP_ATTEMPTS } }
                    ]
                },
                {
                    $set: {
                        pickUpOtp: candidateOtp,
                        pickUpOtpExpires: nextExpires,
                        pickUpOtpAttempts: 0
                    }
                },
                { new: true }
            );

            if (replaced) {
                otp = replaced.pickUpOtp;
            } else {
                const latest = await Booking.findById(booking._id)
                    .select("driver bookingStatus pickUpOtp pickUpOtpExpires pickUpOtpAttempts")
                    .lean();
                if (!latest || String(latest.driver) !== String(currentDriver._id)) {
                    return NextResponse.json({ message: "Forbidden" }, { status: 403 });
                }
                if (latest.bookingStatus !== "confirmed") {
                    return NextResponse.json({ message: "Ride is not in confirmed state" }, { status: 400 });
                }
                if (
                    !latest.pickUpOtp ||
                    !latest.pickUpOtpExpires ||
                    new Date(latest.pickUpOtpExpires) <= new Date() ||
                    (latest.pickUpOtpAttempts ?? 0) >= MAX_RIDE_OTP_ATTEMPTS
                ) {
                    return NextResponse.json(
                        { message: "Unable to issue pickup OTP. Please retry." },
                        { status: 409 }
                    );
                }
                otp = latest.pickUpOtp;
            }
        }

        if (booking.user?.email) {
            sendMail(
                booking.user.email,
                "Your Pickup OTP - MY_RIDE",
                `
        <div style="font-family:sans-serif;padding:20px">
          <h2>Ride OTP</h2>
          <p>Your pickup OTP is:</p>
          <h1 style="letter-spacing:6px">${otp}</h1>
          <p>This OTP is valid for 15 minutes.</p>
          <p>Share this OTP with your driver to start the ride.</p>
          <br/>
          <b>MY_RIDE</b>
        </div>
        `
            ).catch(err => console.error("Pickup OTP email background error:", err));
        }

        emitSocketEvent({
            event: "otp-generated",
            userId: String(booking.user?._id || booking.user),
            data: { type: "pickup", otp }
        });

        return NextResponse.json(
            { message: "Pickup OTP sent to passenger" },
            { status: 200 }
        );
    } catch (error) {
        console.error("pick up otp error:", error);
        return NextResponse.json(
            { message: "Failed to send pickup OTP" },
            { status: 500 }
        );
    }
}
