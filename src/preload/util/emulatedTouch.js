//tells a touchscreen apart from a trackpad when both arrive as a mouse
//steam's game mode can turn touches into clicks, where the cursor jumps straight to the finger and presses, while a trackpad has to travel there first

const BURST_GAP = 150; //ms without movement before the next move counts as a new movement
const PRESS_WINDOW = 150; //ms between the jump and the press
const MIN_JUMP = 24; //px

function create() {
    let last = null; //last known cursor position
    let burst = { moves: 0, distance: 0, time: -Infinity }
    let touching = false; //whether the last press was a touch

    return {
        //returns true if the movement can only have come from a real cursor
        move(x, y, time) {
            if (last && last.x === x && last.y === y) return false; //browsers resend the position when the page changes under the cursor

            const distance = last ? Math.hypot(x - last.x, y - last.y) : Infinity;
            last = { x, y }

            if (time - burst.time > BURST_GAP) {
                burst = { moves: 1, distance, time }
            } else {
                burst = { moves: burst.moves + 1, distance: burst.distance + distance, time }
            }

            if (burst.moves < 2) return false;

            touching = false;
            return true;
        },

        //returns true if the press is a touch
        press(x, y, time) {
            const jumped = burst.moves === 1 && burst.distance >= MIN_JUMP && (time - burst.time) <= PRESS_WINDOW;
            const sameSpot = touching && (burst.moves === 0 || jumped || burst.distance < MIN_JUMP)

            touching = jumped || sameSpot;
            last = { x, y }
            burst = { moves: 0, distance: 0, time: -Infinity }

            return touching;
        },

        //movement while a finger is down isn't passed to move(), so the position has to be kept up to date here
        release(x, y) {
            last = { x, y }
            burst = { moves: 0, distance: 0, time: -Infinity }
        }
    };
}

module.exports = { create }
