import connectDb from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { generateNumericOtp } from "@/lib/security";
import { sendMail } from "@/lib/sendMail";
import User from "@/models/user.model";
import { NextRequest, NextResponse } from "next/server";

const GENERIC_RESEND_RESPONSE = {
    success: true,
    message: "If an unverified account exists for this email, a new OTP has been sent."
};

export async function POST(req: NextRequest) {
    try {
        const ip = getClientIp(req);
        const rl = checkRateLimit(`resend-otp:${ip}`, 5, 10 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many OTP requests. Please wait before trying again." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";
        if (!email) {
            return NextResponse.json(
                { message: "Email is required" },
                { status: 400 }
            );
        }

        await connectDb();
        const user = await User.findOne({ email });

        if (!user || user.isEmailVerified) {
            return NextResponse.json(GENERIC_RESEND_RESPONSE, { status: 200 });
        }

        const otp = generateNumericOtp(6);
        const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

        user.otp = otp;
        user.otpExpiresAt = otpExpiresAt;
        user.otpAttempts = 0;
        await user.save();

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
            <h2 style="color: #111827; font-size: 20px; margin-bottom: 8px;">New Verification Code</h2>
            <p style="color: #4b5563; font-size: 14px; line-height: 1.5;">
              Here is your new one-time verification code for MY RIDE:
            </p>
            <div class="otp-box">
              <p class="otp-code">${otp}</p>
            </div>
            <p style="color: #6b7280; font-size: 13px;">
              This OTP is valid for <strong>10 minutes</strong>.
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
                `${otp} is your new MY RIDE verification code`,
                emailHtml,
                `Your new MY RIDE verification code is: ${otp}. It is valid for 10 minutes.`
            );
        } catch (mailErr) {
            console.error("Nodemailer resend error:", mailErr);
        }

        return NextResponse.json(GENERIC_RESEND_RESPONSE, { status: 200 });

    } catch (error) {
        console.error("Resend OTP error:", error);
        return NextResponse.json(
            { message: "Failed to resend OTP. Please try again." },
            { status: 500 }
        );
    }
}
