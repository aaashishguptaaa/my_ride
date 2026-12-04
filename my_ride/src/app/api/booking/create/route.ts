import { emitSocketEvent, isValidObjectId, requireAuthUser } from "@/lib/authGuard";
import { checkRateLimit } from "@/lib/rateLimit";
import { computeServerFare, isValidCoordinates } from "@/lib/security";
import Booking from "@/models/booking.model";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const rl = checkRateLimit(`booking-create:${String(user._id)}`, 15, 5 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many booking requests. Please wait a moment." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const {
            driverId,
            vehicleId,
            pickUpAddress,
            dropAddress,
            pickUpLocation,
            dropLocation,
            mobileNumber,
        } = body || {};

        if (
            !isValidObjectId(driverId) ||
            !isValidObjectId(vehicleId) ||
            typeof pickUpAddress !== "string" ||
            !pickUpAddress.trim() ||
            typeof dropAddress !== "string" ||
            !dropAddress.trim() ||
            !isValidCoordinates(pickUpLocation?.coordinates) ||
            !isValidCoordinates(dropLocation?.coordinates)
        ) {
            return NextResponse.json(
                { message: "Missing or invalid booking details" },
                { status: 400 }
            );
        }

        if (driverId.toLowerCase() === String(user._id).toLowerCase()) {
            return NextResponse.json(
                { message: "You cannot book your own vehicle" },
                { status: 400 }
            );
        }

        const [driver, vehicle, existing] = await Promise.all([
            User.findById(driverId)
                .select("_id role partnerStatus mobileNumber")
                .lean(),
            Vehicle.findById(vehicleId)
                .select("_id owner baseFare pricePerKM status isActive")
                .lean(),
            Booking.findOne({
                user: user._id,
                bookingStatus: {
                    $in: ["requested", "awaiting_payment", "confirmed", "started"]
                }
            }).select("-pickUpOtp -dropOtp").lean()
        ]);

        if (!driver || String(driver._id) === String(user._id) || driver.role !== "partner" || driver.partnerStatus !== "approved") {
            return NextResponse.json(
                { message: "Selected driver is not available" },
                { status: 400 }
            );
        }

        if (
            !vehicle ||
            vehicle.status !== "approved" ||
            !vehicle.isActive ||
            String(vehicle.owner) !== String(driver._id)
        ) {
            return NextResponse.json(
                { message: "Selected vehicle is not available" },
                { status: 400 }
            );
        }

        if (existing) {
            return NextResponse.json(existing, { status: 200 });
        }

        // Zero-trust server-side fare computation from verified coordinates + DB pricing
        const { fare } = await computeServerFare(
            vehicle.baseFare,
            vehicle.pricePerKM,
            pickUpLocation.coordinates,
            dropLocation.coordinates
        );

        const safeMobile =
            typeof mobileNumber === "string" && mobileNumber.trim()
                ? mobileNumber.trim().slice(0, 20)
                : user.mobileNumber || "";

        const booking = await Booking.create({
            user: user._id,
            driver: driver._id,
            vehicle: vehicle._id,
            pickUpAddress: pickUpAddress.trim().slice(0, 500),
            dropAddress: dropAddress.trim().slice(0, 500),
            pickUpLocation: {
                type: "Point",
                coordinates: pickUpLocation.coordinates
            },
            dropLocation: {
                type: "Point",
                coordinates: dropLocation.coordinates
            },
            fare,
            userMobileNumber: safeMobile,
            driverMobileNumber: driver.mobileNumber || "",
            bookingStatus: "requested"
        });

        emitSocketEvent({
            event: "new-booking",
            userId: String(driver._id),
            data: booking
        });

        return NextResponse.json(booking, { status: 200 });

    } catch (error) {
        console.error("Booking create error:", error);
        return NextResponse.json(
            { message: "Failed to create booking" },
            { status: 500 }
        );
    }
}
