const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { CameraAccessory } = require('../dist/cameraAccessory');

async function setup(overrides) {
  const events = [];
  const service = {
    addOptionalCharacteristic() {},
    setCharacteristic() { return this; },
    getCharacteristic() { return this; },
    onGet() { return this; },
    onSet() { return this; },
  };
  const api = {
    hap: { Service: {}, Characteristic: {} },
    publishExternalAccessories() { events.push('published'); },
  };
  const camera = {
    async getBasicInfo() { events.push('info'); return {}; },
    async getEventEmitter() { return new EventEmitter(); },
    async getStatus() { events.push('status'); return {}; },
    onvifConnected: false,
    async restartOnvifConnection() { events.push('restart'); return true; },
  };
  const accessory = Object.create(CameraAccessory.prototype);
  Object.assign(accessory, {
    api, platform: { api }, camera, cachedStatus: {}, toggleAccessories: {},
    log: { debug() {}, info() {}, warn() { events.push('warning'); }, error() { events.push('error'); } },
    accessory: { on() {}, getService() { return service; }, addService() { return service; } },
    setupCameraStreaming() { events.push('stream'); },
    config: {
      disableEyesToggleAccessory: true, disableAlarmToggleAccessory: true,
      disableNotificationsToggleAccessory: true, disableMotionDetectionToggleAccessory: true,
      disableLEDToggleAccessory: true, disableMotionSensorAccessory: true,
      streamUser: 'fixture', streamPassword: 'fixture', ...overrides,
    },
  });
  const original = global.setTimeout;
  try {
    global.setTimeout = () => { events.push('scheduled'); };
    await accessory.setup();
  } finally {
    global.setTimeout = original;
  }
  return events;
}

test('stream-only setup publishes and starts streaming without any status polling', async () => {
  assert.deepEqual(await setup({}), ['info', 'stream', 'published']);
});

test('missing motion credentials still warn but require no polling', async () => {
  assert.deepEqual(await setup({
    disableMotionSensorAccessory: false, disableStreaming: true, streamPassword: undefined,
  }), ['info', 'warning', 'published']);
});

test('one switch or the opt-in floodlight keeps initial and periodic updates', async () => {
  for (const config of [{ disableLEDToggleAccessory: false }, { enableFloodLightAccessory: true }]) {
    assert.deepEqual(await setup(config), ['info', 'stream', 'published', 'scheduled', 'status']);
  }
});

test('motion without switches retains polling and reconnects ONVIF', async () => {
  assert.deepEqual(await setup({ disableMotionSensorAccessory: false }),
    ['info', 'stream', 'published', 'scheduled', 'status', 'restart']);
});
