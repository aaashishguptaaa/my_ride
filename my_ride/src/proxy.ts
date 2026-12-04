import { NextRequest, NextResponse } from "next/server";
import { auth } from "./auth";

const PUBLIC_ROUTES = ["/"];

export async function proxy(req: NextRequest) {
    const { pathname } = req.nextUrl;
    if (
        pathname.startsWith("/_next") ||
        pathname.startsWith("/favicon.ico") ||
        /\.(png|jpg|jpeg|gif|svg|webp|ico)$/i.test(pathname)
    ) {
        return NextResponse.next();
    }

    if (PUBLIC_ROUTES.includes(pathname)) {
        return NextResponse.next();
    }
    if (pathname.startsWith("/api/auth") || pathname.startsWith("/api/vehicles/near-by")) {
        return NextResponse.next();
    }

    const session = await auth();
    const role = session?.user?.role;

    if (pathname.startsWith("/api")) {
        if (!session || !session.user) {
            return NextResponse.json({ message: "unauthorized" }, { status: 401 });
        }
        if (pathname.startsWith("/api/admin") && role !== "admin") {
            return NextResponse.json({ message: "forbidden" }, { status: 403 });
        }
        if (
            pathname.startsWith("/api/partner") &&
            !pathname.startsWith("/api/partner/onboarding") &&
            role !== "partner"
        ) {
            return NextResponse.json({ message: "forbidden" }, { status: 403 });
        }
        return NextResponse.next();
    }

    if (!session) {
        return NextResponse.redirect(new URL("/", req.url));
    }

    if (pathname.startsWith("/admin") && role !== "admin") {
        return NextResponse.redirect(new URL("/", req.url));
    }
    if (pathname.startsWith("/partner")) {
        if (pathname.startsWith("/partner/onboarding")) {
            return NextResponse.next();
        }
        if (role !== "partner") {
            return NextResponse.redirect(new URL("/", req.url));
        }
    }

    return NextResponse.next();
}

export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"]
};
