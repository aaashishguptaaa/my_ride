import { emitSocketEvent, requireRole } from "@/lib/authGuard";
import { NextRequest, NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const partner = authRes.user;

        return NextResponse.json({
            isOnline: Boolean(partner.isOnline),
            partnerStatus: partner.partnerStatus
        }, { status: 200 });
    } catch (error: any) {
        console.error("GET /api/partner/status error:", error);
        return NextResponse.json(
            { message: "Failed to get partner status" },
            { status: 500 }
        );
    }
}

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireRole(["partner"]);
        if (authRes.errorResponse) return authRes.errorResponse;
        const partner = authRes.user;

        const body = await req.json();
        if (typeof body?.isOnline !== "boolean") {
            return NextResponse.json(
                { message: "isOnline must be a boolean" },
                { status: 400 }
            );
        }

        if (body.isOnline && partner.partnerStatus !== "approved") {
            return NextResponse.json(
                { message: "Complete partner verification before going online" },
                { status: 403 }
            );
        }

        partner.isOnline = body.isOnline;
        await partner.save();

        emitSocketEvent({
            event: "driver-online-status",
            userId: String(partner._id),
            data: { driverId: partner._id, isOnline: partner.isOnline }
        });

        return NextResponse.json({
            success: true,
            isOnline: partner.isOnline,
            message: partner.isOnline
                ? "You are now ONLINE and visible to passengers."
                : "You are now OFFLINE."
        }, { status: 200 });

    } catch (error: any) {
        console.error("POST /api/partner/status error:", error);
        return NextResponse.json(
            { message: "Failed to update partner status" },
            { status: 500 }
        );
    }
}
