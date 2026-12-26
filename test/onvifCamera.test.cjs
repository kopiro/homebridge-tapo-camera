const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const onvif = require('onvif');
const { OnvifCamera } = require('../dist/onvifCamera');

function createCamera(t) {
  const devices = [];
  const errors = [];
  const original = onvif.Cam;
  t.after(() => { onvif.Cam = original; });
  onvif.Cam = class extends EventEmitter {
    constructor(options, connected) {
      super();
      this.connected = connected;
      devices.push(this);
    }

    getDeviceInformation(callback) {
      callback(null, { model: 'test' });
    }

    motion(value) {
      this.emit('event', {
        topic: { _: 'RuleEngine/CellMotionDetector/Motion' },
        message: { message: { data: { simpleItem: { $: { Value: value } } } } },
      });
    }
  };
  const log = { debug() {}, error(_, error) { errors.push(error); } };
  const camera = new OnvifCamera(log, { ipAddress: 'camera.test' });
  return { camera, devices, errors };
}

test('device info, motion setup and concurrent restarts share a single listener', async t => {
  const { camera, devices } = createCamera(t);
  const info = camera.getDeviceInfo();
  const setup = camera.getEventEmitter();
  const restart = camera.restartOnvifConnection();
  assert.equal(devices.length, 1);
  devices[0].connected();
  // A second restart can run between connection and listener installation.
  const second = camera.restartOnvifConnection();
  const events = await setup;
  assert.equal(await camera.getEventEmitter(), events);
  assert.deepEqual(await info, { model: 'test' });
  assert.deepEqual(await Promise.all([restart, second]), [true, true]);
  assert.equal(devices.length, 1);
  assert.equal(devices[0].listenerCount('event'), 1);

  const observed = [];
  events.on('motion', value => observed.push(value));
  devices[0].motion(true);
  const reconnect = camera.restartOnvifConnection();
  assert.equal(devices[0].listenerCount('event'), 0);
  devices[0].motion(false);
  devices[1].connected();
  assert.equal(await reconnect, true);
  devices[1].motion(false);
  assert.deepEqual(observed, [true, false]);
  assert.equal(devices[1].listenerCount('event'), 1);
});

test('failed connection releases each waiter and allows a later retry', async t => {
  const { camera, devices, errors } = createCamera(t);
  assert.equal(await camera.restartOnvifConnection(), false);
  assert.equal(devices.length, 0);
  const setup = camera.getEventEmitter();
  const info = camera.getDeviceInfo();
  const restarts = Array.from({ length: 10 }, () => camera.restartOnvifConnection());
  assert.equal(devices.length, 1);
  const failure = new Error('offline');
  devices[0].connected(failure);
  await assert.rejects(info, failure);
  await setup;
  assert.deepEqual(await Promise.all(restarts), Array(10).fill(false));
  assert.deepEqual(errors, [failure]);
  assert.equal(camera.onvifConnected, false);

  const retry = camera.restartOnvifConnection();
  assert.equal(devices.length, 2);
  devices[1].connected();
  assert.equal(await retry, true);
  assert.equal(camera.onvifConnected, true);
  assert.equal(devices[1].listenerCount('event'), 1);
});

test('a failed listener install leaves no stale handler and permits a retry', async t => {
  const { camera, devices, errors } = createCamera(t);
  const setup = camera.getEventEmitter();
  const first = devices[0];
  const failure = new Error('listener unavailable');
  first.on = function (...args) {
    EventEmitter.prototype.on.apply(this, args);
    throw failure;
  };
  first.connected();
  await setup;
  assert.equal(first.listenerCount('event'), 0);
  assert.equal(camera.onvifConnected, false);
  assert.deepEqual(errors, [failure]);

  const retry = camera.restartOnvifConnection();
  devices[1].connected();
  assert.equal(await retry, true);
  assert.equal(devices[1].listenerCount('event'), 1);
});
