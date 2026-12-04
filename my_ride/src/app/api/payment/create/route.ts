import { isValidObjectId, requireAuthUser } from "@/lib/authGuard";
import { checkRateLimit } from "@/lib/rateLimit";
import razorpay from "@/lib/razorpay";
import Booking from "@/models/booking.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const authRes = await requireAuthUser();
        if (authRes.errorResponse) return authRes.errorResponse;
        const user = authRes.user;

        const rl = checkRateLimit(`payment-create:${String(user._id)}`, 15, 5 * 60 * 1000);
        if (!rl.allowed) {
            return NextResponse.json(
                { message: "Too many payment attempts. Please wait a moment." },
                { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
            );
        }

        const body = await req.json();
        const bookingId = body?.bookingId;
        if (!isValidObjectId(bookingId)) {
            return NextResponse.json({ message: "Invalid booking ID" }, { status: 400 });
        }

        const booking = await Booking.findById(bookingId);
        if (!booking) {
            return NextResponse.json({ message: "Booking not found." }, { status: 404 });
        }

        if (String(booking.user) !== String(user._id)) {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        if (booking.paymentStatus === "paid") {
            return NextResponse.json(
                { message: "Booking is already paid" },
                { status: 400 }
            );
        }

        if (!["idle", "requested", "awaiting_payment", "confirmed", "started"].includes(booking.bookingStatus)) {
            return NextResponse.json(
                { message: "Cannot create payment for this booking status" },
                { status: 400 }
            );
        }

        const expectedAmountPaise = Math.round(booking.fare * 100);
        const receiptId = booking._id.toString();

        type RazorpayOrderLike = {
            id: string;
            status: string;
            amount: number | string;
            amount_paid?: number | string;
        };

        const handleExistingOrder = async (existingOrder: RazorpayOrderLike) => {
            if (existingOrder.status === "paid") {
                if (Number(existingOrder.amount_paid ?? existingOrder.amount) >= expectedAmountPaise) {
                    const adminCommission = booking.fare * 0.10;
                    const partnerAmount = booking.fare - adminCommission;
                    const transitionFilter = {
                        _id: booking._id,
                        user: user._id,
                        paymentStatus: { $ne: "paid" }
                    };
                    let synced = await Booking.findOneAndUpdate(
                        {
                            ...transitionFilter,
                            bookingStatus: { $in: ["awaiting_payment", "requested", "idle"] }
                        },
                        {
                            $set: {
                                razorpayOrderId: existingOrder.id,
                                paymentStatus: "paid",
                                adminCommission,
                                partnerAmount,
                                bookingStatus: "confirmed"
                            }
                        }
                    );
                    if (!synced) {
                        synced = await Booking.findOneAndUpdate(
                            transitionFilter,
                            {
                                $set: {
                                    razorpayOrderId: existingOrder.id,
                                    paymentStatus: "paid",
                                    adminCommission,
                                    partnerAmount
                                }
                            }
                        );
                    }
                    return NextResponse.json(
                        { message: "Payment already captured for this booking", alreadyPaid: true },
                        { status: 409 }
                    );
                }
                return NextResponse.json(
                    { message: "Existing payment order has a different captured amount" },
                    { status: 409 }
                );
            }

            if (Number(existingOrder.amount) !== expectedAmountPaise) {
                return NextResponse.json(
                    { message: "Existing payment order amount mismatch" },
                    { status: 409 }
                );
            }

            let needsSave = false;
            if (booking.razorpayOrderId !== existingOrder.id) {
                booking.razorpayOrderId = existingOrder.id;
                needsSave = true;
            }
            if (booking.bookingStatus === "idle" || booking.bookingStatus === "requested") {
                booking.bookingStatus = "awaiting_payment";
                needsSave = true;
            }
            if (needsSave) {
                await booking.save();
            }

            return NextResponse.json(
                {
                    orderId: existingOrder.id,
                    amount: existingOrder.amount
                },
                { status: 200 }
            );
        };

        // Reuse existing Razorpay order if checkout is retried
        if (booking.razorpayOrderId) {
            let existingOrder;
            try {
                existingOrder = await razorpay.orders.fetch(booking.razorpayOrderId);
            } catch (fetchErr) {
                console.error("razorpay order fetch error:", fetchErr);
                return NextResponse.json(
                    { message: "Unable to verify existing payment order. Please retry." },
                    { status: 502 }
                );
            }
            if (existingOrder) {
                return await handleExistingOrder(existingOrder);
            }
        }

        // Recover any previously created unsaved order with the same receipt before creating a new one
        try {
            const existingByReceipt = await razorpay.orders.all({
                receipt: receiptId,
                count: 1
            });
            const recoveredOrder = existingByReceipt?.items?.[0];
            if (recoveredOrder) {
                return await handleExistingOrder(recoveredOrder);
            }
        } catch (lookupErr) {
            console.error("razorpay receipt lookup error:", lookupErr);
            return NextResponse.json(
                { message: "Unable to verify payment state. Please retry." },
                { status: 502 }
            );
        }

        let order;
        try {
            order = await razorpay.orders.create({
                amount: expectedAmountPaise,
                currency: "INR",
                receipt: receiptId
            });
        } catch (createErr) {
            try {
                const retryLookup = await razorpay.orders.all({
                    receipt: receiptId,
                    count: 1
                });
                const recoveredOrder = retryLookup?.items?.[0];
                if (recoveredOrder) {
                    return await handleExistingOrder(recoveredOrder);
                }
            } catch {
                // ignore secondary lookup failure and report createErr
            }
            throw createErr;
        }

        booking.razorpayOrderId = order.id;
        if (booking.bookingStatus === "idle" || booking.bookingStatus === "requested") {
            booking.bookingStatus = "awaiting_payment";
        }
        await booking.save();

        return NextResponse.json(
            {
                orderId: order.id,
                amount: order.amount
            },
            { status: 200 }
        );

    } catch (error) {
        console.error("payment create error:", error);
        return NextResponse.json(
            { message: "Failed to initiate payment" },
            { status: 500 }
        );
    }
}
