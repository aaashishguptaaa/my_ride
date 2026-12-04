import connectDb from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { escapeHtml, generateNumericOtp } from "@/lib/security";
import { sendMail } from "@/lib/sendMail";
import User from "@/models/user.model";
import { NextRequest, NextResponse } from "next/server";

const GENERIC_SEND_RESPONSE = {
    success: true,
    message: "If an account exists with this email, a 6-digit verification code has been sent."
};

export async function POST(req: NextRequest) {
    try {
        const ip = getClientIp(req);
        const rl = checkRateLimit(`forgot-send:${ip}`, 5, 15 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many password reset requests. Please try again later." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const email = typeof body?.email === "string" ? body.email.toLowerCase().trim() : "";

        if (!email || !email.includes("@")) {
            return NextResponse.json(
                { message: "Please enter a valid email address." },
                { status: 400 }
            );
        }

        await connectDb();

        const resetOtp = generateNumericOtp(6);
        const resetOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

        // Store password-reset challenge separately from signup verification OTP
        const updatedUser = await User.findOneAndUpdate(
            { email },
            { $set: { resetOtp, resetOtpExpiresAt, resetOtpAttempts: 0 } },
            { new: true, projection: { name: 1, email: 1 } }
        ).lean();

        if (!updatedUser) {
            return NextResponse.json(GENERIC_SEND_RESPONSE, { status: 200 });
        }

        const safeName = escapeHtml(updatedUser.name || "there");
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
            .otp-box { background: #fef2f2; border-radius: 12px; padding: 18px; text-align: center; margin: 24px 0; border: 1px dashed #f87171; }
            .otp-code { font-size: 36px; font-family: monospace; font-weight: 800; letter-spacing: 8px; color: #b91c1c; margin: 0; }
            .footer { font-size: 12px; color: #6b7280; text-align: center; margin-top: 24px; }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="header">
              <div class="logo">MY RIDE</div>
              <p style="color: #4b5563; font-size: 14px; margin-top: 4px;">Smart Vehicle Booking & Mobility</p>
            </div>
            <h2 style="color: #111827; font-size: 20px; margin-bottom: 8px;">Reset Your Password</h2>
            <p style="color: #4b5563; font-size: 14px; line-height: 1.5;">
              Hi <strong>${safeName}</strong>,<br/>
              We received a request to reset your password for your MY RIDE account. Use the one-time verification code below to proceed:
            </p>
            <div class="otp-box">
              <div class="otp-code">${resetOtp}</div>
            </div>
            <p style="color: #6b7280; font-size: 13px; line-height: 1.5;">
              This code is valid for <strong>10 minutes</strong>. If you did not request this password reset, please ignore this email or contact support.
            </p>
            <div class="footer">
              &copy; ${new Date().getFullYear()} MY RIDE. All rights reserved.
            </div>
          </div>
        </body>
        </html>
        `;

        await sendMail(
            email,
            `${resetOtp} is your MY RIDE password reset code`,
            emailHtml
        );

        return NextResponse.json(GENERIC_SEND_RESPONSE, { status: 200 });

    } catch (error: any) {
        console.error("Error in forgot-password/send-otp:", error);
        return NextResponse.json(
            { message: "Failed to send reset code. Please try again." },
            { status: 500 }
        );
    }
}
