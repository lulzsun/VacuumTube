//expand the YouTube TV interface to fill displays taller than 16:9 (4:3, 3:2, 16:10)

const { ipcRenderer } = require('electron')
const configManager = require('../config')
const css = require('../util/css')

//leanback is a fixed 80x45rem box centered in the window, but its lists already render rows past the bottom of it, so letting the box grow is enough to show them
//only pages made of lists are expanded, everything else (the player, account selector, etc.) is designed around 16:9 and stays centered
const fullHeightCSS = `
@media (max-aspect-ratio: 16/9) {
    body:is(.WEB_PAGE_TYPE_BROWSE, .WEB_PAGE_TYPE_SEARCH) :is(
        #app-background,
        #container
    ) {
        top: 0 !important;
        margin-top: 0 !important;
        height: 100vh !important;
    }

    body:is(.WEB_PAGE_TYPE_BROWSE, .WEB_PAGE_TYPE_SEARCH) :is(
        ytlr-surface-page,
        ytlr-search-container,
        ytlr-classic-search-page,
        ytlr-search-results,
        ytlr-section-list-renderer > yt-virtual-list,
        yt-unified-overlay-stage
    ) {
        height: 100vh !important;
    }
}
`

function isEnabled(config) {
    return config.features_enabled === true && config.full_height_feature === true;
}

function update(enabled) {
    if (enabled) {
        css.inject('full-height', fullHeightCSS)
    } else {
        css.delete('full-height')
    }
}

module.exports = () => {
    let enabled = isEnabled(configManager.get())

    if (enabled) {
        update(true)
    }

    ipcRenderer.on('config-update', (event, config) => {
        if (isEnabled(config) === enabled) return;

        enabled = isEnabled(config)
        update(enabled)
    })
}
