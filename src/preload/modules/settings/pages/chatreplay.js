const { ipcRenderer } = require('electron')

//page-local state, updated by re-rendering
let loggedIn = null; //null while loading
let refresh = null; //re-renders the overlay, set by onOpen

async function invoke(channel) {
    try {
        const res = await ipcRenderer.invoke(channel)
        return !!res?.data;
    } catch (err) {
        console.error(`[Settings Overlay] ${channel} failed:`, err)
        return false;
    }
}

async function update(channel) {
    loggedIn = null;
    refresh?.()

    loggedIn = await invoke(channel)
    refresh?.()
}

module.exports = {
    id: 'chatreplay',

    title: (locale) => locale.chatreplay.account_link,
    description: (locale) => locale.chatreplay.account_description,

    async onOpen(ctx) {
        refresh = ctx.refresh;
        loggedIn = null;
        loggedIn = await invoke('chatreplay-status')
    },

    rows: (config, locale) => {
        const strings = locale.chatreplay;
        const statusText = loggedIn === null ? strings.status_loading : (loggedIn ? strings.signed_in : strings.signed_out)

        return [
            { type: 'info', title: strings.status_label, value: statusText },

            loggedIn === false && {
                type: 'button', title: strings.sign_in, description: strings.sign_in_description,
                run: () => update('chatreplay-login') //resolves once the login window closes
            },

            loggedIn === true && {
                type: 'button', title: strings.sign_out,
                run: () => update('chatreplay-logout')
            }
        ];
    }
}
