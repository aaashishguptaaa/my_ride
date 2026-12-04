import { requireAuthUser } from "@/lib/authGuard";
import { signSocketToken } from "@/lib/socketToken";
import { NextResponse } from "next/server";

export async function GET() {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const token = signSocketToken(String(user._id), user.role, 3600);
        return NextResponse.json({ token }, { status: 200 });
    } catch (error) {
        console.error("socket token error:", error);
        return NextResponse.json(
            { message: "Failed to issue socket token" },
            { status: 500 }
        );
    }
}
