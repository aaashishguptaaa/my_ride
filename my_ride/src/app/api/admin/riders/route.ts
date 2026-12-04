import { requireRole } from "@/lib/authGuard";
import { escapeRegex } from "@/lib/security";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
    try {
        const authRes = await requireRole(["admin"]);
        if (authRes.errorResponse) return authRes.errorResponse;

        const { searchParams } = new URL(req.url);
        const rawSearch = (searchParams.get("q") || "").trim().slice(0, 100);

        const query: any = { role: "user" };
        if (rawSearch) {
            const safeSearch = escapeRegex(rawSearch);
            query.$or = [
                { name: { $regex: safeSearch, $options: "i" } },
                { email: { $regex: safeSearch, $options: "i" } },
                { mobileNumber: { $regex: safeSearch, $options: "i" } }
            ];
        }

        const riders = await User.find(query)
            .select("_id name email mobileNumber createdAt")
            .sort({ createdAt: -1 })
            .lean();

        const riderIds = riders.map(r => r._id);
        const bookingStats = await Booking.aggregate([
            { $match: { user: { $in: riderIds } } },
            {
                $group: {
                    _id: "$user",
                    totalBookings: { $sum: 1 },
                    completedRides: {
                        $sum: { $cond: [{ $eq: ["$bookingStatus", "completed"] }, 1, 0] }
                    },
                    cancelledRides: {
                        $sum: { $cond: [{ $eq: ["$bookingStatus", "cancelled"] }, 1, 0] }
                    },
                    totalSpent: {
                        $sum: {
                            $cond: [{ $eq: ["$bookingStatus", "completed"] }, "$fare", 0]
                        }
                    },
                    lastRide: { $max: "$createdAt" }
                }
            }
        ]);

        const statsMap = new Map(bookingStats.map(s => [String(s._id), s]));

        const formattedRiders = riders.map(rider => {
            const stats = statsMap.get(String(rider._id)) || {
                totalBookings: 0,
                completedRides: 0,
                cancelledRides: 0,
                totalSpent: 0,
                lastRide: null
            };

            return {
                _id: rider._id,
                name: rider.name,
                email: rider.email,
                mobileNumber: rider.mobileNumber || "N/A",
                createdAt: rider.createdAt,
                totalBookings: stats.totalBookings,
                completedRides: stats.completedRides,
                cancelledRides: stats.cancelledRides,
                totalSpent: stats.totalSpent,
                lastRide: stats.lastRide
            };
        });

        const totalRiders = riders.length;
        const totalCompletedRidesAll = bookingStats.reduce((acc, curr) => acc + (curr.completedRides || 0), 0);
        const totalRevenue = bookingStats.reduce((acc, curr) => acc + (curr.totalSpent || 0), 0);

        return NextResponse.json({
            riders: formattedRiders,
            summary: {
                totalRiders,
                totalCompletedRides: totalCompletedRidesAll,
                totalRevenue
            }
        }, { status: 200 });

    } catch (error) {
        console.error("Admin riders API error:", error);
        return NextResponse.json({ message: "Failed to fetch riders directory" }, { status: 500 });
    }
}
