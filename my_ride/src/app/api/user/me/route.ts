import { requireAuthUser } from "@/lib/authGuard";

export async function GET() {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        return Response.json(authRes.user, { status: 200 });
    } catch (error) {
        console.error("get me error:", error);
        return Response.json(
            { message: "Failed to fetch user profile" },
            { status: 500 }
        );
    }
}
