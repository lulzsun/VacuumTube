//main process side of the chatreplay.stream integration (twitch chat replays for stream vods uploaded to youtube)
//the api needs a chatreplay.stream account, so it gets a session of its own that the login window and the api requests share
//this keeps its cookies away from youtube's, and keeps the youtube specific request modifications (user agent, csp) away from it

const electron = require('electron')

const origin = 'https://chatreplay.stream'
const partition = 'persist:chatreplay'
const timeout = 8000;

let chatreplaySession;
let loginWindow;
let loginPromise;

function getSession() {
    if (!chatreplaySession) {
        chatreplaySession = electron.session.fromPartition(partition)
        chatreplaySession.setUserAgent(chatreplaySession.getUserAgent().replace(/\s(VacuumTube|Electron)\/\S+/gi, '')) //plain chrome, so the login pages (chatreplay and twitch) behave normally
    }

    return chatreplaySession;
}

async function fetchJson(url, credentials) {
    let res = await getSession().fetch(url, { credentials, signal: AbortSignal.timeout(timeout) })

    let data = null;
    if (res.ok) {
        try {
            data = await res.json()
        } catch {}
    }

    return { status: res.status, data };
}

function isVideoId(videoId) {
    return typeof videoId === 'string' && /^[\w-]{11}$/.test(videoId);
}

//whether or not a video has a chat replay, and what's needed to render it ({ twitchChannelId, badges })
async function getVideo(videoId) {
    if (!isVideoId(videoId)) throw new Error('invalid video id');

    return await fetchJson(`${origin}/api/videos?videoId=${videoId}`, 'include');
}

//a page of comments ({ comments, next }), either starting at an offset (seconds into the video) or continuing from a cursor (the previous page's next)
async function getComments(videoId, { offset, cursor } = {}) {
    if (!isVideoId(videoId)) throw new Error('invalid video id');

    let params = new URLSearchParams()
    if (cursor !== undefined && cursor !== null) {
        params.set('cursor', String(cursor))
    } else {
        params.set('offset', String(Math.max(0, Math.floor(Number(offset) || 0))))
    }

    return await fetchJson(`${origin}/api/videos/${videoId}/comments?${params}`, 'include');
}

async function isLoggedIn() {
    let { status } = await getVideo('AAAAAAAAAAA') //there's no dedicated endpoint for this, but every api endpoint is a 401 when logged out
    return status !== 401;
}

//third party emotes (betterttv, frankerfacez, 7tv), as { code: [ 1x url, 2x url ] }
async function getEmotes(twitchChannelId) {
    if (!/^\d+$/.test(String(twitchChannelId))) throw new Error('invalid channel id');

    let emotes = {}

    const get = async (url) => {
        try {
            return (await fetchJson(url, 'omit')).data;
        } catch {
            return null;
        }
    }

    const bttv = (emote) => {
        emotes[emote.code] = [ `https://cdn.betterttv.net/emote/${emote.id}/1x`, `https://cdn.betterttv.net/emote/${emote.id}/2x` ]
    }

    const ffz = (emote) => {
        let large = emote.images?.['2x'] ? 2 : 1;
        emotes[emote.code] = [ `https://cdn.betterttv.net/frankerfacez_emote/${emote.id}/1`, `https://cdn.betterttv.net/frankerfacez_emote/${emote.id}/${large}` ]
    }

    const sevenTv = (emote) => {
        let id = emote.data?.id || emote.id;
        let name = emote.name || emote.data?.name;
        if (!id || !name) return;

        emotes[name] = [ `https://cdn.7tv.app/emote/${id}/1x.webp`, `https://cdn.7tv.app/emote/${id}/2x.webp` ]
    }

    //globals first, so the channel's own emotes take priority
    let [ bttvGlobal, ffzGlobal, sevenTvGlobal, bttvChannel, ffzChannel, sevenTvChannel ] = await Promise.all([
        get('https://api.betterttv.net/3/cached/emotes/global'),
        get('https://api.betterttv.net/3/cached/frankerfacez/emotes/global'),
        get('https://7tv.io/v3/emote-sets/global'),
        get(`https://api.betterttv.net/3/cached/users/twitch/${twitchChannelId}`),
        get(`https://api.betterttv.net/3/cached/frankerfacez/users/twitch/${twitchChannelId}`),
        get(`https://7tv.io/v3/users/twitch/${twitchChannelId}`)
    ])

    try {
        for (let emote of bttvGlobal || []) bttv(emote)
        for (let emote of ffzGlobal || []) ffz(emote)
        for (let emote of sevenTvGlobal?.emotes || []) sevenTv(emote)
        for (let emote of [ ...(bttvChannel?.sharedEmotes || []), ...(bttvChannel?.channelEmotes || []) ]) bttv(emote)
        for (let emote of Array.isArray(ffzChannel) ? ffzChannel : []) ffz(emote)
        for (let emote of sevenTvChannel?.emote_set?.emotes || []) sevenTv(emote)
    } catch (err) {
        console.error('[chatreplay] Failed to parse third party emotes', err)
    }

    return emotes;
}

