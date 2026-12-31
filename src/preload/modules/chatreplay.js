//adds twitch chat replays to stream vods uploaded to youtube, using chatreplay.stream
/*
leanback already has a live chat (the "Live chat" button on live streams), so rather than building a chat ui, this feeds chatreplay's comments into that:
- when a video has a chat replay, a liveChatRenderer and a live chat button are added to its /next response, which is all leanback needs to offer chat on it
- leanback then polls /youtubei/v1/live_chat/get_live_chat with the continuation it was given. ours is made up, so those requests are intercepted and answered here instead of being sent
- every poll is answered with the comments that were sent up to the video's current time, as if they were just sent live

the chatreplay api needs an account and has no cors, so the requests are made by the main process (src/chatreplay.js)
*/

const { ipcRenderer } = require('electron')
const xhrModifiers = require('../util/xhrModifiers')
const localeProvider = require('../util/localeProvider')
const ui = require('../util/ui')
const css = require('../util/css')
const configManager = require('../config')
const config = configManager.get()

const continuationPrefix = 'vt-chatreplay:'
const pollInterval = 1000; //how often leanback asks for new comments, in ms
const seekThreshold = 10; //a jump in the video's time bigger than this (seconds) is a seek, anything smaller is just playback
const backlog = 12; //how many of the previous comments are shown after opening the chat or seeking
const prefetchWindow = 20; //the next page of comments is fetched once the video is this close (seconds) to the end of the loaded ones
const maxComments = 2000;

//what twitch gives users who never picked a chat color
const defaultNameColors = [ '#ff0000', '#0000ff', '#008000', '#b22222', '#ff7f50', '#9acd32', '#ff4500', '#2e8b57', '#daa520', '#d2691e', '#5f9ea0', '#1e90ff', '#ff69b4', '#8a2be2', '#00ff7f' ]
const nameBackground = [ 24, 24, 27 ] //what name colors are made readable against, same as chatreplay.stream's own dark chat
const nameContrast = 7;
const nameSelector = 'ytlr-live-chat-text-message-renderer > div > div:first-child yt-formatted-string'

const avatarColors = [ '#ff4a80', '#ff7070', '#fa8e4b', '#fee440', '#5fff77', '#00f5d4', '#00bbf9', '#4371fb', '#9b5de5', '#f670dd' ]

//only while the chat is a chat replay (see setActive), youtube's own chats stay the way they are
//leanback's class names are generated, so everything is selected by element name and structure instead
const style = `
/*emotes are twice the height of the text like in twitch chat, without pushing the lines apart*/
html[vt-chatreplay] ytlr-live-chat-formatted-string ytlr-thumbnail-details {
    width: 2rem !important;
    height: 2rem !important;
    margin: -0.375rem 0.15rem !important;
    vertical-align: middle !important;
    background-size: contain !important;
    background-position: center !important;
    background-repeat: no-repeat !important;
}

/*badges go before the name, like in twitch chat*/
html[vt-chatreplay] ytlr-live-chat-text-message-renderer > div > div:first-child > div {
    display: inline-flex !important;
    align-items: center !important;
}

html[vt-chatreplay] ytlr-live-chat-text-message-renderer > div > div:first-child > div > span {
    order: -1 !important;
}

html[vt-chatreplay] ytlr-live-chat-text-message-renderer > div > div:first-child > div > yt-formatted-string {
    margin-right: 0 !important;
}

html[vt-chatreplay] ytlr-live-chat-author-badge-renderer {
    margin: 0 0.3rem 0 0 !important;
}
`

let locale;
let session = null; //the video the chat is currently for
let loginNoticeShown = false;

function setActive(active) {
    document.documentElement.toggleAttribute('vt-chatreplay', active)
}

function createSession(videoId, video) {
    let newSession = {
        videoId,
        twitchChannelId: video?.twitchChannelId,
        badges: { ...video?.badges?.global, ...video?.badges?.channel }, //by "id:version", the channel's own ones (like subscriber badges) replace the global ones
        emotes: {}, //third party ones, by name
        comments: [], //sorted by offset
        cursor: null, //for the page after the loaded ones, null if there isn't one
        loaded: false,
        loading: null,
        sent: new Set(), //ids of the comments already given to leanback
        nameColors: new Map(), //by the name as it's shown in chat
        lastTime: null,
        stopped: false
    }

    if (newSession.twitchChannelId) {
        ipcRenderer.invoke('chatreplay-emotes', newSession.twitchChannelId)
        .then((res) => {
            if (res?.data) newSession.emotes = res.data;
        })
        .catch((err) => console.error('[chatreplay] failed to load third party emotes', err))
    }

    return newSession;
}

