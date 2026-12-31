//layout options for live chat (and chat replays, see chatreplay.js), both of which are leanback's own chat restyled
//sidebar: shows chat next to the video instead of over it, with the video shrunk to make room for it
//compact: no profile pictures, with the name and message on the same line, and no @ in front of names
//text size: scales messages, and the sidebar's width along with them so lines hold about as much text at any size

const { ipcRenderer } = require('electron')
const css = require('../util/css')
const xhrModifiers = require('../util/xhrModifiers')
const configManager = require('../config')
const config = configManager.get()

const baseSidebarWidth = 27; //% of the screen at the normal text size, the video gets the rest
const minSidebarWidth = 18;
const maxSidebarWidth = 45;

function textScale() {
    const size = Number(config.live_chat_text_size)
    return size > 0 ? size / 100 : 1;
}

function sidebarWidth() {
    return Math.min(maxSidebarWidth, Math.max(minSidebarWidth, Math.round(baseSidebarWidth * textScale() * 10) / 10));
}

//leanback's class names are generated, so everything is selected by element name and structure instead
//the chat element only exists while chat is turned on, which is what makes the video go back to full size when it's turned off
const sidebarStyle = (sidebarWidth) => `
ytlr-app:has(ytlr-live-chat) #ytlr-player__player-container {
    transform: translateY(${sidebarWidth / 2}vh) scale(${(100 - sidebarWidth) / 100}) !important;
    transform-origin: 0 0 !important;
}

ytlr-live-chat {
    left: ${100 - sidebarWidth}vw !important;
    right: 0 !important;
    top: 0 !important;
    width: ${sidebarWidth}vw !important;
    height: 100% !important;
    background: #0f0f0f !important;
}

ytlr-live-chat > div:first-child {
    left: 0 !important;
    width: 100% !important;
}

ytlr-live-chat > div:first-child > div {
    left: 0.75rem !important;
    right: 0.75rem !important;
    width: auto !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
}

ytlr-live-chat-text-message-renderer,
ytlr-live-chat-client-message {
    width: 100% !important;
    max-width: none !important;
    box-sizing: border-box !important;
    background: transparent !important;
    opacity: 1 !important; /*leanback fades messages out after about a minute so they don't sit over the video, which there's no need for here*/
}

ytlr-live-chat-text-message-renderer > div {
    width: auto !important; /*it's a fixed width otherwise, which leaves the right side of the sidebar unused*/
    max-width: none !important;
}
`

const compactStyle = `
ytlr-live-chat-text-message-renderer > ytlr-thumbnail-details {
    display: none !important;
}

ytlr-live-chat-text-message-renderer > div {
    margin-left: 0 !important;
    padding: 0.3rem 0.6rem !important;
}

ytlr-live-chat-text-message-renderer > div > div {
    display: inline !important;
}

ytlr-live-chat-text-message-renderer > div > div:first-child span:empty {
    display: none !important; /*the badges, which take up space even when there are none*/
}

ytlr-live-chat-text-message-renderer > div > div:first-child yt-formatted-string:has(+ span:empty) {
    margin-right: 0 !important; /*so the colon sits right after the name*/
}

ytlr-live-chat-text-message-renderer > div > div:first-child::after {
    content: ': ';
}
`

//zoom rather than font sizes, so emotes, badges and spacing scale with the text, and leanback still measures the right heights
//in the sidebar, the messages are zoomed and the sidebar's width follows
const sidebarTextSizeStyle = (scale) => `
ytlr-live-chat-text-message-renderer > *,
ytlr-live-chat-client-message > * {
    zoom: ${scale} !important;
}
`

//over the video, the whole chat column is zoomed instead, since the bubbles have a fixed width that has to grow with the text
const overlayTextSizeStyle = (scale) => `
ytlr-live-chat {
    zoom: ${scale} !important;
    left: auto !important;
    right: 0 !important;
    top: 0 !important;
    bottom: 0 !important;
}
`

//both together: without the bubbles around messages, there's nothing that needs the space leanback leaves between them
//leanback positions each message itself based on its height, so the gap can only be closed by making messages measure shorter than they are
//(the selectors are more specific than the ones above, so these win no matter which order the styles were injected in)
const compactSidebarStyle = `
ytlr-app ytlr-live-chat > div:first-child > div {
    left: 0.5rem !important;
    right: 0.25rem !important;
}

ytlr-app ytlr-live-chat-text-message-renderer > div {
    padding: 0 0.25rem !important;
    margin-bottom: -0.6rem !important;
}
`

const applied = {} //id -> the style currently injected for it

function update() {
    const sidebar = config.live_chat_layout === 'sidebar'
    const scale = textScale()

    for (let [ id, enabled, style ] of [
        [ 'live-chat-layout', sidebar, sidebarStyle(sidebarWidth()) ],
        [ 'live-chat-compact', config.live_chat_compact, compactStyle ],
        [ 'live-chat-compact-sidebar', config.live_chat_compact && sidebar, compactSidebarStyle ],
        [ 'live-chat-text-size', scale !== 1, sidebar ? sidebarTextSizeStyle(scale) : overlayTextSizeStyle(scale) ]
    ]) {
        if (enabled) {
            if (applied[id] === style) continue;

            css.inject(id, style) //replaces what's there, for the styles that change with the text size
            applied[id] = style;
        } else {
            css.delete(id)
            delete applied[id]
        }
    }
}

//youtube's names are handles ("@name"), the @ is just noise when names and messages share a line
function removeHandleSigns(value) {
    if (!value || typeof value !== 'object') return;

    let name = value.authorName;
    if (name) {
        if (typeof name.simpleText === 'string') name.simpleText = name.simpleText.replace(/^@/, '')
        if (typeof name.runs?.[0]?.text === 'string') name.runs[0].text = name.runs[0].text.replace(/^@/, '')
    }

    for (let child of Object.values(value)) removeHandleSigns(child)
}

module.exports = () => {
    update()

    xhrModifiers.addResponseModifier((url, text) => {
        if (!config.live_chat_compact) return;
        if (!url.startsWith('/youtubei/v1/live_chat/get_live_chat')) return;
        if (!text.includes('"authorName"')) return;

        let json = JSON.parse(text)
        removeHandleSigns(json)

        return JSON.stringify(json);
    })

    ipcRenderer.on('config-update', update) //applies as soon as the setting is changed
}
