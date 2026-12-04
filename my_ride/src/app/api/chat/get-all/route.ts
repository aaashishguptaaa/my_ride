import { isValidObjectId, requireAuthUser } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import ChatMessage from "@/models/chatMessage.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const body = await req.json();
        const bookingId = body?.bookingId;
        if (!isValidObjectId(bookingId)) {
            return NextResponse.json({ message: "Invalid booking ID" }, { status: 400 });
        }

        const booking = await Booking.findById(bookingId).select("user driver").lean();
        if (!booking) {
            return NextResponse.json({ message: "Booking not found" }, { status: 404 });
        }

        const uid = String(user._id);
        if (String(booking.user) !== uid && String(booking.driver) !== uid) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        const msgs = await ChatMessage.find({ bookingId })
            .sort({ createdAt: 1 })
            .lean();

        return NextResponse.json(msgs, { status: 200 });
    } catch (error) {
        console.error("get all messages error:", error);
        return NextResponse.json(
            { message: "Failed to load messages" },
            { status: 500 }
        );
    }
}
