import { emitSocketEvent, isValidObjectId, requireRole } from "@/lib/authGuard";
import { checkRateLimit } from "@/lib/rateLimit";
import { generateNumericOtp } from "@/lib/security";
import { sendMail } from "@/lib/sendMail";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const currentDriver = authRes.user;

        const rl = checkRateLimit(`drop-otp-send:${String(currentDriver._id)}`, 10, 5 * 60 * 1000);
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

        if (booking.bookingStatus !== "started") {
            return NextResponse.json({ message: "Ride must be started first" }, { status: 400 });
        }

        const otp = generateNumericOtp(4);
        const updatedBooking = await Booking.findOneAndUpdate(
            {
                _id: booking._id,
                driver: currentDriver._id,
                bookingStatus: "started"
            },
            {
                $set: {
                    dropOtp: otp,
                    dropOtpExpires: new Date(Date.now() + 5 * 60 * 1000),
                    dropOtpAttempts: 0
                }
            },
            { new: true }
        );

        if (!updatedBooking) {
            return NextResponse.json({ message: "Ride must be started first" }, { status: 400 });
        }

        if (booking.user?.email) {
            sendMail(
                booking.user.email,
                "Your Drop OTP - MY_RIDE",
                `
        <div style="font-family:sans-serif;padding:20px">
          <h2>Ride OTP</h2>
          <p>Your drop OTP is:</p>
          <h1 style="letter-spacing:6px">${otp}</h1>
          <p>This OTP is valid for 5 minutes.</p>
          <p>Share this OTP with your driver to complete the ride.</p>
          <br/>
          <b>MY_RIDE</b>
        </div>
        `
            ).catch(err => console.error("Drop OTP email background error:", err));
        }

        await emitSocketEvent({
            event: "otp-generated",
            userId: String(booking.user?._id || booking.user),
            data: { type: "drop", otp }
        });

        return NextResponse.json(
            { message: "Drop OTP sent to passenger" },
            { status: 200 }
        );
    } catch (error) {
        console.error("drop otp error:", error);
        return NextResponse.json(
            { message: "Failed to send drop OTP" },
            { status: 500 }
        );
    }
}
