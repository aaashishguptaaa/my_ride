import express from "express"
import dotenv from "dotenv"
import mongoose from "mongoose"
import crypto from "crypto"
import cors from "cors"
import http from "http"
import { Server } from "socket.io"
import User from "./models/user.model.js"
import Booking from "./models/booking.model.js"

dotenv.config()

const port = process.env.PORT || 5000
const mongodbUrl = process.env.MONGODB_URL
const socketSecret = process.env.SOCKET_INTERNAL_SECRET

if (!socketSecret) {
    console.warn("[SECURITY WARNING] SOCKET_INTERNAL_SECRET is not set. /emit and socket handshakes will fail closed.")
}

const connectDb = async () => {
    try {
        await mongoose.connect(mongodbUrl)
        console.log("db connected")
    } catch (error) {
        console.log("db error")
    }
}

const allowedOrigins = process.env.NEXT_BASE_URL
    ? [process.env.NEXT_BASE_URL, "http://localhost:3000"]
    : ["http://localhost:3000"]

const app = express()
app.use(cors({
    origin: allowedOrigins,
    methods: ["GET", "POST"]
}))
app.use(express.json({ limit: "256kb" }))

const server = http.createServer(app)

const io = new Server(server, {
    cors: {
        origin: allowedOrigins,
        methods: ["GET", "POST"]
    }
})

function timingSafeEqualStr(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false
    const bufA = Buffer.from(a, "utf8")
    const bufB = Buffer.from(b, "utf8")
    if (bufA.length !== bufB.length) return false
    return crypto.timingSafeEqual(bufA, bufB)
}

function verifySocketToken(token) {
    if (!socketSecret || typeof token !== "string") return null
    const parts = token.split(".")
    if (parts.length !== 2) return null
    const [encoded, sig] = parts
    const expectedSig = crypto
        .createHmac("sha256", socketSecret)
        .update(encoded)
        .digest("base64url")
    if (!timingSafeEqualStr(sig, expectedSig)) return null
    try {
        const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
        if (!payload?.userId || !payload?.exp || payload.exp < Math.floor(Date.now() / 1000)) {
            return null
        }
        return payload
    } catch {
        return null
    }
}

function isValidCoord(lat, lon) {
    return (
        typeof lat === "number" &&
        typeof lon === "number" &&
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        lat >= -90 &&
        lat <= 90 &&
        lon >= -180 &&
        lon <= 180
    )
}

// Health check
app.get("/", (_req, res) => {
    res.json({ status: "ok" })
})

// Authenticated internal webhook endpoint for Next.js API routes
app.post("/emit", async (req, res) => {
    const providedSecret = req.headers["x-socket-secret"]
    if (!socketSecret || !timingSafeEqualStr(String(providedSecret || ""), socketSecret)) {
        return res.status(401).json({ success: false, message: "Unauthorized" })
    }

    const { event, userId, data, roomId, broadcast } = req.body || {}
    if (typeof event !== "string" || !event) {
        return res.status(400).json({ success: false, message: "Invalid event" })
    }

    try {
        if (broadcast) {
            io.emit(event, data)
        }
        if (roomId) {
            io.to(`kyc-${roomId}`).emit(event, data)
            io.to(`ride-${roomId}`).emit(event, data)
        }
        if (userId) {
            io.to(`user-${userId}`).emit(event, data)
        }
        return res.json({ success: true })
    } catch (error) {
        return res.status(500).json({ success: false })
    }
})

// Authenticate every WebSocket connection via HMAC-signed token
io.use((socket, next) => {
    const token = socket.handshake.auth?.token
    const payload = verifySocketToken(token)
    if (!payload) {
        return next(new Error("Unauthorized socket connection"))
    }
    socket.userId = String(payload.userId)
    socket.userRole = String(payload.role || "user")
    socket.authorizedRides = new Map() // bookingId -> "user" | "driver" | "admin"
    socket.authorizedKycRooms = new Set()
    socket.pendingRideJoins = new Map() // bookingId -> Promise<void>
    socket.pendingKycJoins = new Map() // roomId -> Promise<void>
    return next()
})

