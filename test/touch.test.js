const test = require('node:test')
const assert = require('node:assert/strict')
const emulatedTouch = require('../src/preload/util/emulatedTouch')
const gestures = require('../src/preload/util/playerGestures')

test('a cursor that jumps and presses is a touch', () => {
    const detector = emulatedTouch.create()
    detector.move(100, 100, 0)
    detector.release(100, 100)

    assert.equal(detector.move(600, 400, 1000), false)
    assert.equal(detector.press(600, 400, 1005), true)
})

test('the very first press can be a touch', () => {
    const detector = emulatedTouch.create()
    detector.move(600, 400, 1000)
    assert.equal(detector.press(600, 400, 1001), true)
})

test('a cursor that travels before pressing is a trackpad', () => {
    const detector = emulatedTouch.create()
    detector.move(100, 100, 0)
    assert.equal(detector.move(110, 104, 10), true)
    detector.move(125, 110, 20)
    assert.equal(detector.press(125, 110, 60), false)
})

test('a trackpad click after resting the cursor is not a touch', () => {
    const detector = emulatedTouch.create()
    for (let i = 0; i < 10; i++) detector.move(100 + i * 10, 100, i * 10)
    assert.equal(detector.press(190, 100, 5000), false)
    detector.release(190, 100)
    assert.equal(detector.press(190, 100, 6000), false)
})

test('touching the same spot again is still a touch', () => {
    const detector = emulatedTouch.create()
    detector.move(600, 400, 1000)
    assert.equal(detector.press(600, 400, 1001), true)
    detector.release(600, 400)
    assert.equal(detector.press(600, 400, 1200), true)
    detector.release(600, 400)
    detector.move(604, 402, 1400) //fingers never land on the exact same pixel
    assert.equal(detector.press(604, 402, 1401), true)
})

test('moving the trackpad after a touch brings the cursor back', () => {
    const detector = emulatedTouch.create()
    detector.move(600, 400, 1000)
    detector.press(600, 400, 1001)
    detector.release(600, 400)

    assert.equal(detector.move(603, 400, 2000), false)
    assert.equal(detector.move(608, 402, 2010), true)
    assert.equal(detector.press(608, 402, 2500), false)
})

test('the sides of the video skip and the middle pauses', () => {
    assert.equal(gestures.zone(100, 1200), 'left')
    assert.equal(gestures.zone(600, 1200), 'middle')
    assert.equal(gestures.zone(1100, 1200), 'right')
})

test('swipes go in their dominant direction and have a minimum length', () => {
    assert.equal(gestures.swipeDirection(10, -200, 50), 'up')
    assert.equal(gestures.swipeDirection(120, 60, 50), 'right')
    assert.equal(gestures.swipeDirection(20, 30, 50), null)
})

test('the progress bar maps to the video and stops at its ends', () => {
    assert.equal(gestures.barTime(600, 100, 1000, 200), 100)
    assert.equal(gestures.barTime(50, 100, 1000, 200), 0)
    assert.equal(gestures.barTime(2000, 100, 1000, 200), 200)
    assert.equal(gestures.formatTime(65), '1:05')
    assert.equal(gestures.formatTime(3725), '1:02:05')
})
