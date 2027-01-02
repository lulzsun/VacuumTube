/*
touch gestures for the things leanback has no touch handling for

on the video: tap to show or hide the controls, double tap the sides to skip and the middle to pause, swipe up for more videos
on the progress bar: drag to seek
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
const SKIP_SECONDS = 10;
const TAP_SLOP = 12; //px
const SWIPE_MINIMUM = 50; //px
const EDGE = 20; //px
const PAUSED = 2; //player state


module.exports = async () => {
    css.inject('touch-gestures', `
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

    function showFeedback(text, x = window.innerWidth / 2, top = '42%') {
        const margin = 60;
        feedback.textContent = text;
        feedback.style.left = `${Math.max(margin, Math.min(window.innerWidth - margin, x))}px`
        feedback.style.top = top;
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

        const step = zone === 'left' ? -SKIP_SECONDS : SKIP_SECONDS;
        skipped += step;
        seek(player, player.getCurrentTime() + step)
        showFeedback(`${skipped > 0 ? '+' : '−'}${Math.abs(skipped)}s`, window.innerWidth * (zone === 'left' ? 1 / 6 : 5 / 6))
    }

    //each gesture can have move(x, y), end(direction, x, y) and tap(x, y)

    function barGesture(target) {
        const bar = target.closest('ytlr-watch-default ytlr-progress-bar')
        const player = getPlayer()
        if (!bar || !controlsVisible() || !canSeek(player) || player.getVideoData?.().isLive) return null; //live streams keep leanback's own handling

        const rect = (bar.querySelector('yt-lottie-player') || bar).getBoundingClientRect()
        const timeAt = (x) => gestures.barTime(x, rect.left, rect.width, player.getDuration())

        return {
            swallow: true,
            move: (x) => showFeedback(gestures.formatTime(timeAt(x)), x, `${rect.top - 30}px`),
            end: (direction, x) => seek(player, timeAt(x)),
            tap: (x) => seek(player, timeAt(x))
        };
    }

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

        const gesture = edgeGesture(e.clientX) || barGesture(e.target) || videoGesture(e.target) || shortsGesture(e.target)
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
        if (current.moved) current.move?.(clientX, clientY)
    }, { capture: true, passive: true })

    window.addEventListener('touchend', (e) => {
        if (!current) return;

        const { swallow, moved, startX, startY, x, y, tap, end } = current;
        if (swallow) {
            e.stopPropagation()
            if (e.cancelable) e.preventDefault()
        }

        if (moved) {
            end?.(gestures.swipeDirection(x - startX, y - startY, SWIPE_MINIMUM), x, y)
        } else {
            tap?.(x, y)
        }

        const ended = current;
        setTimeout(() => { if (current === ended) current = null }, 0) //the click of an emulated touch is still to come
    }, { capture: true, passive: false })

    window.addEventListener('touchcancel', () => current = null, true)
}
