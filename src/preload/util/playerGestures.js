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

//total seconds skipped after another tap in the same run: 5, 10, 20, 30...
function nextSkip(total) {
    return total < 10 ? total + 5 : total + 10;
}

module.exports = { zone, swipeDirection, nextSkip }
