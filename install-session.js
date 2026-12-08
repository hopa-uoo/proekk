const APP_INSTALL_COOKIE = 'uniplane_install';
const APP_INSTALL_COOKIE_PATH = '/__uniplane_install_session__/';
const APP_INSTALL_OWNER = 'uniplaneInstallOwner';

function installCookie(callback) {
    // Limit this one-time code to a path the browser never loads over the network.
    const { href } = location;
    const { state } = history;
    history.replaceState(state, '', APP_INSTALL_COOKIE_PATH);

    try {
        return callback();
    } finally {
        history.replaceState(state, '', href);
    }
}

function readInstallTicket() {
    return installCookie(function () {
        const prefix = APP_INSTALL_COOKIE + '=';
        return document.cookie.split('; ').find(cookie => cookie.startsWith(prefix))?.slice(prefix.length);
    });
}

function saveInstallTicket(ticket, ttl) {
    installCookie(function () {
        document.cookie = APP_INSTALL_COOKIE + '=' + ticket + '; Max-Age=' + ttl +
            '; Path=' + APP_INSTALL_COOKIE_PATH + '; Secure; SameSite=Strict';
    });
}

function isInstalledApp() {
    return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
}

async function requestInstallTicket(body, token) {
    const headers = { 'Content-Type': 'application/json', apikey: supabaseKey };
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(supabaseUrl + '/functions/v1/install-session', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000)
    });
}

let preparingInstall = null;

async function prepareInstallSession(renew = false) {
    // Apple copies cookies at installation. Chromium normally shares site storage directly.
    if (!cloud || isInstalledApp() || location.origin !== 'https://uniplane.netlify.app' ||
        !/(iPhone|iPad|iPod|Macintosh)/.test(navigator.userAgent)) return false;

    if (preparingInstall) return preparingInstall;

    preparingInstall = (async function () {
        try {
            const { data } = await cloud.auth.getSession();
            if (!data.session) return false;
            const userId = data.session.user.id;
            const previousOwner = localStorage.getItem(APP_INSTALL_OWNER);
            if (previousOwner !== userId) saveInstallTicket('', 0);
            if (!renew && previousOwner === userId && readInstallTicket()) return true;

            const response = await requestInstallTicket({ action: 'issue' }, data.session.access_token);
            if (!response.ok) return false;
            const { ticket, ttl } = await response.json();

            // The browser may have signed out or switched users while the request was running.
            const current = await cloud.auth.getSession();
            if (!current.data.session || current.data.session.user.id !== data.session.user.id || signingOut) return false;

            saveInstallTicket(ticket, ttl);
            localStorage.setItem(APP_INSTALL_OWNER, userId);
            return readInstallTicket() === ticket;
        } catch {
            return false;
        }
    })();

    try {
        return await preparingInstall;
    } finally {
        preparingInstall = null;
    }
}

async function restoreInstalledSession() {
    if (!isInstalledApp()) return null;

    try {
        const ticket = readInstallTicket();
        if (!ticket) return null;

        const response = await requestInstallTicket({ action: 'redeem', ticket });
        if (response.status === 400) saveInstallTicket('', 0);
        if (!response.ok) return null;

        const session = await response.json();
        const { data, error } = await cloud.auth.setSession(session);
        saveInstallTicket('', 0);
        return error ? null : data.session;
    } catch {
        return null;
    }
}
