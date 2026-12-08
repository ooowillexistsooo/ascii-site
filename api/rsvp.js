import { handleStaffAuth } from "./staff-auth.js";

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        const staffResponse = await handleStaffAuth(request, env);
        if (staffResponse) {
            return staffResponse;
        }

        if (url.pathname === "/api/rsvp" && request.method === "POST") {
            try {
                const formData = await request.formData();
                const emailValue = formData.get("email");
                const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";

                if (!email || !email.includes("@")) {
                    return Response.json({ error: "Please enter a valid email." }, { status: 400 });
                }

                if (!env.AIRTABLE_BASE_ID || !env.AIRTABLE_TOKEN) {
                    console.error("Airtable configuration is incomplete.");
                    return Response.json({ error: "RSVP service is not configured." }, { status: 500 });
                }

                const tableName = encodeURIComponent(env.AIRTABLE_TABLE_NAME || "ascii RSVPs");
                const baseUrl = `https://api.airtable.com/v0/${encodeURIComponent(env.AIRTABLE_BASE_ID)}/${tableName}`;
                const headers = {
                    Authorization: `Bearer ${env.AIRTABLE_TOKEN}`,
                    "Content-Type": "application/json"
                };

                const safeEmail = email.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
                const filter = encodeURIComponent(`LOWER({Email}) = '${safeEmail}'`);
                const checkRes = await fetch(`${baseUrl}?filterByFormula=${filter}&maxRecords=1`, {
                    method: "GET",
                    headers
                });

                if (!checkRes.ok) {
                    const errText = await checkRes.text();
                    console.error("Airtable lookup error:", errText);
                    return Response.json({ error: "Failed to check RSVP status." }, { status: 502 });
                }

                const existing = await checkRes.json();
                if (existing.records?.length > 0) {
                    return Response.json({ message: "You are already on the RSVP list!" });
                }

                const createRes = await fetch(baseUrl, {
                    method: "POST",
                    headers,
                    body: JSON.stringify({
                        records: [
                            {
                                fields: {
                                    Email: email,
                                    "RSVP Date": new Date().toISOString()
                                }
                            }
                        ]
                    })
                });

                if (!createRes.ok) {
                    const errText = await createRes.text();
                    console.error("Airtable create error:", errText);
                    return Response.json({ error: "Failed to save RSVP." }, { status: 502 });
                }

                return Response.json({ message: "RSVP confirmed! See you there." });
            } catch (err) {
                console.error("RSVP request failed:", err);
                return Response.json({ error: "Server error. Please try again." }, { status: 500 });
            }
        }

        return env.ASSETS.fetch(request);
    }
};
