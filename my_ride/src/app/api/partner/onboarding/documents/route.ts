import { requireAuthUser } from "@/lib/authGuard";
import {
    deleteCloudinaryAsset,
    uploadAssetOnCloudinary,
    type UploadedAsset
} from "@/lib/cloudinary";
import { DOC_MIME_TYPES, validateUploadFile } from "@/lib/security";
import PartnerDocs from "@/models/partnerDocs.model";
import User from "@/models/user.model";
import mongoose from "mongoose";
import { NextRequest } from "next/server";

export async function POST(req: NextRequest) {
    const uploadedAssets: UploadedAsset[] = [];
    let committed = false;
    let dbSession: mongoose.ClientSession | null = null;
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        if (user.role === "admin") {
            return Response.json({ message: "Forbidden" }, { status: 403 });
        }

        const formdata = await req.formData();
        const aadhar = formdata.get("aadhar") as Blob | null;
        const license = formdata.get("license") as Blob | null;
        const rc = formdata.get("rc") as Blob | null;

        if (!aadhar || !license || !rc) {
            return Response.json({ message: "All documents are required" }, { status: 400 });
        }

        for (const [label, file] of [
            ["Aadhaar", aadhar],
            ["Driving License", license],
            ["Vehicle RC", rc]
        ] as const) {
            const check = await validateUploadFile(file, DOC_MIME_TYPES, 5 * 1024 * 1024);
            if (!check.valid) {
                return Response.json(
                    { message: `${label}: ${check.message}` },
                    { status: 400 }
                );
            }
        }

        const [aadharAsset, licenseAsset, rcAsset] = await Promise.all([
            uploadAssetOnCloudinary(aadhar).catch(() => null),
            uploadAssetOnCloudinary(license).catch(() => null),
            uploadAssetOnCloudinary(rc).catch(() => null)
        ]);

        if (aadharAsset) uploadedAssets.push(aadharAsset);
        if (licenseAsset) uploadedAssets.push(licenseAsset);
        if (rcAsset) uploadedAssets.push(rcAsset);

        if (!aadharAsset || !licenseAsset || !rcAsset) {
            await Promise.allSettled(
                uploadedAssets.map((a) => deleteCloudinaryAsset(a.publicId, a.resourceType))
            );
            return Response.json(
                { message: "Document upload failed. Please try again." },
                { status: 500 }
            );
        }

        dbSession = await mongoose.startSession();
        const session = dbSession;

        const partnerDocs = await session.withTransaction(async () => {
            const docs = await PartnerDocs.findOneAndUpdate(
                { owner: user._id },
                {
                    $set: {
                        status: "pending",
                        aadharUrl: aadharAsset.url,
                        licenseUrl: licenseAsset.url,
                        rcUrl: rcAsset.url
                    }
                },
                { upsert: true, new: true, session }
            );

            const dbUser = await User.findById(user._id).session(session);
            if (!dbUser) {
                throw new Error("Partner account not found");
            }
            if (dbUser.partnerOnBoardingSteps < 2) {
                dbUser.partnerOnBoardingSteps = 2;
            } else {
                dbUser.partnerOnBoardingSteps = 3;
            }
            dbUser.partnerStatus = "pending";
            await dbUser.save({ session });

            return docs;
        });

        committed = true;
        return Response.json(partnerDocs, { status: 201 });
    } catch (error) {
        if (!committed && uploadedAssets.length > 0) {
            await Promise.allSettled(
                uploadedAssets.map((a) => deleteCloudinaryAsset(a.publicId, a.resourceType))
            );
        }
        console.error("partner docs error:", error);
        return Response.json(
            { message: "Failed to upload partner documents" },
            { status: 500 }
        );
    } finally {
        if (dbSession) {
            await dbSession.endSession();
        }
    }
}
