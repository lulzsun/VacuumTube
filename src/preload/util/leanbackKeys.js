//simulates key presses using leanback's controller key codes

const BACK = 32769;
const UP = 32780;
const DOWN = 32781;
const LEFT = 32782;
const RIGHT = 32783;
const SELECT = 32768;

function send(type, keyCode) {
    let event = new Event(type)
    event.keyCode = keyCode;
    document.dispatchEvent(event)
}

const down = (keyCode) => send('keydown', keyCode)
const up = (keyCode) => send('keyup', keyCode)

function press(keyCode) {
    down(keyCode)
    up(keyCode)
}

module.exports = { BACK, UP, DOWN, LEFT, RIGHT, SELECT, down, up, press }
