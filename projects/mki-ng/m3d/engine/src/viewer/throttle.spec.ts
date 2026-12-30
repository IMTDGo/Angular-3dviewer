import { FakeTimers } from './test-kit.spec';
import { createThrottle } from './throttle';

describe('createThrottle', () => {
  it('VW-117 handles the first value at once and the last one of each interval', () => {
    const timers = new FakeTimers();
    const handled: number[] = [];
    const throttle = createThrottle<number>(80, (value) => handled.push(value), timers);

    throttle.push(1);
    expect(handled).toEqual([1]);
    throttle.push(2);
    throttle.push(3);
    timers.advance(79);
    expect(handled).toEqual([1]);
    timers.advance(1);
    expect(handled).toEqual([1, 3]);

    // Handling the held value starts a new interval.
    throttle.push(4);
    expect(handled).toEqual([1, 3]);
    timers.advance(80);
    expect(handled).toEqual([1, 3, 4]);

    // A quiet interval ends the cycle: the next value is handled at once again.
    timers.advance(80);
    expect(timers.size).toBe(0);
    throttle.push(5);
    expect(handled).toEqual([1, 3, 4, 5]);
  });

  it('VW-119 cancelling drops the held value and stops the timer', () => {
    const timers = new FakeTimers();
    const handled: number[] = [];
    const throttle = createThrottle<number>(80, (value) => handled.push(value), timers);
    throttle.push(1);
    throttle.push(2);
    throttle.cancel();
    expect(timers.size).toBe(0);
    timers.advance(200);
    expect(handled).toEqual([1]);
    throttle.push(3);
    expect(handled).toEqual([1, 3]);
  });
});
