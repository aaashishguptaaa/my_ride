import connectDb from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { timingSafeEqualStr } from "@/lib/security";
import User from "@/models/user.model";
import { NextRequest } from "next/server";

const MAX_OTP_ATTEMPTS = 5;

export async function POST(req: NextRequest) {
    try {
        const ip = getClientIp(req);
        const rl = checkRateLimit(`verify-email:${ip}`, 15, 10 * 60 * 1000);
        if (!rl.allowed) {
            return Response.json(
                { message: "Too many verification attempts. Please try again later." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        await connectDb();
        const body = await req.json();
        const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";
        const otp = typeof body?.otp === "string" ? body.otp.trim() : "";

        if (!email || !otp) {
            return Response.json(
                { message: "Email and OTP are both required" },
                { status: 400 }
            );
        }

        const now = new Date();

        // Atomically consume an attempt slot (also handles pre-deployment docs where otpAttempts is unset)
        const preUser = await User.findOneAndUpdate(
            {
                email,
                isEmailVerified: false,
                otp: { $exists: true, $ne: "" },
                otpExpiresAt: { $gt: now },
                $or: [
                    { otpAttempts: { $lt: MAX_OTP_ATTEMPTS } },
                    { otpAttempts: { $exists: false } },
                    { otpAttempts: null }
                ]
            },
            { $inc: { otpAttempts: 1 } },
            { new: false, projection: { _id: 1, otp: 1, otpExpiresAt: 1, otpAttempts: 1 } }
        ).lean();

        if (!preUser) {
            const current = await User.findOne({ email })
                .select("_id isEmailVerified otp otpExpiresAt otpAttempts")
                .lean();

            if (!current) {
                return Response.json(
                    { message: "Invalid or expired verification code." },
                    { status: 400 }
                );
            }

            if (current.isEmailVerified) {
                return Response.json(
                    { message: "Email is already verified. Please login." },
                    { status: 400 }
                );
            }

            if ((current.otpAttempts ?? 0) >= MAX_OTP_ATTEMPTS) {
                // Do not clear here if the 5th attempt may still be in flight
                return Response.json(
                    { message: "Too many incorrect OTP attempts. Please click Resend Code." },
                    { status: 429 }
                );
            }

            // Condition cleanup on observed OTP & expiry so a concurrent resend isn't wiped
            if (current.otp && (!current.otpExpiresAt || new Date(current.otpExpiresAt) <= now)) {
                await User.updateOne(
                    {
                        _id: current._id,
                        otp: current.otp,
                        $or: [
                            { otpExpiresAt: { $lte: now } },
                            { otpExpiresAt: { $exists: false } },
                            { otpExpiresAt: null }
                        ]
                    },
                    { $set: { otpAttempts: 0 }, $unset: { otp: 1, otpExpiresAt: 1 } }
                );
            }

            return Response.json(
                { message: "OTP has expired or is invalid. Please click Resend Code." },
                { status: 400 }
            );
        }

        if (!preUser.otp || !timingSafeEqualStr(preUser.otp.trim(), otp)) {
            if ((preUser.otpAttempts ?? 0) + 1 >= MAX_OTP_ATTEMPTS) {
                await User.updateOne(
                    { _id: preUser._id, otp: preUser.otp },
                    { $unset: { otp: 1, otpExpiresAt: 1 } }
                );
                return Response.json(
                    { message: "Too many incorrect OTP attempts. Please click Resend Code." },
                    { status: 429 }
                );
            }
            return Response.json(
                { message: "Invalid OTP code. Please check and try again." },
                { status: 400 }
            );
        }

        const verified = await User.updateOne(
            { _id: preUser._id, otp: preUser.otp, otpExpiresAt: { $gt: new Date() } },
            {
                $set: { isEmailVerified: true, otpAttempts: 0 },
                $unset: { otp: 1, otpExpiresAt: 1 }
            }
        );

        if (verified.modifiedCount === 0) {
            return Response.json(
                { message: "OTP has expired or been replaced. Please request a new code." },
                { status: 400 }
            );
        }

        return Response.json(
            { success: true, message: "Email successfully verified!" },
            { status: 200 }
        );

    } catch (error) {
        console.error("Email verification error:", error);
        return Response.json(
            { message: "Email verification failed. Please try again." },
            { status: 500 }
        );
    }
}
