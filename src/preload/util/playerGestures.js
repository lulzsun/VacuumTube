//the maths behind the player gestures, kept apart from the dom so it can be tested

//the outer thirds of the video skip, the middle one pauses
function zone(x, width) {
    if (x < width / 3) return 'left';
    if (x > width * 2 / 3) return 'right';
    return 'middle';
}

//which way a swipe went, or null if it was too short
function swipeDirection(dx, dy, minimum) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < minimum) return null;
    if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
    return dy < 0 ? 'up' : 'down';
}

function barTime(x, left, width, duration) {
    return Math.max(0, Math.min(1, (x - left) / width)) * duration;
}

function formatTime(time) {
    const total = Math.floor(time)
    const hours = Math.floor(total / 3600)
    const minutes = Math.floor(total / 60) % 60;
    const seconds = String(total % 60).padStart(2, '0')

    return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

module.exports = { zone, swipeDirection, barTime, formatTime }
