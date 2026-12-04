import { requireAuthUser } from "@/lib/authGuard";
import PartnerBank from "@/models/partnerBank.model";
import { NextRequest } from "next/server";

const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        if (user.role === "admin") {
            return Response.json({ message: "Forbidden" }, { status: 403 });
        }

        const body = await req.json();
        const accountHolder = typeof body?.accountHolder === "string" ? body.accountHolder.trim() : "";
        const accountNumber = typeof body?.accountNumber === "string" ? body.accountNumber.trim() : "";
        const ifsc = typeof body?.ifsc === "string" ? body.ifsc.trim().toUpperCase() : "";
        const upi = typeof body?.upi === "string" ? body.upi.trim() : "";
        const mobileNumber = typeof body?.mobileNumber === "string" ? body.mobileNumber.trim() : "";

        if (
            !accountHolder ||
            accountHolder.length < 3 ||
            accountHolder.length > 100 ||
            !accountNumber ||
            accountNumber.length < 9 ||
            accountNumber.length > 30 ||
            upi.length > 100 ||
            !IFSC_REGEX.test(ifsc) ||
            !/^\d{10}$/.test(mobileNumber)
        ) {
            return Response.json({ message: "Please provide valid bank and mobile details" }, { status: 400 });
        }

        const partnerBank = await PartnerBank.findOneAndUpdate(
            { owner: user._id },
            {
                accountHolder,
                accountNumber,
                ifsc,
                upi,
                status: "added"
            },
            { upsert: true, new: true }
        );

        user.mobileNumber = mobileNumber;
        user.partnerOnBoardingSteps = 3;
        user.partnerStatus = "pending";
        await user.save();

        return Response.json(partnerBank, { status: 201 });
    } catch (error) {
        console.error("partner bank error:", error);
        return Response.json(
            { message: "Failed to save bank details" },
            { status: 500 }
        );
    }
}

export async function GET() {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const partnerBank = await PartnerBank.findOne({ owner: user._id }).lean();
        if (partnerBank) {
            return Response.json({ mobileNumber: user.mobileNumber, partnerBank }, { status: 200 });
        }
        return Response.json({ message: "Bank details not found" }, { status: 404 });
    } catch (error) {
        console.error("get partner bank error:", error);
        return Response.json(
            { message: "Failed to fetch bank details" },
            { status: 500 }
        );
    }
}
