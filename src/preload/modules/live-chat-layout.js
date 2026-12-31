//layout options for live chat (and chat replays, see chatreplay.js), both of which are leanback's own chat restyled
//sidebar: shows chat next to the video instead of over it, with the video shrunk to make room for it
//compact: no profile pictures, with the name and message on the same line

const { ipcRenderer } = require('electron')
const css = require('../util/css')
const configManager = require('../config')
const config = configManager.get()

const sidebarWidth = 27; //% of the screen, the video gets the rest

//leanback's class names are generated, so everything is selected by element name and structure instead
//the chat element only exists while chat is turned on, which is what makes the video go back to full size when it's turned off
const sidebarStyle = `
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

function update() {
    for (let [ id, enabled, style ] of [
        [ 'live-chat-layout', config.live_chat_layout === 'sidebar', sidebarStyle ],
        [ 'live-chat-compact', config.live_chat_compact, compactStyle ],
        [ 'live-chat-compact-sidebar', config.live_chat_compact && config.live_chat_layout === 'sidebar', compactSidebarStyle ]
    ]) {
        if (enabled) {
            css.inject(id, style)
        } else {
            css.delete(id)
        }
    }
}

module.exports = () => {
    update()

    ipcRenderer.on('config-update', update) //applies as soon as the setting is changed
}
