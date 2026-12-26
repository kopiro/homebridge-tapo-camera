import { Logging } from "homebridge";
import { CameraConfig } from "./cameraAccessory";
import {
  DeviceInformation,
  NotificationMessage,
  Cam as ICam,
} from "./types/onvif";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { Cam } from "onvif";
import { EventEmitter } from "stream";

export class OnvifCamera {
  private events: EventEmitter | undefined;
  private device?: ICam;
  private connecting?: Promise<ICam>;
  private startingListener?: Promise<boolean>;
  private lastMotionValue = false;

  private readonly kOnvifPort = 2020;

  constructor(
    protected readonly log: Logging,
    protected readonly config: CameraConfig
  ) {}

  private getDevice(): Promise<ICam> {
    if (this.device) return Promise.resolve(this.device);

    // Device information and motion setup can request the same connection.
    if (this.connecting) return this.connecting;
    this.connecting = new Promise<ICam>((resolve, reject) => {
      const device: ICam = new Cam(
        {
          hostname: this.config.ipAddress,
          username: this.config.streamUser,
          password: this.config.streamPassword,
          port: this.kOnvifPort,
        },
        (err: Error) => {
          if (err) return reject(err);
          this.device = device;
          resolve(device);
        }
      );
    }).finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  get onvifConnected(): boolean {
    return !!this.device;
  }

  async getEventEmitter() {
    if (!this.events) {
      this.events = new EventEmitter();
      await this.startOnvifListener();
    }
    return this.events;
  }

  async restartOnvifConnection(): Promise<boolean> {
    if (!this.events) return false;
    if (this.startingListener) return this.startingListener;

    this.log.debug("Restarting ONVIF connection...");
    this.detachOnvifListener();
    return this.startOnvifListener();
  }

  private detachOnvifListener() {
    this.device?.removeAllListeners("event");
    this.device = undefined;
  }

  private startOnvifListener(): Promise<boolean> {
    // A shared connection still needs exactly one motion handler, even when
    // status polling overlaps initial setup or a reconnect.
    this.startingListener = this.attachOnvifListener()
      .then(() => true)
      .catch((err) => {
        this.detachOnvifListener();
        this.log.error("Failed to start ONVIF listener, will retry later", err);
        return false;
      })
      .finally(() => {
        this.startingListener = undefined;
      });
    return this.startingListener;
  }

  private async attachOnvifListener() {
    const onvifDevice = await this.getDevice();

    this.log.debug("Starting ONVIF listener...");

    onvifDevice.on("event", (event: NotificationMessage) => {
      if (event?.topic?._?.match(/RuleEngine\/CellMotionDetector\/Motion$/)) {
        const motion = event.message.message.data.simpleItem.$.Value;
        if (motion !== this.lastMotionValue) {
          this.lastMotionValue = Boolean(motion);
          if (this.events) {
            this.events.emit("motion", motion);
          }
        }
      }
    });
  }

  async getDeviceInfo(): Promise<DeviceInformation> {
    const onvifDevice = await this.getDevice();
    return new Promise((resolve, reject) => {
      onvifDevice.getDeviceInformation((err, deviceInformation) => {
        if (err) return reject(err);
        resolve(deviceInformation);
      });
    });
  }
}