function showLoginNotice() {
    if (loginNoticeShown) return;
    loginNoticeShown = true;

    ui.toast('ChatReplay', locale.chatreplay.login_required)
}

async function loadComments(current, position) {
    if (current.loading) return current.loading;

    current.loading = (async () => {
        let res = await ipcRenderer.invoke('chatreplay-comments', current.videoId, position)

        if (res.status === 401) {
            current.stopped = true;
            showLoginNotice()
            return;
        }

        if (res.status === 404) {
            current.stopped = true;
            return;
        }

        if (res.status !== 200 || !res.data) throw new Error(`unexpected response (${res.status})`);

        let comments = res.data.comments || []

        if (position.cursor !== undefined) {
            current.comments.push(...comments)
            if (current.comments.length > maxComments) current.comments.splice(0, current.comments.length - maxComments)
        } else {
            current.comments = comments;
        }

        current.cursor = res.data.next ?? null;
        current.loaded = true;
    })()
    .catch((err) => console.error('[chatreplay] failed to load comments', err))
    .finally(() => {
        current.loading = null;
    })

    return current.loading;
}

function isLoaded(current, time) {
    if (!current.loaded) return false;

    let first = current.comments[0]
    let last = current.comments[current.comments.length - 1]

    if (first && time < first.offset - seekThreshold) return false; //before the loaded comments
    if (last && time > last.offset && current.cursor !== null) return false; //after them, with more to load

    return true;
}

function twitchEmotes(emotes) {
    //"id:start-end,start-end/id:start-end", positions being characters into the message
    let positions = new Map()
    if (!emotes) return positions;

    for (let emote of emotes.split('/')) {
        let [ id, ranges ] = emote.split(':')
        if (!id || !ranges) continue;

        for (let range of ranges.split(',')) {
            positions.set(Number(range.split('-')[0]), id)
        }
    }

    return positions;
}

function emoteRun(id, name, small, large) {
    return {
        emoji: {
            emojiId: id,
            shortcuts: [ name ],
            searchTerms: [ name ],
            image: {
                thumbnails: [
                    { url: small, width: 24, height: 24 },
                    { url: large, width: 48, height: 48 }
                ],
                accessibility: { accessibilityData: { label: name } }
            },
            isCustomEmoji: true
        }
    };
}

function messageRuns(current, comment) {
    let runs = []
    let positions = twitchEmotes(comment.emotes)
    let position = 0;
    let text = ''

    const flush = () => {
        if (!text) return;
        runs.push({ text })
        text = ''
    }

    for (let word of String(comment.message ?? '').split(' ')) {
        let twitchId = positions.get(position)
        let thirdParty = current.emotes[word]

        if (twitchId) {
            if (text) text += ' '
            flush()
            runs.push(emoteRun(`twitch-${twitchId}`, word, `https://static-cdn.jtvnw.net/emoticons/v2/${twitchId}/default/dark/1.0`, `https://static-cdn.jtvnw.net/emoticons/v2/${twitchId}/default/dark/2.0`))
        } else if (thirdParty && word) {
            if (text) text += ' '
            flush()
            runs.push(emoteRun(`emote-${word}`, word, thirdParty[0], thirdParty[1]))
        } else {
            text += (text || runs.length > 0 ? ' ' : '') + word;
        }

        position += [ ...word ].length + 1; //twitch counts characters, not utf-16 units
    }

    flush()
    if (runs.length === 0) runs.push({ text: '' })

    return runs;
}

function hash(text) {
    let value = 0;
    for (let char of text) value = (value * 31 + char.codePointAt(0)) >>> 0;

    return value;
}

function luminance(rgb) {
    let [ r, g, b ] = rgb.map((channel) => {
        channel /= 255;
        return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    })

    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
    let first = luminance(a) + 0.05;
    let second = luminance(b) + 0.05;

    return first > second ? first / second : second / first;
}

