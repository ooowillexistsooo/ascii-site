export async function saveRsvp(emailValue, env) {
    const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";

    if (!email || !email.includes("@")) {
        return { status: 400, body: { error: "Please enter a valid email." } };
    }

    if (!env.AIRTABLE_BASE_ID || !env.AIRTABLE_TOKEN) {
        console.error("Airtable configuration is incomplete.");
        return { status: 500, body: { error: "RSVP service is not configured." } };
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
        return { status: 502, body: { error: "Failed to check RSVP status." } };
    }

    const existing = await checkRes.json();
    if (existing.records?.length > 0) {
        return { status: 200, body: { message: "You are already on the RSVP list!" } };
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
        return { status: 502, body: { error: "Failed to save RSVP." } };
    }

    return { status: 200, body: { message: "RSVP confirmed! See you there." } };
}
