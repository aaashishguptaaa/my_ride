import connectDb from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { escapeHtml, generateNumericOtp } from "@/lib/security";
import { sendMail } from "@/lib/sendMail";
import User from "@/models/user.model";
import bcrypt from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const ip = getClientIp(req);
        const rl = checkRateLimit(`register:${ip}`, 10, 15 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many registration attempts. Please try again later." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const name = typeof body?.name === "string" ? body.name.trim() : "";
        const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";
        const password = typeof body?.password === "string" ? body.password : "";

        if (!name || !email || !password) {
            return NextResponse.json(
                { message: "Name, email, and password are required" },
                { status: 400 }
            );
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return NextResponse.json(
                { message: "Please provide a valid email address" },
                { status: 400 }
            );
        }

        const passwordBytes = Buffer.byteLength(password, "utf8");
        if (password.length < 6 || passwordBytes > 72) {
            return NextResponse.json(
                { message: "Password must be at least 6 characters and at most 72 bytes" },
                { status: 400 }
            );
        }

        await connectDb();
        const now = new Date();
        const existingUser = await User.findOne({ email })
            .select("_id isEmailVerified otpExpiresAt")
            .lean();

        if (existingUser) {
            if (existingUser.isEmailVerified) {
                return NextResponse.json(
                    { message: "Email already registered. Please login instead." },
                    { status: 400 }
                );
            }

            // If the previous unverified registration's OTP is still active, do NOT overwrite its password
            // and do NOT instruct the caller to activate a password they might not have set.
            if (existingUser.otpExpiresAt && new Date(existingUser.otpExpiresAt) > now) {
                return NextResponse.json(
                    { message: "A pending registration already exists for this email. Use Forgot Password to claim the account with your own password, or try again after the code expires." },
                    { status: 409 }
                );
            }

            // Previous unverified attempt expired: remove the unverified stub atomically before creating fresh
            await User.deleteOne({
                _id: existingUser._id,
                isEmailVerified: false,
                $or: [
                    { otpExpiresAt: { $lte: now } },
                    { otpExpiresAt: { $exists: false } },
                    { otpExpiresAt: null }
                ]
            });
        }

        const otp = generateNumericOtp(6);
        const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
        const hashedPassword = await bcrypt.hash(password, 10);

        await User.create({
            name,
            email,
            password: hashedPassword,
            otp,
            otpExpiresAt,
            otpAttempts: 0,
            isEmailVerified: false
        });

        const safeName = escapeHtml(name);
        const emailHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <style>
            body { font-family: Arial, sans-serif; background-color: #f9fafb; margin: 0; padding: 20px; }
            .card { max-width: 500px; margin: 0 auto; background: #ffffff; border-radius: 16px; padding: 32px; border: 1px solid #e5e7eb; box-shadow: 0 4px 12px rgba(0,0,0,0.05); }
            .header { text-align: center; margin-bottom: 24px; }
            .logo { font-size: 24px; font-weight: bold; color: #111827; letter-spacing: -0.5px; }
            .otp-box { background: #f3f4f6; border-radius: 12px; padding: 18px; text-align: center; margin: 24px 0; border: 1px dashed #d1d5db; }
            .otp-code { font-size: 36px; font-family: monospace; font-weight: 800; letter-spacing: 8px; color: #111827; margin: 0; }
            .footer { font-size: 12px; color: #6b7280; text-align: center; margin-top: 24px; }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="header">
              <div class="logo">MY RIDE</div>
              <p style="color: #4b5563; font-size: 14px; margin-top: 4px;">Smart Vehicle Booking & Mobility</p>
            </div>
            <h2 style="color: #111827; font-size: 20px; margin-bottom: 8px;">Verify Your Email Address</h2>
            <p style="color: #4b5563; font-size: 14px; line-height: 1.5;">
              Hi <strong>${safeName}</strong>, thank you for joining MY RIDE! Use the one-time verification code below to complete your registration:
            </p>
            <div class="otp-box">
              <p class="otp-code">${otp}</p>
            </div>
            <p style="color: #6b7280; font-size: 13px;">
              This OTP is valid for <strong>10 minutes</strong>. If you did not request this code, please ignore this email.
            </p>
            <div class="footer">
              &copy; ${new Date().getFullYear()} MY RIDE. All rights reserved.
            </div>
          </div>
        </body>
        </html>
        `;

        try {
            await sendMail(
                email,
                `${otp} is your MY RIDE verification code`,
                emailHtml,
                `Your MY RIDE verification code is: ${otp}. It is valid for 10 minutes.`
            );
        } catch (mailErr) {
            console.error("Nodemailer send error:", mailErr);
        }

        return NextResponse.json({
            success: true,
            message: "OTP sent successfully to your email",
            email
        }, { status: 201 });

    } catch (error) {
        console.error("Register error:", error);
        return NextResponse.json(
            { message: "Registration failed. Please try again." },
            { status: 500 }
        );
    }
}
