import { requireRole } from "@/lib/authGuard";
import {
    deleteCloudinaryAsset,
    uploadAssetOnCloudinary,
    type UploadedAsset
} from "@/lib/cloudinary";
import { IMAGE_MIME_TYPES, validateUploadFile } from "@/lib/security";
import User from "@/models/user.model";
import Vehicle from "@/models/vehicle.model";
import mongoose from "mongoose";
import { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
    let uploadedImageAsset: UploadedAsset | null = null;
    let committed = false;
    let dbSession: mongoose.ClientSession | null = null;
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const partner = authRes.user;

        const existingVehicle = await Vehicle.findOne({ owner: partner._id });
        if (!existingVehicle) {
            return Response.json({ message: "Vehicle not found" }, { status: 404 });
        }

        const formData = await req.formData();
        const image = formData.get("image") as File | null;
        const baseFareRaw = formData.get("baseFare");
        const pricePerKMRaw = formData.get("pricePerKM");
        const waitingChargeRaw = formData.get("waitingCharge");

        let updated = false;
        let nextBaseFare: number | undefined;
        let nextWaitingCharge: number | undefined;
        let nextPricePerKM: number | undefined;

        // Validate all fare fields BEFORE uploading any image to Cloudinary
        if (baseFareRaw !== null && String(baseFareRaw).trim() !== "") {
            const val = Number(baseFareRaw);
            if (!Number.isFinite(val) || val <= 0 || val > 50000) {
                return Response.json({ message: "Base fare must be a positive number" }, { status: 400 });
            }
            nextBaseFare = val;
            updated = true;
        }

        if (waitingChargeRaw !== null && String(waitingChargeRaw).trim() !== "") {
            const val = Number(waitingChargeRaw);
            if (!Number.isFinite(val) || val < 0 || val > 5000) {
                return Response.json({ message: "Waiting charge must be zero or positive" }, { status: 400 });
            }
            nextWaitingCharge = val;
            updated = true;
        }

        if (pricePerKMRaw !== null && String(pricePerKMRaw).trim() !== "") {
            const val = Number(pricePerKMRaw);
            if (!Number.isFinite(val) || val <= 0 || val > 5000) {
                return Response.json({ message: "Price per KM must be a positive number" }, { status: 400 });
            }
            nextPricePerKM = val;
            updated = true;
        }

        if (image && image.size > 0) {
            const check = await validateUploadFile(image, IMAGE_MIME_TYPES, 5 * 1024 * 1024);
            if (!check.valid) {
                return Response.json({ message: `Vehicle image: ${check.message}` }, { status: 400 });
            }
            updated = true;
        }

        if (!updated) {
            return Response.json({ message: "Nothing to update" }, { status: 400 });
        }

        if (image && image.size > 0) {
            uploadedImageAsset = await uploadAssetOnCloudinary(image);
            if (!uploadedImageAsset) {
                return Response.json({ message: "Failed to upload vehicle image" }, { status: 500 });
            }
        }

        dbSession = await mongoose.startSession();
        const session = dbSession;

        const foundVehicle = await session.withTransaction(async () => {
            const txVehicle = await Vehicle.findOne({ owner: partner._id }).session(session);
            if (!txVehicle) {
                return false;
            }
            const txPartner = await User.findById(partner._id).session(session);
            if (!txPartner) {
                throw new Error("Partner account not found");
            }

            if (nextBaseFare !== undefined) txVehicle.baseFare = nextBaseFare;
            if (nextWaitingCharge !== undefined) txVehicle.waitingCharge = nextWaitingCharge;
            if (nextPricePerKM !== undefined) txVehicle.pricePerKM = nextPricePerKM;
            if (uploadedImageAsset) txVehicle.imageUrl = uploadedImageAsset.url;

            txVehicle.status = "pending";
            txVehicle.rejectionReason = undefined;
            await txVehicle.save({ session });

            txPartner.partnerOnBoardingSteps = 6;
            await txPartner.save({ session });

            return true;
        });

        committed = true;

        if (!foundVehicle) {
            if (uploadedImageAsset) {
                await deleteCloudinaryAsset(uploadedImageAsset.publicId, uploadedImageAsset.resourceType);
            }
            return Response.json({ message: "Vehicle not found" }, { status: 404 });
        }

        return Response.json({ message: "Pricing submitted" }, { status: 200 });

    } catch (error) {
        if (!committed && uploadedImageAsset) {
            await deleteCloudinaryAsset(uploadedImageAsset.publicId, uploadedImageAsset.resourceType);
        }
        console.error("pricing error:", error);
        return Response.json({ message: "Failed to submit pricing" }, { status: 500 });
    } finally {
        if (dbSession) {
            await dbSession.endSession();
        }
    }
}

export async function GET() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const partner = authRes.user;

        const vehicle = await Vehicle.findOne({ owner: partner._id }).lean();
        if (!vehicle) {
            return Response.json({ message: "Vehicle not found" }, { status: 404 });
        }

        return Response.json(vehicle, { status: 200 });
    } catch (error) {
        console.error("pricingGetError:", error);
        return Response.json({ message: "Failed to fetch pricing" }, { status: 500 });
    }
}