//the user's twitch chat color, lightened until it's readable on a dark background (chatreplay.stream's "readable colors", which is on by default there)
function nameColor(comment) {
    let name = String(comment.displayName || comment.name || '')

    let color = /^#[0-9a-f]{6}$/i.test(comment.color || '') ? comment.color : defaultNameColors[hash(name) % defaultNameColors.length]
    let rgb = [ 1, 3, 5 ].map((index) => parseInt(color.slice(index, index + 2), 16))

    if (contrast(rgb, nameBackground) < nameContrast) {
        const mix = (amount) => rgb.map((channel) => Math.round(channel + (255 - channel) * amount))

        let low = 0;
        let high = 1;
        for (let i = 0; i < 10; i++) {
            let middle = (low + high) / 2;
            if (contrast(mix(middle), nameBackground) >= nameContrast) high = middle;
            else low = middle;
        }

        rgb = mix(high)
    }

    return `rgb(${rgb.join(', ')})`;
}

//leanback's chat has no name colors, so they're applied to the messages once they're on screen
let coloring = false;
function colorNames() {
    coloring = false;
    if (!session) return;

    for (let element of document.querySelectorAll(nameSelector)) {
        let color = session.nameColors.get(element.textContent)
        if (color && element.style.color !== color) element.style.setProperty('color', color, 'important')
    }
}

