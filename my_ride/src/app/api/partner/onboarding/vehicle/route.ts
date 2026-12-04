import { requireAuthUser } from "@/lib/authGuard";
import Vehicle from "@/models/vehicle.model";
import mongoose from "mongoose";

const VEHICLE_REGEX = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,2}[0-9]{4}$/;
const ALLOWED_TYPES = new Set(["bike", "car", "loading", "truck", "auto"]);

export async function POST(req: Request) {
    const dbSession = await mongoose.startSession();
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        if (user.role === "admin") {
            return Response.json({ message: "Admins cannot register vehicles" }, { status: 403 });
        }

        const body = await req.json();
        const type = typeof body?.type === "string" ? body.type.trim() : "";
        const vehicleNumber = typeof body?.number === "string" ? body.number.trim().toUpperCase() : "";
        const vehicleModel = typeof body?.vehicleModel === "string" ? body.vehicleModel.trim() : "";

        if (!type || !vehicleNumber || !vehicleModel || vehicleModel.length > 100) {
            return Response.json({ message: "Missing or invalid vehicle details" }, { status: 400 });
        }

        if (!ALLOWED_TYPES.has(type)) {
            return Response.json({ message: "Invalid vehicle type" }, { status: 400 });
        }

        if (!VEHICLE_REGEX.test(vehicleNumber)) {
            return Response.json({ message: "Invalid Vehicle Number Format" }, { status: 400 });
        }

        let outcome: { status: number; body: unknown } = { status: 200, body: {} };

        await dbSession.withTransaction(async () => {
            const dbUser = await (await import("@/models/user.model")).default
                .findById(user._id)
                .session(dbSession);
            if (!dbUser) {
                outcome = { status: 404, body: { message: "User not found" } };
                return;
            }

            let vehicle = await Vehicle.findOne({ owner: dbUser._id }).session(dbSession);
            if (vehicle) {
                const duplicate = await Vehicle.findOne({
                    number: vehicleNumber,
                    owner: { $ne: dbUser._id }
                }).select("_id").session(dbSession).lean();
                if (duplicate) {
                    outcome = { status: 400, body: { message: "Vehicle already registered" } };
                    return;
                }

                vehicle.type = type as any;
                vehicle.number = vehicleNumber;
                vehicle.vehicleModel = vehicleModel;
                vehicle.status = "pending";
                await vehicle.save({ session: dbSession });

                if (dbUser.partnerOnBoardingSteps < 1) {
                    dbUser.partnerOnBoardingSteps = 1;
                } else if (dbUser.partnerOnBoardingSteps < 2) {
                    dbUser.partnerOnBoardingSteps = 2;
                } else {
                    dbUser.partnerOnBoardingSteps = 3;
                }
                dbUser.role = "partner";
                dbUser.partnerStatus = "pending";
                await dbUser.save({ session: dbSession });

                outcome = { status: 200, body: vehicle };
                return;
            }

            const duplicate = await Vehicle.findOne({ number: vehicleNumber })
                .select("_id")
                .session(dbSession)
                .lean();
            if (duplicate) {
                outcome = { status: 400, body: { message: "Vehicle already registered" } };
                return;
            }

            const created = await Vehicle.create(
                [
                    {
                        owner: dbUser._id,
                        type,
                        number: vehicleNumber,
                        vehicleModel
                    }
                ],
                { session: dbSession }
            );
            vehicle = created[0];

            if (dbUser.partnerOnBoardingSteps < 1) {
                dbUser.partnerOnBoardingSteps = 1;
            }
            dbUser.role = "partner";
            dbUser.partnerStatus = "pending";
            await dbUser.save({ session: dbSession });

            outcome = { status: 201, body: vehicle };
        });

        return Response.json(outcome.body, { status: outcome.status });

    } catch (error) {
        console.error("vehicle onboarding error:", error);
        return Response.json({ message: "Failed to save vehicle details" }, { status: 500 });
    } finally {
        await dbSession.endSession();
    }
}

export async function GET() {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const vehicle = await Vehicle.findOne({ owner: user._id }).lean();
        if (vehicle) {
            return Response.json(vehicle, { status: 200 });
        }
        return Response.json({ message: "Vehicle not found" }, { status: 404 });
    } catch (error) {
        console.error("get vehicle error:", error);
        return Response.json({ message: "Failed to fetch vehicle details" }, { status: 500 });
    }
}
