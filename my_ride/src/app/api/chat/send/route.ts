import { isValidObjectId, requireAuthUser } from "@/lib/authGuard";
import { checkRateLimit } from "@/lib/rateLimit";
import Booking from "@/models/booking.model";
import ChatMessage from "@/models/chatMessage.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const rl = checkRateLimit(`chat-send:${String(user._id)}`, 40, 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Sending messages too fast." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const bookingId = body?.bookingId;
        const text = typeof body?.text === "string" ? body.text.trim() : "";

        if (!isValidObjectId(bookingId) || !text || text.length > 1000) {
            return NextResponse.json({ message: "Invalid message payload" }, { status: 400 });
        }

        const booking = await Booking.findById(bookingId).select("user driver bookingStatus").lean();
        if (!booking) {
            return NextResponse.json({ message: "Booking not found" }, { status: 404 });
        }

        const uid = String(user._id);
        const isUser = String(booking.user) === uid;
        const isDriver = String(booking.driver) === uid;
        if (!isUser && !isDriver) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        const sender = isDriver ? "driver" : "user";
        const msg = await ChatMessage.create({
            bookingId,
            sender,
            text
        });

        return NextResponse.json(msg, { status: 200 });
    } catch (error) {
        console.error("send message error:", error);
        return NextResponse.json(
            { message: "Failed to send message" },
            { status: 500 }
        );
    }
}
