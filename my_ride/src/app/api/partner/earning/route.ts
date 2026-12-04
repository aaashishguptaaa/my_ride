import { requireRole } from "@/lib/authGuard";
import Booking from "@/models/booking.model";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const driver = authRes.user;

        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

        const bookings = await Booking.find({
            driver: driver._id,
            paymentStatus: "paid",
            createdAt: { $gte: sevenDaysAgo }
        }).select("partnerAmount createdAt").lean();

        const earningMap: Record<string, number> = {};

        bookings.forEach(b => {
            if (!b.createdAt) return;
            const date = new Date(b.createdAt).toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short"
            });

            earningMap[date] = (earningMap[date] || 0) + (b.partnerAmount || 0);
        });

        const earnings = Object.entries(earningMap).map(([date, earnings]) => ({
            date,
            earnings
        }));

        return NextResponse.json(earnings, { status: 200 });
    } catch (error) {
        console.error("partner earning error:", error);
        return NextResponse.json(
            { message: "Failed to fetch partner earnings" },
            { status: 500 }
        );
    }
}
