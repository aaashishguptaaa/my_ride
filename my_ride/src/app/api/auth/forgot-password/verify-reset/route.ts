import connectDb from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { timingSafeEqualStr } from "@/lib/security";
import User from "@/models/user.model";
import bcrypt from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";

const MAX_OTP_ATTEMPTS = 5;

export async function POST(req: NextRequest) {
    try {
        const ip = getClientIp(req);
        const rl = checkRateLimit(`forgot-verify:${ip}`, 10, 15 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many verification attempts. Please try again later." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";
        const otp = typeof body?.otp === "string" ? body.otp.trim() : "";
        const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

        if (!email || !otp || !newPassword) {
            return NextResponse.json(
                { message: "Email, OTP, and new password are required." },
                { status: 400 }
            );
        }

        const passwordBytes = Buffer.byteLength(newPassword, "utf8");
        if (newPassword.length < 6 || passwordBytes > 72) {
            return NextResponse.json(
                { message: "New password must be at least 6 characters and at most 72 bytes." },
                { status: 400 }
            );
        }

        await connectDb();
        const now = new Date();

        // Atomically claim one attempt only on dedicated resetOtp fields
        const preUser = await User.findOneAndUpdate(
            {
                email,
                resetOtp: { $exists: true, $ne: "" },
                resetOtpExpiresAt: { $gt: now },
                $or: [
                    { resetOtpAttempts: { $lt: MAX_OTP_ATTEMPTS } },
                    { resetOtpAttempts: { $exists: false } },
                    { resetOtpAttempts: null }
                ]
            },
            { $inc: { resetOtpAttempts: 1 } },
            { new: false, projection: { _id: 1, resetOtp: 1, resetOtpExpiresAt: 1, resetOtpAttempts: 1 } }
        ).lean();

        if (!preUser) {
            const current = await User.findOne({ email })
                .select("_id resetOtp resetOtpExpiresAt resetOtpAttempts")
                .lean();

            // Do not clear if 5th attempt may be hashing in flight; only clear expired codes safely
            if (current?.resetOtp && (!current.resetOtpExpiresAt || new Date(current.resetOtpExpiresAt) <= now)) {
                await User.updateOne(
                    {
                        _id: current._id,
                        resetOtp: current.resetOtp,
                        $or: [
                            { resetOtpExpiresAt: { $lte: now } },
                            { resetOtpExpiresAt: { $exists: false } },
                            { resetOtpExpiresAt: null }
                        ]
                    },
                    { $set: { resetOtpAttempts: 0 }, $unset: { resetOtp: 1, resetOtpExpiresAt: 1 } }
                );
            }

            if (current && (current.resetOtpAttempts ?? 0) >= MAX_OTP_ATTEMPTS) {
                return NextResponse.json(
                    { message: "Too many incorrect attempts. Please request a new OTP." },
                    { status: 429 }
                );
            }

            return NextResponse.json(
                { message: "Invalid or expired verification code. Please request a new OTP." },
                { status: 400 }
            );
        }

        if (!preUser.resetOtp || !timingSafeEqualStr(preUser.resetOtp.trim(), otp)) {
            if ((preUser.resetOtpAttempts ?? 0) + 1 >= MAX_OTP_ATTEMPTS) {
                await User.updateOne(
                    { _id: preUser._id, resetOtp: preUser.resetOtp },
                    { $unset: { resetOtp: 1, resetOtpExpiresAt: 1 } }
                );
                return NextResponse.json(
                    { message: "Too many incorrect attempts. Please request a new OTP." },
                    { status: 429 }
                );
            }
            return NextResponse.json(
                { message: "Invalid or expired verification code. Please request a new OTP." },
                { status: 400 }
            );
        }

        const hashedPassword = await bcrypt.hash(newPassword, 10);

        // Also clear any pending signup OTP when password reset succeeds
        const updated = await User.updateOne(
            {
                _id: preUser._id,
                resetOtp: preUser.resetOtp,
                resetOtpExpiresAt: { $gt: new Date() }
            },
            {
                $set: {
                    password: hashedPassword,
                    isEmailVerified: true,
                    otpAttempts: 0,
                    resetOtpAttempts: 0
                },
                $unset: {
                    otp: 1,
                    otpExpiresAt: 1,
                    resetOtp: 1,
                    resetOtpExpiresAt: 1
                }
            }
        );

        if (updated.modifiedCount === 0) {
            return NextResponse.json(
                { message: "Invalid or expired verification code. Please request a new OTP." },
                { status: 400 }
            );
        }

        return NextResponse.json({
            success: true,
            message: "Password reset successfully. You can now log in with your new password."
        });

    } catch (error: any) {
        console.error("Error in forgot-password/verify-reset:", error);
        return NextResponse.json(
            { message: "Internal server error. Please try again." },
            { status: 500 }
        );
    }
}
