import { auth } from "@/auth";
import connectDb from "@/lib/db";
import User, { IUser } from "@/models/user.model";
import axios from "axios";
import mongoose from "mongoose";
import { NextResponse } from "next/server";

export type UserRole = "user" | "partner" | "admin";

export const SAFE_USER_PROJECTION =
  "-password -otp -otpExpiresAt -otpAttempts -resetOtp -resetOtpExpiresAt -resetOtpAttempts";

export function isValidObjectId(id: unknown): id is string {
  return typeof id === "string" && mongoose.Types.ObjectId.isValid(id);
}

/**
 * Resolve the authenticated database user (without password/OTP fields).
 */
export async function requireAuthUser(): Promise<
  | { user: IUser; errorResponse?: undefined }
  | { user?: undefined; errorResponse: NextResponse }
> {
  await connectDb();
  const session = await auth();
  if (!session?.user?.email) {
    return {
      errorResponse: NextResponse.json(
        { message: "Unauthorized" },
        { status: 401 }
      ),
    };
  }

  const user = await User.findOne({ email: session.user.email.toLowerCase().trim() })
    .select(SAFE_USER_PROJECTION);

  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { message: "User not found" },
        { status: 401 }
      ),
    };
  }

  return { user };
}

/**
 * Enforce role-based access control (and optional approved partner status).
 */
export async function requireRole(
  allowedRoles: UserRole[],
  options?: { approvedPartnerOnly?: boolean }
): Promise<
  | { user: IUser; errorResponse?: undefined }
  | { user?: undefined; errorResponse: NextResponse }
> {
  const res = await requireAuthUser();
  if (res.errorResponse) return res;

  const { user } = res;
  if (!allowedRoles.includes(user.role)) {
    return {
      errorResponse: NextResponse.json(
        { message: "Forbidden: insufficient permissions" },
        { status: 403 }
      ),
    };
  }

  if (
    options?.approvedPartnerOnly &&
    user.role === "partner" &&
    user.partnerStatus !== "approved"
  ) {
    return {
      errorResponse: NextResponse.json(
        { message: "Partner verification is pending approval" },
        { status: 403 }
      ),
    };
  }

  return { user };
}

/**
 * Emit a real-time Socket.IO event via the persistent socketServer /emit endpoint
 * authenticated with SOCKET_INTERNAL_SECRET.
 */
export async function emitSocketEvent(payload: {
  event: string;
  userId?: string;
  roomId?: string;
  broadcast?: boolean;
  data: unknown;
}): Promise<void> {
  const socketUrl = process.env.NEXT_PUBLIC_SOCKET_SERVER_URL;
  if (!socketUrl) return;

  const secret = process.env.SOCKET_INTERNAL_SECRET || "";
  try {
    await axios.post(`${socketUrl}/emit`, payload, {
      headers: secret ? { "x-socket-secret": secret } : undefined,
      timeout: 4000,
    });
  } catch (err: any) {
    console.error("Socket emit error:", err?.message || "unknown error");
  }
}
