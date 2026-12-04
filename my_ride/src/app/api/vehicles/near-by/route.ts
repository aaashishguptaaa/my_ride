import connectDb from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import { NextRequest, NextResponse } from "next/server";

const ALLOWED_VEHICLE_TYPES = new Set([
    "bike",
    "car",
    "loading",
    "truck",
    "auto"
]);

export async function POST(req: NextRequest) {
    try {
        const ip = getClientIp(req);
        const rl = checkRateLimit(`nearby:${ip}`, 60, 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many search requests. Please slow down." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        await connectDb();
        const body = await req.json();
        const rawLat = body?.latitude;
        const rawLon = body?.longitude;
        const isScalarCoord = (val: unknown): val is number | string =>
            typeof val === "number" || (typeof val === "string" && val.trim() !== "");

        if (!isScalarCoord(rawLat) || !isScalarCoord(rawLon)) {
            return NextResponse.json(
                { message: "Valid coordinates are required" },
                { status: 400 }
            );
        }

        const latitude = Number(rawLat);
        const longitude = Number(rawLon);
        const vehicleType = typeof body?.vehicleType === "string" ? body.vehicleType : "";

        if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            latitude < -90 ||
            latitude > 90 ||
            longitude < -180 ||
            longitude > 180
        ) {
            return NextResponse.json(
                { message: "Valid coordinates are required" },
                { status: 400 }
            );
        }

        if (!ALLOWED_VEHICLE_TYPES.has(vehicleType)) {
            return NextResponse.json(
                { message: "Invalid vehicle type" },
                { status: 400 }
            );
        }

        const partners = await User.find({
            role: "partner",
            partnerStatus: "approved",
            isOnline: true,
            location: {
                $near: {
                    $geometry: {
                        type: "Point",
                        coordinates: [longitude, latitude]
                    },
                    $maxDistance: 15000
                }
            }
        }).select("_id").lean();

        let partnerIds = partners.map(p => p._id);

        if (partnerIds.length === 0) {
            const fallbackPartners = await User.find({
                role: "partner",
                partnerStatus: "approved",
                isOnline: true
            }).select("_id").limit(10).lean();
            partnerIds = fallbackPartners.map(p => p._id);
        }

        if (partnerIds.length === 0) {
            return NextResponse.json([], { status: 200 });
        }

        const vehicles = await Vehicle.find({
            owner: { $in: partnerIds },
            type: vehicleType,
            status: "approved",
            isActive: true
        }).lean();

        return NextResponse.json(vehicles, { status: 200 });

    } catch (error) {
        console.error("near by vehicles error:", error);
        return NextResponse.json(
            { message: "Failed to fetch nearby vehicles" },
            { status: 500 }
        );
    }
}
