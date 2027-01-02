/*
touch gestures for the things leanback has no touch handling for

on the video: tap to show or hide the controls, double tap the sides to skip and the middle to pause, swipe up for more videos
on shorts: swipe up and down to change video
anywhere: swipe in from the left edge to go back
*/

const css = require('../util/css')
const inputMode = require('../util/inputMode')
const keys = require('../util/leanbackKeys')
const shortcuts = require('../util/shortcuts')
const functions = require('../util/functions')
const gestures = require('../util/playerGestures')

const DOUBLE_TAP = 300; //ms
const SKIP_CHAIN = 700; //ms, further taps keep skipping for this long
const TAP_SLOP = 12; //px
const SWIPE_MINIMUM = 50; //px
const EDGE = 20; //px
const PAUSED = 2; //player state


module.exports = async () => {
    css.inject('touch-gestures', `
        /*leanback can already scrub with previews, but only if the browser doesn't take the drag for a scroll*/
        ytlr-progress-bar,
        ytlr-progress-bar * {
            touch-action: none !important;
        }

        #vt-touch-feedback {
            position: fixed;
            top: 42%;
            left: 50%;
            z-index: 998;
            padding: 0.5em 0.9em;
            border-radius: 999px;
            background: rgba(0, 0, 0, 0.7);
            color: #fff;
            font-family: Roboto, Arial, sans-serif;
            font-size: clamp(18px, 4vh, 40px);
            font-weight: 500;
            transform: translate(-50%, -50%);
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.15s ease;
        }

        #vt-touch-feedback.vt-visible {
            opacity: 1;
        }
    `)

    await functions.waitForCondition(() => !!document.body)

    const feedback = functions.el('div', { id: 'vt-touch-feedback' })
    document.body.appendChild(feedback)

    let feedbackTimeout;

    function showFeedback(text, x) {
        feedback.textContent = text;
        feedback.style.left = `${x}px`
        feedback.classList.add('vt-visible')
        clearTimeout(feedbackTimeout)
        feedbackTimeout = setTimeout(() => feedback.classList.remove('vt-visible'), SKIP_CHAIN)
    }

    //consecutive videos can share one <video> element, so only the player knows the current video's own time and duration
    const getPlayer = () => document.querySelector('.html5-video-player')

    function canSeek(player) {
        return !!player?.seekTo && player.getDuration() > 0;
    }

    function seek(player, time) {
        player.seekTo(Math.max(0, Math.min(player.getDuration() - 1, time)), true)
    }

    function controlsVisible() {
        const bar = document.querySelector('ytlr-watch-default ytlr-progress-bar')
        return !!bar && !bar.classList.contains('zylon-hidden');
    }

    //whether the row of videos under the player is open
    function shelfOpen() {
        return !controlsVisible() && !!document.querySelector('ytlr-watch-default yt-virtual-list.zylon-focus');
    }

    //video taps

    let lastTap = null; //{ zone, time }
    let skipped = 0; //seconds skipped by the current run of taps
    let hideTimeout;

    function tapVideo(x) {
        const now = performance.now()
        const zone = gestures.zone(x, window.innerWidth)
        const repeated = lastTap && lastTap.zone === zone && now - lastTap.time < (skipped ? SKIP_CHAIN : DOUBLE_TAP)
        lastTap = { zone, time: now }

        if (!repeated) {
            skipped = 0;

            if (controlsVisible() || shelfOpen()) {
                hideTimeout = setTimeout(() => (controlsVisible() || shelfOpen()) && keys.press(keys.BACK), DOUBLE_TAP)
            } else {
                keys.press(keys.SELECT)
            }

            return;
        }

        clearTimeout(hideTimeout)

        const player = getPlayer()

        if (zone === 'middle') {
            lastTap = null;
            if (player?.getPlayerState() === PAUSED) {
                player.playVideo()
            } else {
                player?.pauseVideo()
            }
            return;
        }

        if (!canSeek(player)) return;

        const backwards = zone === 'left'
        const total = gestures.nextSkip(skipped)
        const step = total - skipped;
        skipped = total;
        seek(player, player.getCurrentTime() + (backwards ? -step : step))
        showFeedback(`${backwards ? '−' : '+'}${total}s`, window.innerWidth * (zone === 'left' ? 1 / 6 : 5 / 6))
    }

    //each gesture can have tap(x) and end(direction)

    function videoGesture(target) {
        if (!target.closest('ytlr-watch-default') || target.closest('yt-virtual-list')) return null;

        //the controls stay in place while they're hidden, and their container also covers the gaps between them
        const onControls = target.closest('yt-focus-container') && target.tagName !== 'YT-FOCUS-CONTAINER'
        if (controlsVisible() && onControls) return null;

        return {
            swallow: true,
            tap: tapVideo,
            end: (direction) => {
                if (direction === 'up' && !shelfOpen()) {
                    if (!controlsVisible()) keys.press(keys.SELECT)
                    setTimeout(() => keys.press(keys.DOWN), 50)
                } else if (direction === 'down' && (controlsVisible() || shelfOpen())) {
                    keys.press(keys.BACK)
                }
            }
        };
    }

    function shortsGesture(target) {
        if (!target.closest('ytlr-shorts-page')) return null;

        return { //taps are left to leanback
            end: (direction) => {
                if (direction === 'up') keys.press(keys.DOWN)
                if (direction === 'down') keys.press(keys.UP)
            }
        };
    }

    function edgeGesture(x) {
        if (x > EDGE) return null;
        return { swallow: true, end: (direction) => direction === 'right' && keys.press(keys.BACK) };
    }

    let current = null;

    window.addEventListener('pointerdown', (e) => {
        if (!e.isTrusted || !e.isPrimary) return;

        current = null;
        if (!inputMode.isTouch() || shortcuts.isSettingsOpen() || !(e.target instanceof Element)) return;
        if (e.target.closest('#vt-touch-controls')) return;

        const gesture = edgeGesture(e.clientX) || videoGesture(e.target) || shortsGesture(e.target)
        if (gesture) current = { ...gesture, target: e.target, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false }
    }, true)

    //leanback turns every pointer press into an enter press
    for (const type of [ 'pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mouseup', 'click' ]) {
        window.addEventListener(type, (e) => {
            if (!e.isTrusted || !current?.swallow) return;

            e.stopPropagation()
            if (type === 'mousedown') e.preventDefault() //otherwise the progress bar gets focused, which pauses the video
        }, true)
    }

    //leanback never saw the press, so it can't be told that it was cancelled either
    window.addEventListener('pointercancel', (e) => {
        if (current?.swallow) e.stopPropagation()
    }, true)

    window.addEventListener('touchstart', (e) => {
        if (e.touches.length > 1) current = null; //not a one finger gesture anymore
        if (!current?.swallow) return;

        e.stopPropagation()
        if (e.cancelable) e.preventDefault() //keeps the browser from scrolling what's underneath
    }, { capture: true, passive: false })

    window.addEventListener('touchmove', (e) => {
        if (!current) return;

        const { clientX, clientY } = e.touches[0]
        current.x = clientX;
        current.y = clientY;

        if (!current.moved && Math.hypot(clientX - current.startX, clientY - current.startY) > TAP_SLOP) {
            current.moved = true;

            //a swipe isn't a press, this is what the browser sends when one turns into a scroll
            if (!current.swallow) {
                current.target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, isPrimary: true, pointerType: 'touch' }))
                current.swallow = true;
            }
        }

        if (current.swallow) e.stopPropagation()
    }, { capture: true, passive: true })

    window.addEventListener('touchend', (e) => {
        if (!current) return;

        const { swallow, moved, startX, startY, x, y, tap, end } = current;
        if (swallow) {
            e.stopPropagation()
            if (e.cancelable) e.preventDefault()
        }

        if (moved) {
            end?.(gestures.swipeDirection(x - startX, y - startY, SWIPE_MINIMUM))
        } else {
            tap?.(x)
        }

        const ended = current;
        setTimeout(() => { if (current === ended) current = null }, 0) //the click of an emulated touch is still to come
    }, { capture: true, passive: false })

    window.addEventListener('touchcancel', () => current = null, true)
}
