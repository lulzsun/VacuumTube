//tracks whether the screen is being touched or a cursor is being used, and switches as soon as the other one is
//has to be required before anything else adds pointer listeners, so that the mode is already right when they run

const { ipcRenderer } = require('electron')
const emulatedTouch = require('./emulatedTouch')

const TOUCH_CLASS = 'vt-touch-input'
const DRAG_THRESHOLD = 10; //px
const FRICTION = 0.95; //momentum kept per 60hz frame
const MIN_VELOCITY = 0.02; //px per ms

const detector = emulatedTouch.create()

let steam = false;
let touch = false;
let drag = null; //the emulated touch in progress
let momentum = null;

ipcRenderer.invoke('is-steam').then((value) => steam = value)

function setTouch(value) {
    touch = value;
    document.documentElement?.classList.toggle(TOUCH_CLASS, value)
}

function isTouch() {
    return touch;
}

//finds the closest list that can scroll along an axis
function findScrollable(target, horizontal) {
    for (let node = target; node instanceof Element; node = node.parentElement) {
        const style = getComputedStyle(node)
        const overflow = horizontal ? style.overflowX : style.overflowY;
        const room = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight;
        if (room > 1 && (overflow === 'auto' || overflow === 'scroll')) return node;
    }

    return null;
}

function scrollList(list, horizontal, amount) {
    const key = horizontal ? 'scrollLeft' : 'scrollTop'
    const before = list[key]
    list[key] = before + amount;
    return list[key] !== before;
}

//emulated touches are repeated as touch events, so everything else only has to handle those
function sendTouch(type, e) {
    const point = new Touch({ identifier: 1, target: drag.target, clientX: e.clientX, clientY: e.clientY })
    const touches = type === 'touchend' ? [] : [ point ]
    if (type !== 'touchstart' && !drag.started) sendTouch('touchstart', drag.press)
    drag.started = true;
    drag.target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches, targetTouches: touches, changedTouches: [ point ] }))
}

function startMomentum({ list, horizontal, velocity }) {
    let last = performance.now()
    let exact = 0; //scroll positions can be rounded, so slow movement is carried over

    const step = (now) => {
        const elapsed = Math.min(50, now - last)
        last = now;

        exact += velocity * elapsed;
        velocity *= FRICTION ** (elapsed / 16.7)

        let moved = true;
        if (Math.abs(exact) >= 1) {
            moved = scrollList(list, horizontal, exact)
            exact = 0;
        }

        momentum = moved && Math.abs(velocity) > MIN_VELOCITY ? requestAnimationFrame(step) : null;
    }

    momentum = requestAnimationFrame(step)
}

function stopMomentum() {
    cancelAnimationFrame(momentum)
    momentum = null;
}

function dragMove(e) {
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD) {
        drag.moved = true;
        drag.horizontal = Math.abs(dx) > Math.abs(dy)
        drag.list = findScrollable(drag.target, drag.horizontal)

        //same thing the browser does when a real touch turns into a scroll, it stops leanback from treating this as a press
        drag.target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: e.pointerId, pointerType: 'mouse' }))
    }

    if (drag.moved && drag.list) {
        const amount = drag.horizontal ? drag.x - e.clientX : drag.y - e.clientY;
        const elapsed = Math.max(1, e.timeStamp - drag.time)
        scrollList(drag.list, drag.horizontal, amount)
        drag.velocity = drag.velocity * 0.4 + (amount / elapsed) * 0.6;
    }

    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.time = e.timeStamp;
    sendTouch('touchmove', e)
}

let suppressClick = false;

window.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted) return;

    stopMomentum()
    suppressClick = false;

    if (e.pointerType === 'touch') return setTouch(true);
    if (!steam || e.button !== 0) return setTouch(false);

    setTouch(detector.press(e.clientX, e.clientY, e.timeStamp))
    if (!touch || e.target.closest?.('ytlr-progress-bar:not(.zylon-hidden)')) return; //leanback handles dragging the progress bar itself

    drag = {
        press: e, started: false, target: e.target, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
        time: e.timeStamp, velocity: 0, moved: false, horizontal: false, list: null
    }
}, true)

//a real touchstart comes after pointerdown
window.addEventListener('mousedown', (e) => {
    if (e.isTrusted && drag && !drag.started) sendTouch('touchstart', e)
}, true)

window.addEventListener('pointermove', (e) => {
    if (!e.isTrusted || e.pointerType === 'touch') return;

    if (drag) {
        e.stopImmediatePropagation()
        dragMove(e)
    } else if (touch && e.buttons) {
        return; //a finger on the progress bar
    } else if (!steam || detector.move(e.clientX, e.clientY, e.timeStamp)) {
        if (touch) setTouch(false)
    }
}, true)

window.addEventListener('pointerup', (e) => {
    if (!e.isTrusted || e.pointerType === 'touch') return;

    detector.release(e.clientX, e.clientY)
    if (!drag) return;

    if (drag.moved) {
        suppressClick = true;
        e.stopImmediatePropagation()
        if (drag.list && e.timeStamp - drag.time < 50) startMomentum(drag)
    }

    const ended = drag;
    queueMicrotask(() => {
        drag = ended;
        sendTouch('touchend', e)
        drag = null;
    })
}, true)

window.addEventListener('blur', () => drag = null)

//the click at the end of a drag isn't a tap
for (const type of [ 'mouseup', 'click' ]) {
    window.addEventListener(type, (e) => {
        if (e.isTrusted && suppressClick) e.stopImmediatePropagation()
    }, true)
}

window.addEventListener('wheel', () => setTouch(false), { capture: true, passive: true })

module.exports = { isTouch }
