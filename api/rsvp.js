import { saveRsvp } from "./rsvp-service.js";
import { handleAdminRequest, handleAuthRequest } from "./auth.js";
import { handleSlackRequest } from "./slack.js";

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        if (url.pathname === "/admin" || url.pathname === "/admin.html") {
            return handleAdminRequest(request, env);
        }

        if (url.pathname.startsWith("/api/auth/")) {
            return handleAuthRequest(request, env);
        }

        if (url.pathname === "/api/rsvp" && request.method === "POST") {
            try {
                const formData = await request.formData();
                const result = await saveRsvp(formData.get("email"), env);
                return Response.json(result.body, { status: result.status });
            } catch (err) {
                console.error("RSVP request failed:", err);
                return Response.json({ error: "Server error. Please try again." }, { status: 500 });
            }
        }

        if (url.pathname.startsWith("/api/slack/")) {
            return handleSlackRequest(request, env);
        }

        return env.ASSETS.fetch(request);
    }
};