//opens the chatreplay.stream login page in a window, resolves with whether or not the user ended up logged in once it closes
//gamescope (steam's game mode) draws no title bar, so the login window has nothing to close it with
const isGamescope = process.env.XDG_CURRENT_DESKTOP === 'gamescope' || process.env.SteamGamepadUI === '1'

//runs in the login window's pages: a close button, and B on a controller
const closeControls = `(() => {
    if (window.__vtCloseControls) return;
    window.__vtCloseControls = true;

    const button = document.createElement('button')
    button.textContent = '\\u2715'
    button.setAttribute('aria-label', 'Close')
    button.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:2147483647;width:44px;height:44px;border-radius:22px;border:1px solid #555;background:#26262c;color:#fff;font-size:20px;line-height:1;cursor:pointer;'
    button.addEventListener('click', () => window.close())
    document.documentElement.appendChild(button)

    let held = true; //ignore a press carried over from the main window
    setInterval(() => {
        const pressed = [...navigator.getGamepads()].some((pad) => pad && pad.buttons[1] && pad.buttons[1].pressed)
        if (pressed && !held) window.close()
        held = pressed;
    }, 100)
})()`

function login(parent) {
    if (loginPromise) {
        loginWindow?.focus()
        return loginPromise;
    }

    loginPromise = new Promise((resolve) => {
        loginWindow = new electron.BrowserWindow({
            width: 520,
            height: 760,
            parent: parent || undefined,
            backgroundColor: '#18181b',
            title: 'ChatReplay',
            webPreferences: {
                partition,
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true
            }
        })

        loginWindow.setMenuBarVisibility(false)

        let checking = false;
        const check = async (url) => {
            if (checking || !loginWindow) return;

            let parsed;
            try {
                parsed = new URL(url)
            } catch {
                return;
            }

            if (parsed.origin !== origin || parsed.pathname.startsWith('/login')) return; //still logging in

            checking = true;
            try {
                if (await isLoggedIn()) loginWindow?.close() //back on the site and logged in, nothing left to do in the window
            } catch {} finally {
                checking = false;
            }
        }

        loginWindow.webContents.on('before-input-event', (event, input) => {
            if (input.type === 'keyDown' && input.key === 'Escape') loginWindow?.close()
        })

        if (isGamescope) {
            loginWindow.webContents.on('dom-ready', () => {
                loginWindow?.webContents.executeJavaScript(closeControls).catch(() => {})
            })
        }

        loginWindow.webContents.on('did-navigate', (event, url) => check(url))
        loginWindow.webContents.on('did-navigate-in-page', (event, url) => check(url))

        loginWindow.on('closed', async () => {
            loginWindow = null;
            loginPromise = null;

            try {
                resolve(await isLoggedIn())
            } catch {
                resolve(false)
            }
        })

        loginWindow.loadURL(`${origin}/login`).catch((err) => console.error('[chatreplay] Failed to load login page', err))
    })

    return loginPromise;
}

async function logout() {
    await getSession().clearStorageData()
}

function setup({ getWindow }) {
    const handle = (channel, func) => {
        electron.ipcMain.handle(channel, async (event, ...args) => {
            try {
                return await func(...args);
            } catch (err) {
                console.error(`[chatreplay] ${channel} failed`, err)
                return { status: 0, data: null, error: String(err?.message || err) }; //status 0 = couldn't reach the server
            }
        })
    }

    handle('chatreplay-video', (videoId) => getVideo(videoId))
    handle('chatreplay-comments', (videoId, position) => getComments(videoId, position))
    handle('chatreplay-emotes', async (twitchChannelId) => ({ status: 200, data: await getEmotes(twitchChannelId) }))
    handle('chatreplay-status', async () => ({ status: 200, data: await isLoggedIn() }))
    handle('chatreplay-login', async () => ({ status: 200, data: await login(getWindow()) }))
    handle('chatreplay-logout', async () => {
        await logout()
        return { status: 200, data: false };
    })
}

module.exports = {
    setup
}
