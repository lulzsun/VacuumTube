//native touch scrolling, a back button, and an optional onscreen d-pad

const configOverrides = require('../util/configOverrides')
const css = require('../util/css')
const inputMode = require('../util/inputMode')
const keys = require('../util/leanbackKeys')
const functions = require('../util/functions')
const configManager = require('../config')
const config = configManager.get()

const HIDE_DELAY = 3000;

const ICONS = {
    back: 'M15 5l-7 7 7 7',
    left: 'M15 5l-7 7 7 7',
    right: 'M9 5l7 7-7 7',
    up: 'M5 15l7-7 7 7',
    down: 'M5 9l7 7 7-7'
}

module.exports = async () => {
    configOverrides.environmentOverrides.push({
        flags: {
            enable_touch_support: true //native scrollbars
        }
    })

    css.inject('touch-support', `
        html:not(.vt-touch-input) yt-virtual-list,
        html:not(.vt-touch-input) .ogHbMc {
            overflow: hidden !important;
        }

        /*leanback fades out the cards before the selected one, but swiping back to them doesn't select them*/
        html.vt-touch-input yt-virtual-list [class*='-item-'] {
            opacity: 1 !important;
        }

        /*
        rows can be swiped underneath the sidebar, which leanback never does
        it has no background of its own, and shares its z-index with parts of the cards, so make sure it always covers them
        */
        html.vt-touch-input ytlr-guide-response {
            z-index: 2 !important;
            background: linear-gradient(to right, #0f0f0f 85%, transparent) !important;
        }

        html.vt-touch-input * {
            -webkit-tap-highlight-color: transparent;
        }

        #vt-touch-controls {
            --vt-button: max(52px, 12vh);
            position: fixed;
            inset: auto 2vh 2vh 2vh;
            z-index: 999;
            display: flex;
            align-items: flex-end;
            gap: 1.5vh;
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.2s ease;
        }

        #vt-touch-controls.vt-visible {
            opacity: 1;
        }

        .vt-touch-button {
            display: none;
            align-items: center;
            justify-content: center;
            width: var(--vt-button);
            height: var(--vt-button);
            border-radius: 50%;
            background: rgba(32, 32, 32, 0.85);
            color: #fff;
            touch-action: none;
        }

        .vt-touch-button.vt-pressed {
            background: rgba(90, 90, 90, 0.95);
        }

        .vt-touch-button svg {
            width: 55%;
            height: 55%;
            fill: none;
            stroke: currentColor;
            stroke-width: 2.5;
            stroke-linecap: round;
            stroke-linejoin: round;
        }

        .vt-touch-button[data-button='back'] {
            margin-left: auto;
        }

        .vt-visible.vt-back-button .vt-touch-button[data-button='back'],
        .vt-visible.vt-dpad .vt-touch-button {
            display: flex;
            pointer-events: auto;
        }
    `)

    //fix native scrollbars causing space to jump the page down and break everything
    window.addEventListener('keydown', (e) => {
        if (e.code === 'Space') {
            e.preventDefault()
        }
    })

    await functions.waitForCondition(() => !!document.body)

    const controls = functions.el('div', { id: 'vt-touch-controls' })

    const addButton = (id, keyCode) => {
        const button = functions.el('div', { className: 'vt-touch-button', dataButton: id })
        if (ICONS[id]) {
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
            svg.setAttribute('viewBox', '0 0 24 24')
            path.setAttribute('d', ICONS[id])
            svg.appendChild(path)
            button.appendChild(svg)
        } else {
            button.textContent = 'OK'
        }

        let held = false;

        button.addEventListener('touchstart', () => {
            held = true;
            button.classList.add('vt-pressed')
            keys.down(keyCode)
        }, { passive: true })

        for (const type of [ 'touchend', 'touchcancel' ]) {
            button.addEventListener(type, () => {
                if (!held) return;

                held = false;
                button.classList.remove('vt-pressed')
                keys.up(keyCode)
            })
        }

        controls.appendChild(button)
    }

    addButton('left', keys.LEFT)
    addButton('right', keys.RIGHT)
    addButton('up', keys.UP)
    addButton('down', keys.DOWN)
    addButton('back', keys.BACK)
    addButton('select', keys.SELECT)

    document.body.appendChild(controls)

    let hideTimeout;

    const hide = () => controls.classList.remove('vt-visible')

    const show = () => {
        controls.classList.toggle('vt-back-button', !!config.touch_back_button)
        controls.classList.toggle('vt-dpad', !!config.touch_dpad)
        controls.classList.add('vt-visible')
        clearTimeout(hideTimeout)
        hideTimeout = setTimeout(hide, HIDE_DELAY)
    }

    window.addEventListener('touchstart', show, { capture: true, passive: true })

    window.addEventListener('pointermove', () => {
        if (!inputMode.isTouch()) hide()
    }, true)

    //leanback turns every pointer press into an enter press
    for (const type of [ 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'click' ]) {
        window.addEventListener(type, (e) => {
            if (controls.contains(e.target)) e.stopPropagation()
        }, true)
    }
}
