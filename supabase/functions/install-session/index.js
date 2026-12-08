import { createClient } from 'npm:@supabase/supabase-js@2';

const site = 'https://uniplane.netlify.app';
const ttlSeconds = 600;
const url = Deno.env.get('SUPABASE_URL');
const publishableKey = Deno.env.get('SUPABASE_ANON_KEY');
const serverKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const key = crypto.subtle.digest('SHA-256', encoder.encode('uniplane/install/v1:' + serverKey))
    .then(bytes => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']));

const authOptions = { auth: { autoRefreshToken: false, persistSession: false } };
const headers = {
    'Access-Control-Allow-Origin': site,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Cache-Control': 'no-store'
};

function reply(body, status = 200) {
    return Response.json(body, { status, headers });
}

function encode(bytes) {
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(value) {
    return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
}

async function issueTicket(request, auth) {
    const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!bearer) return reply({ error: 'sign_in_required' }, 401);

    const { data: { user }, error } = await auth.auth.getUser(bearer);
    if (error || !user?.email || !user.email_confirmed_at) {
        return reply({ error: 'sign_in_required' }, 401);
    }

    const admin = createClient(url, serverKey, authOptions);
    const result = await admin.auth.admin.generateLink({ type: 'magiclink', email: user.email });
    if (result.error || result.data.user?.id !== user.id || !result.data.properties?.hashed_token) {
        return reply({ error: 'unavailable' }, 503);
    }

    const iv = crypto.getRandomValues(new Uint8Array(12));
    const payload = encoder.encode(JSON.stringify({
        token: result.data.properties.hashed_token,
        expires: Date.now() + ttlSeconds * 1000
    }));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key, payload));
    return reply({ ticket: encode(iv) + '.' + encode(encrypted), ttl: ttlSeconds });
}

async function redeemTicket(ticket, auth) {
    if (typeof ticket !== 'string' || !/^[\w-]{16}\.[\w-]{30,700}$/.test(ticket)) {
        return reply({ error: 'invalid_ticket' }, 400);
    }

    let payload;
    try {
        const [iv, encrypted] = ticket.split('.').map(decode);
        const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key, encrypted);
        payload = JSON.parse(decoder.decode(plaintext));
        if (payload.expires <= Date.now()) return reply({ error: 'invalid_ticket' }, 400);
    } catch {
        return reply({ error: 'invalid_ticket' }, 400);
    }

    // Supabase consumes the token on the first successful verification.
    const { data, error } = await auth.auth.verifyOtp({ type: 'email', token_hash: payload.token });
    if (error || !data.session) {
        return reply({ error: 'invalid_ticket' }, error?.status >= 500 ? 503 : 400);
    }
    const { access_token, refresh_token } = data.session;
    return reply({ access_token, refresh_token });
}

Deno.serve(async request => {
    if (request.headers.get('origin') !== site) return reply({ error: 'invalid_origin' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') return reply({ error: 'invalid_method' }, 405);
    if (!url || !publishableKey || !serverKey) return reply({ error: 'unavailable' }, 503);

    try {
        const body = await request.json();
        const auth = createClient(url, publishableKey, authOptions);
        if (body.action === 'issue') return await issueTicket(request, auth);
        if (body.action === 'redeem') return await redeemTicket(body.ticket, auth);
        return reply({ error: 'invalid_action' }, 400);
    } catch {
        return reply({ error: 'unavailable' }, 503);
    }
});
