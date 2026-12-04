import { requireAuthUser } from "@/lib/authGuard";
import Vehicle from "@/models/vehicle.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        if (user.role === "admin") {
            return NextResponse.json(
                { message: "Admin accounts cannot switch roles via this endpoint" },
                { status: 403 }
            );
        }

        const body = await req.json();
        const targetRole = body?.targetRole;

        if (targetRole !== "user" && targetRole !== "partner") {
            return NextResponse.json(
                { message: "Invalid target role specified" },
                { status: 400 }
            );
        }

        const vehicle = await Vehicle.findOne({ owner: user._id }).select("_id").lean();
        const hasCompletedOnboarding =
            user.partnerStatus === "approved" ||
            (typeof user.partnerOnBoardingSteps === "number" && user.partnerOnBoardingSteps >= 4) ||
            Boolean(vehicle);

        user.role = targetRole;
        await user.save();

        if (targetRole === "user") {
            return NextResponse.json({
                success: true,
                message: "Switched to Passenger mode",
                role: "user",
                user,
                hasRiderProfile: hasCompletedOnboarding,
                redirectUrl: "/"
            }, { status: 200 });
        }

        return NextResponse.json({
            success: true,
            message: hasCompletedOnboarding
                ? "Welcome back to Rider mode!"
                : "Switched to Rider mode. Please complete vehicle onboarding.",
            role: "partner",
            user,
            hasRiderProfile: hasCompletedOnboarding,
            redirectUrl: hasCompletedOnboarding ? "/" : "/partner/onboarding/vehicle"
        }, { status: 200 });

    } catch (error: any) {
        console.error("switch-role route error:", error);
        return NextResponse.json(
            { message: "Failed to switch role" },
            { status: 500 }
        );
    }
}
