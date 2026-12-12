const authorizeEndpoint = "https://auth.hackclub.com/oauth/authorize";
const tokenEndpoint = "https://auth.hackclub.com/oauth/token";
const userinfoEndpoint = "https://auth.hackclub.com/oauth/userinfo";
const sessionCookieName = "__Host-ascii_admin";
const stateCookieName = "__Host-hca_oauth_state";
const sessionLifetimeSeconds = 8 * 60 * 60;

function base64UrlEncode(bytes) {
    let binary = "";
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function readCookie(request, name) {
    const cookies = request.headers.get("cookie")?.split(";") || [];
    const cookie = cookies.map(value => value.trim()).find(value => value.startsWith(`${name}=`));
    return cookie?.slice(name.length + 1) || "";
}

function cookie(name, value, maxAge) {
    return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function redirect(location, setCookies = []) {
    const headers = new Headers({
        Location: location,
        "Cache-Control": "no-store"
    });
    for (const value of setCookies) {
        headers.append("Set-Cookie", value);
    }
    return new Response(null, { status: 302, headers });
}

function configurationIsComplete(env) {
    return Boolean(
        env.HCA_CLIENT_ID &&
        env.HCA_CLIENT_SECRET &&
        env.HCA_REDIRECT_URI &&
        env.HCA_SESSION_SECRET &&
        env.HCA_ADMIN_SLACK_IDS
    );
}

function adminSlackIds(env) {
    return (env.HCA_ADMIN_SLACK_IDS || "")
        .split(",")
        .map(slackId => slackId.trim())
        .filter(Boolean);
}

function isAdminSlackId(slackId, env) {
    return adminSlackIds(env).includes(slackId);
}

async function sessionKey(env) {
    return crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(env.HCA_SESSION_SECRET),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign", "verify"]
    );
}

async function createSession(user, env) {
    const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
        sub: user.sub,
        slackId: user.slackId,
        expiresAt: Math.floor(Date.now() / 1000) + sessionLifetimeSeconds
    })));
    const signature = await crypto.subtle.sign(
        "HMAC",
        await sessionKey(env),
        new TextEncoder().encode(payload)
    );
    return `${payload}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function readSession(request, env) {
    if (!env.HCA_SESSION_SECRET) {
        return null;
    }

    const [payload, signature, extra] = readCookie(request, sessionCookieName).split(".");
    if (!payload || !signature || extra !== undefined) {
        return null;
    }

    try {
        const valid = await crypto.subtle.verify(
            "HMAC",
            await sessionKey(env),
            base64UrlDecode(signature),
            new TextEncoder().encode(payload)
        );
        if (!valid) {
            return null;
        }

        const session = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
        if (typeof session.slackId !== "string" ||
            typeof session.sub !== "string" ||
            session.expiresAt <= Math.floor(Date.now() / 1000) ||
            !isAdminSlackId(session.slackId, env)) {
            return null;
        }
        return session;
    } catch (err) {
        console.error("Could not validate HCA session:", err);
        return null;
    }
}

function configurationError() {
    console.error("HCA sign-in configuration is incomplete.");
    return new Response("HCA sign-in is not configured.", {
        status: 500,
        headers: { "Cache-Control": "no-store" }
    });
}

async function handleLogin(env) {
    if (!configurationIsComplete(env)) {
        return configurationError();
    }

    const stateBytes = crypto.getRandomValues(new Uint8Array(32));
    const state = base64UrlEncode(stateBytes);
    const authorizeUrl = new URL(authorizeEndpoint);
    authorizeUrl.search = new URLSearchParams({
        client_id: env.HCA_CLIENT_ID,
        redirect_uri: env.HCA_REDIRECT_URI,
        response_type: "code",
        scope: "openid profile",
        state
    }).toString();

    return redirect(authorizeUrl.toString(), [
        cookie(stateCookieName, state, 600)
    ]);
}

async function readJsonResponse(response, source) {
    try {
        const body = await response.json();
        if (!response.ok) {
            console.error(`${source} failed:`, response.status, body);
            return null;
        }
        return body;
    } catch (err) {
        console.error(`Could not read ${source} response:`, err);
        return null;
    }
}

async function handleCallback(request, env) {
    if (!configurationIsComplete(env)) {
        return configurationError();
    }

    const url = new URL(request.url);
    const returnedState = url.searchParams.get("state") || "";
    const savedState = readCookie(request, stateCookieName);
    const clearStateCookie = cookie(stateCookieName, "", 0);

    if (!returnedState || !savedState || returnedState !== savedState) {
        return redirect("/", [clearStateCookie]);
    }

    const code = url.searchParams.get("code");
    if (!code || url.searchParams.has("error")) {
        return redirect("/", [clearStateCookie]);
    }

    try {
        const tokenResponse = await fetch(tokenEndpoint, {
            method: "POST",
            headers: {
                Authorization: `Basic ${btoa(`${env.HCA_CLIENT_ID}:${env.HCA_CLIENT_SECRET}`)}`,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                code,
                redirect_uri: env.HCA_REDIRECT_URI
            })
        });
        const tokenData = await readJsonResponse(tokenResponse, "HCA token exchange");
        if (!tokenData?.access_token) {
            return new Response("HCA sign-in failed. Please try again.", {
                status: 502,
                headers: {
                    "Cache-Control": "no-store",
                    "Set-Cookie": clearStateCookie
                }
            });
        }

        const userinfoResponse = await fetch(userinfoEndpoint, {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        const user = await readJsonResponse(userinfoResponse, "HCA userinfo lookup");
        const slackId = typeof user?.slack_id === "string" ? user.slack_id.trim() : "";

        if (!user?.sub || !slackId) {
            console.error("HCA userinfo did not include a Slack ID and subject.");
            return redirect("/", [
                clearStateCookie,
                cookie(sessionCookieName, "", 0)
            ]);
        }

        if (!isAdminSlackId(slackId, env)) {
            console.warn("HCA sign-in denied because the account is not on the admin allowlist.");
            return redirect("/", [
                clearStateCookie,
                cookie(sessionCookieName, "", 0)
            ]);
        }

        const session = await createSession({ sub: user.sub, slackId }, env);
        return redirect("/admin", [
            clearStateCookie,
            cookie(sessionCookieName, session, sessionLifetimeSeconds)
        ]);
    } catch (err) {
        console.error("HCA sign-in callback failed:", err);
        return new Response("HCA sign-in failed. Please try again.", {
            status: 502,
            headers: {
                "Cache-Control": "no-store",
                "Set-Cookie": clearStateCookie
            }
        });
    }
}

async function handleAdmin(request, env) {
    if (request.method !== "GET") {
        return new Response("Method not allowed.", { status: 405 });
    }

    const session = await readSession(request, env);
    if (!session) {
        return redirect("/", [cookie(sessionCookieName, "", 0)]);
    }

    const assetUrl = new URL("/admin.html", request.url);
    const asset = await env.ASSETS.fetch(new Request(assetUrl));
    const headers = new Headers(asset.headers);
    headers.set("Cache-Control", "no-store");
    return new Response(asset.body, {
        status: asset.status,
        statusText: asset.statusText,
        headers
    });
}

export async function handleAuthRequest(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET") {
        return new Response("Method not allowed.", { status: 405 });
    }

    if (url.pathname === "/api/auth/login") {
        return handleLogin(env);
    }
    if (url.pathname === "/api/auth/callback") {
        return handleCallback(request, env);
    }
    if (url.pathname === "/api/auth/logout") {
        return redirect("/", [
            cookie(sessionCookieName, "", 0),
            cookie(stateCookieName, "", 0)
        ]);
    }
    return new Response("Not found.", { status: 404 });
}

export async function handleAdminRequest(request, env) {
    return handleAdmin(request, env);
}