io.on("connection", (socket) => {
    const uid = socket.userId
    socket.join(`user-${uid}`)

    const isPlainPayload = (payload) =>
        Boolean(payload) && typeof payload === "object" && !Array.isArray(payload)

    const ensureKycAuthorized = async (roomId) => {
        if (typeof roomId !== "string" || !roomId.trim()) return false
        const pending = socket.pendingKycJoins.get(roomId)
        if (pending) {
            await pending
        }
        return socket.authorizedKycRooms.has(roomId)
    }

    const getAuthorizedRideRole = async (bookingId) => {
        if (typeof bookingId !== "string" || !bookingId.trim()) return undefined
        const pending = socket.pendingRideJoins.get(bookingId)
        if (pending) {
            await pending
        }
        return socket.authorizedRides.get(bookingId)
    }

    // Register all handlers synchronously before background DB presence update
    // so early room-join/chat/disconnect events are never missed.
    socket.on("identity", async () => {
        socket.join(`user-${uid}`)
        try {
            await User.findByIdAndUpdate(uid, {
                socketId: socket.id,
                isOnline: true
            })
        } catch {
            // ignore
        }
    })

    // --- WebRTC Video KYC Signaling (Authorization checked against DB) ---
    socket.on("join-kyc", (roomId) => {
        if (typeof roomId !== "string" || !roomId.trim()) return
        const joinPromise = (async () => {
            try {
                if (socket.userRole === "admin") {
                    const partnerExists = await User.exists({ videoKycRoomId: roomId })
                    if (!partnerExists) return
                } else {
                    const partner = await User.findOne({ _id: uid, videoKycRoomId: roomId }).select("_id").lean()
                    if (!partner) return
                }
                socket.authorizedKycRooms.add(roomId)
                socket.join(`kyc-${roomId}`)
                socket.to(`kyc-${roomId}`).emit("peer-joined")
            } catch (err) {
                console.error("join-kyc auth error:", err.message)
            } finally {
                if (socket.pendingKycJoins.get(roomId) === joinPromise) {
                    socket.pendingKycJoins.delete(roomId)
                }
            }
        })()
        socket.pendingKycJoins.set(roomId, joinPromise)
    })

    socket.on("webrtc-offer", async (payload) => {
        if (!isPlainPayload(payload)) return
        const { roomId, offer } = payload
        if (!(await ensureKycAuthorized(roomId))) return
        socket.to(`kyc-${roomId}`).emit("webrtc-offer", { offer })
    })

    socket.on("webrtc-answer", async (payload) => {
        if (!isPlainPayload(payload)) return
        const { roomId, answer } = payload
        if (!(await ensureKycAuthorized(roomId))) return
        socket.to(`kyc-${roomId}`).emit("webrtc-answer", { answer })
    })

    socket.on("webrtc-ice-candidate", async (payload) => {
        if (!isPlainPayload(payload)) return
        const { roomId, candidate } = payload
        if (!(await ensureKycAuthorized(roomId))) return
        socket.to(`kyc-${roomId}`).emit("webrtc-ice-candidate", { candidate })
    })

    socket.on("webrtc-media-toggle", async (payload) => {
        if (!isPlainPayload(payload)) return
        const { roomId, type, enabled } = payload
        if (!(await ensureKycAuthorized(roomId))) return
        socket.to(`kyc-${roomId}`).emit("webrtc-media-toggle", { type, enabled })
    })

    socket.on("end-kyc", async (payload) => {
        if (!isPlainPayload(payload)) return
        const { roomId, action, reason } = payload
        if (!(await ensureKycAuthorized(roomId))) return
        if ((action === "approved" || action === "rejected") && socket.userRole !== "admin") {
            return
        }
        io.to(`kyc-${roomId}`).emit("kyc-ended", { action, reason })
    })

    // --- Ride Tracking & Chat (Authorization checked against Booking) ---
    socket.on("update-location", async (payload) => {
        if (!isPlainPayload(payload)) return
        const { latitude, longitude } = payload
        if (!isValidCoord(latitude, longitude)) return
        try {
            await User.findByIdAndUpdate(uid, {
                location: {
                    type: "Point",
                    coordinates: [longitude, latitude]
                }
            })
        } catch {
            // ignore
        }
    })

    socket.on("join-ride", (bookingId) => {
        if (typeof bookingId !== "string" || !mongoose.Types.ObjectId.isValid(bookingId)) return
        const joinPromise = (async () => {
            try {
                const booking = await Booking.findById(bookingId).select("user driver").lean()
                if (!booking) return
                const isUser = String(booking.user) === uid
                const isDriver = String(booking.driver) === uid
                if (!isUser && !isDriver && socket.userRole !== "admin") return

                socket.authorizedRides.set(bookingId, isDriver ? "driver" : isUser ? "user" : "admin")
                socket.join(`ride-${bookingId}`)
            } catch (err) {
                console.error("join-ride auth error:", err.message)
            } finally {
                if (socket.pendingRideJoins.get(bookingId) === joinPromise) {
                    socket.pendingRideJoins.delete(bookingId)
                }
            }
        })()
        socket.pendingRideJoins.set(bookingId, joinPromise)
    })

    socket.on("driver-location-update", async (payload) => {
        if (!isPlainPayload(payload)) return
        const { bookingId, latitude, longitude } = payload
        if (typeof bookingId !== "string" || !isValidCoord(latitude, longitude)) return
        if ((await getAuthorizedRideRole(bookingId)) !== "driver") return
        io.to(`ride-${bookingId}`).emit("driver-location", {
            latitude,
            longitude
        })
    })

    socket.on("chat-message", async (data) => {
        if (!isPlainPayload(data)) return
        const bookingId = String(data.bookingId || "")
        const roleInRide = await getAuthorizedRideRole(bookingId)
        if (roleInRide !== "user" && roleInRide !== "driver") return
        if (typeof data.text !== "string" || !data.text.trim()) return

        io.to(`ride-${bookingId}`).emit("chat-message", {
            ...data,
            bookingId,
            sender: roleInRide
        })
    })

    socket.on("disconnect", async () => {
        try {
            await User.findByIdAndUpdate(uid, {
                socketId: null,
                isOnline: false
            })
        } catch {
            // ignore
        }
    })

    User.findByIdAndUpdate(uid, {
        socketId: socket.id,
        isOnline: true
    }).catch((err) => {
        console.error("Socket connect user update error:", err.message)
    })
})

server.listen(port, () => {
    console.log("server started")
    connectDb()
})