function avatar(comment) {
    //twitch chat has no avatars, but leanback's chat always shows one, so it gets the user's chat color and initial
    let name = String(comment.displayName || comment.name || '?')

    let color = comment.color;
    if (!/^#[0-9a-f]{3,8}$/i.test(color || '')) {
        color = avatarColors[hash(name) % avatarColors.length]
    }

    let initial = ([ ...name ][0] || '?').toUpperCase().replace(/[<>&"']/g, '?')
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${color}"/><text x="32" y="43" font-family="Roboto,Arial,sans-serif" font-size="32" font-weight="700" text-anchor="middle" fill="#000" fill-opacity="0.75">${initial}</text></svg>`

    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function authorBadges(current, comment) {
    //"id/version,id/version"
    let badges = []

    for (let badge of String(comment.badges || '').split(',')) {
        let info = current.badges[badge.replace('/', ':')]
        if (!info?.url) continue;

        badges.push({
            liveChatAuthorBadgeRenderer: {
                customThumbnail: {
                    thumbnails: [
                        { url: info.url, width: 16, height: 16 },
                        { url: info.url.replace(/\/1$/, '/2'), width: 32, height: 32 }
                    ]
                },
                tooltip: info.title || '',
                accessibility: { accessibilityData: { label: info.title || '' } }
            }
        })
    }

    return badges;
}

function chatAction(current, comment) {
    let id = `vt-chatreplay-${comment.id}`
    let photo = avatar(comment)
    let badges = authorBadges(current, comment)
    let name = String(comment.displayName || comment.name || '')

    if (!current.nameColors.has(name)) current.nameColors.set(name, nameColor(comment))

    return {
        addChatItemAction: {
            item: {
                liveChatTextMessageRenderer: {
                    message: { runs: messageRuns(current, comment) },
                    authorName: { simpleText: name },
                    authorPhoto: {
                        thumbnails: [
                            { url: photo, width: 32, height: 32 },
                            { url: photo, width: 64, height: 64 }
                        ]
                    },
                    authorBadges: badges.length > 0 ? badges : undefined,
                    id,
                    timestampUsec: String(Date.now() * 1000),
                    authorExternalChannelId: `vt-chatreplay-${comment.name || comment.displayName}`
                }
            },
            clientId: id
        }
    };
}

//the comments leanback should be given now, for the video being at `time`
function nextComments(current, time) {
    let seeked = current.lastTime === null || time < current.lastTime || time - current.lastTime > seekThreshold;
    current.lastTime = time;

    let due;
    if (seeked) {
        current.sent.clear()
        due = current.comments.filter((comment) => comment.offset <= time).slice(-backlog) //what was being said leading up to this point
    } else {
        due = current.comments.filter((comment) => comment.offset <= time && comment.offset > time - seekThreshold && !current.sent.has(comment.id))
    }

    for (let comment of due) current.sent.add(comment.id)

    return due;
}

async function poll(videoId) {
    if (session?.videoId !== videoId) session = createSession(videoId, null) //shouldn't happen, but chat without third party emotes is better than no chat
    setActive(true)

    let current = session;
    let video = document.querySelector('video')
    let time = video ? video.currentTime : 0;
    let actions = []

    if (!current.stopped) {
        if (!isLoaded(current, time)) {
            current.lastTime = null; //everything loaded so far is being replaced
            await loadComments(current, { offset: Math.floor(time) })
        }

        if (current.loaded) {
            actions = nextComments(current, time).map((comment) => chatAction(current, comment))

            let last = current.comments[current.comments.length - 1]
            if (current.cursor !== null && (!last || last.offset - time < prefetchWindow)) {
                loadComments(current, { cursor: current.cursor }) //not awaited, it'll be there for one of the next polls
            }
        }
    }

    return JSON.stringify({
        responseContext: {},
        continuationContents: {
            liveChatContinuation: {
                continuations: [
                    {
                        timedContinuationData: {
                            timeoutMs: current.stopped ? 60000 : pollInterval,
                            continuation: continuationPrefix + videoId
                        }
                    }
                ],
                actions
            }
        }
    });
}

function clientMessage(text) {
    return { runs: [ { text } ] };
}

module.exports = async () => {
    await localeProvider.waitUntilAvailable()

    locale = localeProvider.getLocale().settings

    xhrModifiers.addResponseModifier(async (url, text) => {
        if (!config.chatreplay) return;
        if (!url.startsWith('/youtubei/v1/next')) return;

        let json = JSON.parse(text)

        let videoId = json.currentVideoEndpoint?.watchEndpoint?.videoId;
        let results = json.contents?.singleColumnWatchNextResults;
        let engagementActions = json.transportControls?.transportControlsRenderer?.engagementActions;
        if (!videoId || !results || !engagementActions) return;

        if (session?.videoId !== videoId) {
            session = null;
            setActive(false)
        }

        if (results.conversationBar) return; //has a chat of its own

        let res;
        try {
            res = await ipcRenderer.invoke('chatreplay-video', videoId)
        } catch (err) {
            console.error(`[chatreplay] checking for a chat replay of ${videoId} failed`, err)
            return;
        }

        if (res.status === 401) {
            showLoginNotice()
            return;
        }

        if (res.status !== 200 || !res.data) return; //no chat replay for this video (or the server couldn't be reached)

        session = createSession(videoId, res.data)
        setActive(true)

        results.conversationBar = {
            liveChatRenderer: {
                continuations: [
                    {
                        reloadContinuationData: {
                            continuation: continuationPrefix + videoId
                        }
                    }
                ],
                clientMessages: {
                    reconnectMessage: clientMessage(locale.chatreplay.reconnecting),
                    unableToReconnectMessage: clientMessage(locale.chatreplay.unavailable),
                    fatalError: clientMessage(locale.chatreplay.unavailable),
                    reconnectedMessage: clientMessage(locale.chatreplay.connected),
                    genericError: clientMessage(locale.chatreplay.unavailable)
                },
                initialDisplayState: 'LIVE_CHAT_DISPLAY_STATE_EXPANDED'
            }
        }

        let button = {
            type: 'TRANSPORT_CONTROLS_BUTTON_TYPE_LIVE_CHAT_BUTTON',
            button: {
                buttonRenderer: {
                    isDisabled: false,
                    text: { runs: [ { text: locale.chatreplay.button } ] },
                    icon: { iconType: 'FORUM' }
                }
            }
        }

        let commentsIndex = engagementActions.findIndex((action) => action.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_COMMENTS')
        let likeIndex = engagementActions.findIndex((action) => action.type === 'TRANSPORT_CONTROLS_BUTTON_TYPE_LIKE_BUTTON')
        engagementActions.splice(Math.max(commentsIndex, likeIndex) + 1, 0, button) //right after the comments button, like on a live stream

        return JSON.stringify(json);
    })

    xhrModifiers.addRequestInterceptor((url, body) => {
        if (!url.startsWith('/youtubei/v1/live_chat/get_live_chat')) return;
        if (typeof body !== 'string' || !body.includes(continuationPrefix)) return; //a real live chat

        let continuation = JSON.parse(body).continuation;
        if (typeof continuation !== 'string' || !continuation.startsWith(continuationPrefix)) return;

        return poll(continuation.slice(continuationPrefix.length));
    })

    css.inject('chatreplay', style)

    new MutationObserver(() => {
        if (!session || coloring) return;

        coloring = true;
        requestAnimationFrame(colorNames)
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
}
