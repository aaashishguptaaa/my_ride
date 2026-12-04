import { io, Socket } from "socket.io-client";

let socket: Socket | null = null;

export const getSocket = (): Socket => {
    if (typeof window === "undefined") {
        return {} as Socket;
    }
    if (!socket) {
        socket = io(process.env.NEXT_PUBLIC_SOCKET_SERVER_URL, {
            transports: ["websocket", "polling"],
            autoConnect: true,
            auth: (cb) => {
                fetch("/api/socket/token", { credentials: "include" })
                    .then((res) => (res.ok ? res.json() : { token: "" }))
                    .then((data) => cb({ token: data?.token || "" }))
                    .catch(() => cb({ token: "" }));
            },
        });
    }
    return socket;
};
